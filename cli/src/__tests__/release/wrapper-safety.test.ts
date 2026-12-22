import { describe, expect, test } from 'bun:test'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const require = createRequire(import.meta.url)

const wrappers = [
  {
    name: 'freebuff',
    directory: 'freebuff/cli/release',
    expectedConfig: {
      packageName: 'freebuff',
      displayName: 'Freebuff',
    },
  },
]

for (const wrapper of wrappers) {
  describe(`${wrapper.name} release wrapper`, () => {
    test('contains only product configuration and package loading', () => {
      const wrapperModule = require(
        join(repoRoot, wrapper.directory, 'index.js'),
      )
      expect(wrapperModule.config).toMatchObject(wrapper.expectedConfig)
      expect(wrapperModule.config.deferUpdatesUntilExit).toBeUndefined()
      expect(wrapperModule.config.telemetryEvent).toBeUndefined()
      const packageJson = JSON.parse(
        readFileSync(join(repoRoot, wrapper.directory, 'package.json'), 'utf8'),
      )
      expect(JSON.stringify(packageJson)).not.toContain('CodebuffAI')
    })

    test('has package-only lifecycle scripts and no download dependency', () => {
      const packageJson = JSON.parse(
        readFileSync(join(repoRoot, wrapper.directory, 'package.json'), 'utf8'),
      )
      expect(packageJson.scripts?.preinstall).toBeUndefined()
      expect(packageJson.scripts?.install).toBeUndefined()
      expect(packageJson.scripts?.postinstall).toBeUndefined()
      expect(packageJson.scripts?.preuninstall).toBeUndefined()
      expect(packageJson.scripts?.prepack).toContain('prepare-package.js')
      expect(packageJson.scripts?.postpack).toContain('prepare-package.js')
      expect(packageJson.files).toContain('launcher.js')
      expect(packageJson.files).not.toContain('http.js')
      expect(packageJson.dependencies?.tar).toBeUndefined()
    })

    test('prefers its bundled launcher over a source-path collision', () => {
      const fixtureRoot = mkdtempSync(
        join(tmpdir(), `${wrapper.name}-wrapper-`),
      )
      const fixtureWrapperDir = join(fixtureRoot, wrapper.directory)
      const fixtureSourceDir = join(fixtureRoot, 'cli/release-core')

      try {
        mkdirSync(fixtureWrapperDir, { recursive: true })
        mkdirSync(fixtureSourceDir, { recursive: true })
        copyFileSync(
          join(repoRoot, wrapper.directory, 'index.js'),
          join(fixtureWrapperDir, 'index.js'),
        )
        copyFileSync(
          join(repoRoot, wrapper.directory, 'package.json'),
          join(fixtureWrapperDir, 'package.json'),
        )

        const fakeLauncher = (origin: string) => `
          module.exports = {
            createLauncher(config) {
              return { config, main: async () => {}, origin: '${origin}' }
            },
          }
        `
        writeFileSync(
          join(fixtureWrapperDir, 'launcher.js'),
          fakeLauncher('packaged'),
        )
        writeFileSync(
          join(fixtureSourceDir, 'launcher.js'),
          fakeLauncher('source'),
        )

        const wrapperModule = require(join(fixtureWrapperDir, 'index.js'))
        expect(wrapperModule.origin).toBe('packaged')
      } finally {
        rmSync(fixtureRoot, { recursive: true, force: true })
      }
    })
  })
}

describe('fork release launcher safety', () => {
  const launcherPath = join(repoRoot, 'cli/release-core/launcher.js')
  const { createLauncher, FORK_RELEASE_REPO, FORK_INSTALL_COMMAND } = require(
    launcherPath,
  )

  test('never contains auto-update or upstream download code', () => {
    const source = readFileSync(launcherPath, 'utf8')
    for (const forbidden of [
      'checkForUpdates',
      'installPendingUpdate',
      'adoptOrphanedStagedUpdates',
      'registry.npmjs.org',
      'codebuff.com',
      'freebuff-v',
      'stageBinary',
      'downloadBinary',
      'deferUpdatesUntilExit',
    ]) {
      expect(source).not.toContain(forbidden)
    }
    expect(FORK_RELEASE_REPO).toBe('randomuser21-lab/freebuff-minimal')
    expect(FORK_INSTALL_COMMAND).toContain(FORK_RELEASE_REPO)
  })

  test('resolves the installer path and honours overrides', () => {
    const fixtureRoot = mkdtempSync(join(tmpdir(), 'launcher-path-'))
    const previousInstallDir = process.env.FREEBUFF_INSTALL_DIR
    const previousBinaryPath = process.env.FREEBUFF_BINARY_PATH
    try {
      delete process.env.FREEBUFF_BINARY_PATH
      process.env.FREEBUFF_INSTALL_DIR = fixtureRoot
      const fromEnv = createLauncher({
        packageName: 'freebuff',
        displayName: 'Freebuff',
      })
      expect(fromEnv.__testing.CONFIG.binaryPath).toBe(
        join(fixtureRoot, process.platform === 'win32' ? 'freebuff.exe' : 'freebuff'),
      )

      const explicitPath = join(fixtureRoot, 'custom-binary')
      process.env.FREEBUFF_BINARY_PATH = explicitPath
      const fromBinaryPath = createLauncher({
        packageName: 'freebuff',
        displayName: 'Freebuff',
      })
      expect(fromBinaryPath.__testing.CONFIG.binaryPath).toBe(explicitPath)
    } finally {
      if (previousInstallDir === undefined) delete process.env.FREEBUFF_INSTALL_DIR
      else process.env.FREEBUFF_INSTALL_DIR = previousInstallDir
      if (previousBinaryPath === undefined) delete process.env.FREEBUFF_BINARY_PATH
      else process.env.FREEBUFF_BINARY_PATH = previousBinaryPath
      rmSync(fixtureRoot, { recursive: true, force: true })
    }
  })

  test('reports the fork installer when no binary is installed', () => {
    const fixtureRoot = mkdtempSync(join(tmpdir(), 'launcher-missing-'))
    const errors: string[] = []
    const originalError = console.error
    const originalExit = process.exit
    console.error = (...args: unknown[]) => errors.push(args.join(' '))
    process.exit = ((_code?: number) => {
      throw new Error('exit')
    }) as typeof process.exit
    try {
      const launcher = createLauncher({
        packageName: 'freebuff',
        displayName: 'Freebuff',
        installDir: fixtureRoot,
      })
      expect(() => launcher.__testing.ensureBinaryReady()).toThrow('exit')
      expect(errors.join('\n')).toContain(FORK_INSTALL_COMMAND)
      expect(errors.join('\n')).toContain('does not auto-update')
    } finally {
      console.error = originalError
      process.exit = originalExit
      rmSync(fixtureRoot, { recursive: true, force: true })
    }
  })
})
