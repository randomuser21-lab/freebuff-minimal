#!/usr/bin/env node

const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

/**
 * This launcher never downloads, checks, or installs updates. Releases and
 * updates come exclusively from the fork installer (install.sh), which builds
 * or downloads a fork build. No upstream registry or download host is
 * referenced here, so an old npm wrapper cannot replace a fork build with the
 * upstream binary.
 */
const FORK_RELEASE_REPO = 'randomuser21-lab/freebuff-minimal'
const FORK_INSTALL_URL = `https://raw.githubusercontent.com/${FORK_RELEASE_REPO}/main/install.sh`
const FORK_INSTALL_COMMAND = `curl -fsSL ${FORK_INSTALL_URL} | sh`

function createLauncher(productConfig) {
  const {
    packageName,
    displayName,
    startupBanner = [],
    // Tests only. os.homedir() ignores $HOME under `bun test`, so pointing HOME
    // at a temp dir is not enough to keep a test off the real ~/.local/bin.
    installDir: installDirOverride = null,
  } = productConfig

  const EXIT_ALTERNATE_SCREEN_SEQUENCE = '\x1b[?1049l'
  const SAFE_TERMINAL_RESET_SEQUENCES =
    '\x1b[?1000l' +
    '\x1b[?1002l' +
    '\x1b[?1003l' +
    '\x1b[?1006l' +
    '\x1b[?1004l' +
    '\x1b[?2004l' +
    '\x1b[<u' +
    '\x1b[>4;0m' +
    '\x1b[?25h'

  function resetTerminal(options = {}) {
    const { exitAlternateScreen = false } = options

    try {
      if (process.stdin.isTTY && process.stdin.setRawMode) {
        process.stdin.setRawMode(false)
      }
    } catch {
      // stdin may be closed
    }
    try {
      if (process.stdout.isTTY) {
        process.stdout.write(
          exitAlternateScreen
            ? EXIT_ALTERNATE_SCREEN_SEQUENCE +
                SAFE_TERMINAL_RESET_SEQUENCES
            : SAFE_TERMINAL_RESET_SEQUENCES,
        )
      }
    } catch {
      // stdout may be closed
    }
  }

  function createConfig() {
    const homeDir = os.homedir()
    const installDir =
      process.env.FREEBUFF_INSTALL_DIR ||
      installDirOverride ||
      path.join(homeDir, '.local', 'bin')
    const binaryName =
      process.platform === 'win32' ? `${packageName}.exe` : packageName
    const binaryPath = process.env.FREEBUFF_BINARY_PATH
      ? path.resolve(process.env.FREEBUFF_BINARY_PATH)
      : path.join(installDir, binaryName)

    return {
      homeDir,
      installDir,
      binaryName,
      binaryPath,
    }
  }

  const CONFIG = createConfig()

  function isWindowsNativeCrashCode(code) {
    if (process.platform !== 'win32' || code == null || code >= 0) return false
    const unsignedCode = code >>> 0
    return (
      unsignedCode === 0xc000001d ||
      unsignedCode === 0xc0000005 ||
      unsignedCode === 0xc0000409
    )
  }

  function shouldExitAlternateScreen(code, signal) {
    return Boolean(signal) || isWindowsNativeCrashCode(code)
  }

  function sanitizeForReplay(text) {
    if (!text) return ''
    return (
      text
        .replace(/\r\n?/g, '\n')
        .replace(/\x1b\[[0-9;:?<>=]*[ -/]*[@-~]/g, '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
        .replace(/\s+$/, '')
    )
  }

  function printCrashDiagnostics(code, signal, context = {}) {
    const { stderrTail = '' } = context
    const unsignedCode =
      code != null && code < 0 ? code >>> 0 : (code ?? null)
    const crashed =
      signal === 'SIGSEGV' ||
      signal === 'SIGBUS' ||
      signal === 'SIGABRT' ||
      signal === 'SIGILL' ||
      (process.platform === 'win32' &&
        [0xc000001d, 0xc0000005, 0xc0000409].includes(unsignedCode))
    if (!crashed) return

    const exitInfo = signal ? `signal ${signal}` : `code ${code}`
    console.error('')
    console.error(`❌ ${packageName} exited unexpectedly (${exitInfo})`)
    console.error('')
    console.error('System info:')
    console.error(`  Platform: ${process.platform} ${process.arch}`)
    console.error(`  Node:     ${process.version}`)
    console.error(`  Binary:   ${CONFIG.binaryPath}`)

    const tailText = sanitizeForReplay(stderrTail)
    if (tailText) {
      console.error('')
      console.error(`Last output from ${packageName}:`)
      for (const line of tailText.split('\n')) {
        console.error(`  ${line}`)
      }
    }
    console.error('')
    console.error('Please report this issue at:')
    console.error(`  https://github.com/${FORK_RELEASE_REPO}/issues`)
    console.error('')
  }

  function printSpawnFailure(err) {
    resetTerminal()
    const code = err && err.code ? ` (${err.code})` : ''
    console.error(`Failed to start ${packageName}: ${err.message}${code}`)
    console.error('')
    console.error('System info:')
    console.error(`  Platform: ${process.platform} ${process.arch}`)
    console.error(`  Node:     ${process.version}`)
    console.error(`  Binary:   ${CONFIG.binaryPath}`)
    console.error('')
    console.error('Install or reinstall the fork with:')
    console.error(`  ${FORK_INSTALL_COMMAND}`)
    console.error('')
  }

  function exitOnSpawnFailure(err) {
    printSpawnFailure(err)
    process.exit(1)
  }

  function ensureBinaryReady() {
    if (fs.existsSync(CONFIG.binaryPath)) return
    console.error(
      `❌ ${displayName} is not installed at ${CONFIG.binaryPath}.`,
    )
    console.error(`${displayName} does not auto-update.`)
    console.error('Install the fork build with:')
    console.error(`  ${FORK_INSTALL_COMMAND}`)
    process.exit(1)
  }

  function spawnInstalledBinary(options = {}) {
    if (!fs.existsSync(CONFIG.binaryPath)) {
      const error = new Error(
        `installed binary is missing at ${CONFIG.binaryPath}`,
      )
      error.code = 'BINARY_MISSING'
      exitOnSpawnFailure(error)
    }

    let child
    try {
      const { env: optionEnv, ...spawnOptions } = options
      child = spawn(CONFIG.binaryPath, process.argv.slice(2), {
        stdio:
          process.platform === 'win32'
            ? ['inherit', 'inherit', 'pipe']
            : ['inherit', 'inherit', 'inherit'],
        ...spawnOptions,
        env: {
          ...process.env,
          ...optionEnv,
          CODEBUFF_LAUNCHER_PID: String(process.pid),
        },
      })
    } catch (err) {
      exitOnSpawnFailure(err)
    }

    child.on('error', exitOnSpawnFailure)
    child.launch = watchLaunch(child)
    return child
  }

  function watchLaunch(child) {
    const chunks = []
    let bufferedBytes = 0

    child.stderr?.on('data', (chunk) => {
      try {
        process.stderr.write(chunk)
      } catch {
        // stderr may be closed
      }
      chunks.push(chunk)
      bufferedBytes += chunk.length
      while (bufferedBytes > 8192 && chunks.length > 1) {
        bufferedBytes -= chunks.shift().length
      }
    })

    return {
      stderrTail: () =>
        Buffer.concat(chunks).toString('utf8').slice(-8192),
      drained: () =>
        child.stderr && !child.stderr.readableEnded
          ? new Promise((resolve) => {
              child.once('close', resolve)
              child.stderr.once('end', resolve)
              setTimeout(resolve, 250)
            })
          : Promise.resolve(),
    }
  }

  function attachExitHandler(child) {
    const exitListener = async (code, signal) => {
      let stderrTail = ''
      if (child.launch && (code !== 0 || signal)) {
        await child.launch.drained()
        stderrTail = child.launch.stderrTail()
      }

      resetTerminal({
        exitAlternateScreen: shouldExitAlternateScreen(code, signal),
      })
      printCrashDiagnostics(code, signal, { stderrTail })
      process.exit(signal ? 1 : code || 0)
    }

    child.on('exit', exitListener)
    return exitListener
  }

  async function main() {
    for (const line of startupBanner) {
      console.log(line)
    }
    if (startupBanner.length > 0) console.log('')

    ensureBinaryReady()

    const child = spawnInstalledBinary()
    attachExitHandler(child)
  }

  return {
    config: productConfig,
    main,
    __testing: {
      ensureBinaryReady,
      spawnInstalledBinary,
      attachExitHandler,
      printCrashDiagnostics,
      CONFIG,
    },
  }
}

module.exports = {
  createLauncher,
  FORK_RELEASE_REPO,
  FORK_INSTALL_URL,
  FORK_INSTALL_COMMAND,
}
