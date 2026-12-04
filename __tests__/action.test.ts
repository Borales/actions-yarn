// Runs the bundled action (dist/index.js) the way a GitHub runner does: a
// separate Node process, inputs passed as INPUT_* variables, outputs written to
// the file named by GITHUB_OUTPUT, and workflow commands (::error:: etc.)
// printed to stdout.
import {after, before, describe, test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const ACTION_ENTRY = fileURLToPath(new URL('../dist/index.js', import.meta.url))

// Defaults from action.yml: the runner always sets every declared input.
const DEFAULT_INPUTS = {dir: ''}

const FIXTURE_SCRIPTS = {
  'print-cwd': `node -e "console.log('cwd=' + process.cwd())"`,
  'print-args': `node -e "console.log('args=' + JSON.stringify(process.argv.slice(1)))"`,
  fail: `node -e "process.exit(3)"`
}

interface ActionRun {
  status: number | null
  stdout: string
  stderr: string
  outputs: Record<string, string>
}

let root: string
let workspace: string

const writePackageJson = (dir: string, name: string): void => {
  mkdirSync(dir, {recursive: true})
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({name, private: true, scripts: FIXTURE_SCRIPTS})
  )
}

// Parses the GITHUB_OUTPUT file format written by @actions/core:
// name<<delimiter, value lines, delimiter.
const parseOutputs = (content: string): Record<string, string> => {
  const outputs: Record<string, string> = {}
  const pattern = /^(.+?)<<(\S+)\n([\s\S]*?)\n\2$/gm
  for (const [, name, , value] of content.matchAll(pattern)) {
    outputs[name] = value
  }
  return outputs
}

const runAction = (inputs: Record<string, string>): ActionRun => {
  const runnerTemp = mkdtempSync(join(root, 'runner-'))
  const outputFile = join(runnerTemp, 'github_output')
  writeFileSync(outputFile, '')

  // Start from a clean environment so that variables of a real runner (when
  // the tests themselves run in GitHub Actions) do not leak into the action.
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(INPUT|STATE|GITHUB|RUNNER)_/.test(key)
    )
  )
  for (const [name, value] of Object.entries({...DEFAULT_INPUTS, ...inputs})) {
    env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`] = value
  }
  env.GITHUB_WORKSPACE = workspace
  env.GITHUB_OUTPUT = outputFile

  const result = spawnSync(process.execPath, [ACTION_ENTRY], {
    cwd: workspace,
    env,
    encoding: 'utf8',
    timeout: 60_000
  })

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    outputs: parseOutputs(readFileSync(outputFile, 'utf8'))
  }
}

describe('borales/actions-yarn as a GitHub Action', () => {
  before(() => {
    // realpath: on macOS the temp dir is a symlink (/var -> /private/var),
    // while process.cwd() inside yarn scripts reports the resolved path.
    root = realpathSync(mkdtempSync(join(tmpdir(), 'actions-yarn-')))
    workspace = join(root, 'workspace')
    writePackageJson(workspace, 'fixture-root')
    writePackageJson(join(workspace, 'packages', 'sub'), 'fixture-sub')
  })

  after(() => {
    rmSync(root, {recursive: true, force: true})
  })

  test('runs `cmd` with yarn and sets the yarn-version output', () => {
    const run = runAction({cmd: '--version'})

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(run.outputs['yarn-version'], /^\d+\.\d+\.\d+$/)
    assert.match(run.stdout, /\[command\]\S*yarn --version/)
    assert.match(run.stdout, /^::debug::Node v\d+\.\d+\.\d+ detected$/m)
    assert.match(
      run.stdout,
      new RegExp(
        `^::debug::Yarn v${run.outputs['yarn-version']} detected$`,
        'm'
      )
    )
  })

  test('passes each word of `cmd` as a separate yarn argument', () => {
    const run = runAction({cmd: 'print-args first second'})

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(run.stdout, /^args=\["first","second"\]$/m)
  })

  test('runs in the workspace when `dir` is empty', () => {
    const run = runAction({cmd: 'print-cwd'})

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.ok(run.stdout.includes(`cwd=${workspace}\n`), run.stdout)
  })

  test('runs in `dir` relative to the workspace', () => {
    const run = runAction({cmd: 'print-cwd', dir: 'packages/sub'})

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const expected = join(workspace, 'packages', 'sub')
    assert.ok(run.stdout.includes(`cwd=${expected}\n`), run.stdout)
  })

  test('fails the step with an error annotation when yarn fails', () => {
    const run = runAction({cmd: 'fail'})

    assert.equal(run.status, 1)
    assert.match(run.stdout, /^::error::.*failed with exit code 3$/m)
  })

  test('fails the step with an error annotation when `cmd` is missing', () => {
    const run = runAction({cmd: ''})

    assert.equal(run.status, 1)
    assert.match(run.stdout, /^::error::Input required and not supplied: cmd$/m)
  })
})
