import {debug, getInput, setFailed, getState} from '@actions/core'
import {ensureYarnIsInstalled} from './yarn.js'
import {run} from './run.js'
import {resolve} from 'path'

const main = async (): Promise<void> => {
  try {
    const cmd: string = getInput('cmd', {required: true})
    const dir: string = getInput('dir')
    const cwd: string = resolve(getState('repositoryPath'), dir || '')

    await ensureYarnIsInstalled()

    debug(`Running "${cmd}" command`)

    await run(cmd, {cwd})
  } catch (error) {
    if (error instanceof Error) setFailed(error.message)
  }
}

void main()
