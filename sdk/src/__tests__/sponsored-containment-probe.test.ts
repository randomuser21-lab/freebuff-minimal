import { describe, expect, test } from 'bun:test'
import { sponsoredSeccompFilter } from '../tools/sponsored-linux-seccomp'
import { probeSponsoredContainment } from '../tools/sponsored-sandbox'

describe('sponsored runtime capability probe', () => {
  test('probes a Nix profile without /bin/true and mounts its runtime read-only', () => {
    const bwrap =
      '/nix/store/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bubblewrap/bin/bwrap'
    const paths = new Set([bwrap, '/nix/store', '/bin', '/bin/sh', '/usr'])
    const calls: string[][] = []
    const result = probeSponsoredContainment({
      arch: 'x64',
      exists: (pathname) => paths.has(pathname),
      searchPath: '/home/user/.nix-profile/bin',
      realpath: (pathname) => {
        expect(pathname).toBe('/home/user/.nix-profile/bin/bwrap')
        return bwrap
      },
      execute: (command, args) => {
        calls.push([command, ...args])
        return true
      },
    })
    expect(result).toEqual({ available: true, mechanism: 'bubblewrap' })
    expect(calls).toHaveLength(1)
    expect(calls[0]![0]).toBe(bwrap)
    const at = calls[0]!.indexOf('/nix/store')
    expect(calls[0]!.slice(at - 1, at + 2)).toEqual([
      '--ro-bind',
      '/nix/store',
      '/nix/store',
    ])
    expect(calls[0]!.slice(-4)).toEqual(['--', '/bin/sh', '-c', 'exit 0'])
  })

  test('an installed but unusable Linux namespace boundary refuses before an offer', () => {
    const calls: string[][] = []
    const result = probeSponsoredContainment({
      arch: 'x64',
      exists: () => true,
      execute: (command, args) => {
        calls.push([command, ...args])
        return false
      },
    })
    expect(result).toEqual({
      available: false,
      reason: 'containment-probe-failed',
    })
    expect(calls[0]).toContain('--unshare-all')
    expect(calls[0].indexOf('--share-net')).toBeGreaterThan(
      calls[0].indexOf('--unshare-all'),
    )
    expect(calls[0]).toContain('--clearenv')
  })

  test("hands bwrap the run's seccomp filter on fd 3, and refuses a processor with none", () => {
    const seen: { args: string[]; seccomp?: Uint8Array }[] = []
    expect(
      probeSponsoredContainment({
        arch: 'arm64',
        exists: () => true,
        execute: (_command, args, seccomp) => {
          seen.push({ args, seccomp })
          return true
        },
      }),
    ).toEqual({ available: true, mechanism: 'bubblewrap' })
    const args = seen[0]!.args
    const at = args.indexOf('--seccomp')
    expect(at).toBeGreaterThan(-1)
    expect(args[at + 1]).toBe('3')
    expect(at).toBeLessThan(args.indexOf('--'))
    expect(seen[0]!.seccomp).toEqual(sponsoredSeccompFilter('arm64')!)

    let executions = 0
    expect(
      probeSponsoredContainment({
        arch: 'ia32',
        exists: () => true,
        execute: () => {
          executions++
          return true
        },
      }),
    ).toEqual({ available: false, reason: 'containment-probe-failed' })
    expect(executions).toBe(0)
  })

  test('missing bwrap never attempts uncontained execution', () => {
    let executions = 0
    const dependencies = {
      exists: () => false,
      execute: () => {
        executions++
        return true
      },
    }
    expect(probeSponsoredContainment(dependencies)).toEqual({
      available: false,
      reason: 'bubblewrap-missing',
    })
    expect(executions).toBe(0)
  })
})
