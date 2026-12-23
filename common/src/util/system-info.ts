import fs from 'fs'
import os from 'os'
import { platform } from 'process'

import { getProcessEnv } from '../env-process'

import type { ProcessEnv } from '../types/contracts/env'

const CHROME_PATHS: readonly string[] = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome-beta',
  '/usr/bin/google-chrome-unstable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
]

export const findChromeExecutable = (): string | null => {
  for (const p of CHROME_PATHS) {
    if (p && fs.existsSync(p)) return p
  }
  return null
}

export const getSystemInfo = (processEnv: ProcessEnv = getProcessEnv()) => {
  return {
    platform,
    shell: 'bash',
    nodeVersion: process.version,
    arch: process.arch,
    homedir: os.homedir(),
    cpus: os.cpus().length,
    chromeAvailable: findChromeExecutable() !== null,
  }
}
