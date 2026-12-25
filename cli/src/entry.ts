#!/usr/bin/env bun

import { createRequire } from 'module'

import {
  isTerminalCommandBrokerInvocation,
  serveTerminalCommandBroker,
} from './utils/terminal-command-broker'

const argv = process.argv.slice(2)
if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v')) {
  // Avoid loading the whole UI (and its env schema) just to print a version.
  let version = process.env.CODEBUFF_CLI_VERSION
  if (!version) {
    try {
      const pkg = createRequire(import.meta.url)('../package.json') as {
        version?: string
      }
      version = pkg.version
    } catch {
      // fall through to the dev label
    }
  }
  console.log(version ?? 'dev')
  process.exit(0)
}

if (isTerminalCommandBrokerInvocation(process.argv)) {
  await serveTerminalCommandBroker()
} else {
  await import('./index')
}
