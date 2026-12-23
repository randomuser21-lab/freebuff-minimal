import { describe, expect, test } from 'bun:test'

import { ripgrepPlatformDir } from './ripgrep'

describe('ripgrepPlatformDir', () => {
  test('maps Linux architectures to their native binaries', () => {
    expect(ripgrepPlatformDir('x64')).toBe('x64-linux')
    expect(ripgrepPlatformDir('arm64')).toBe('arm64-linux')
  })

  test('rejects an architecture with no bundled binary', () => {
    expect(() => ripgrepPlatformDir('ia32')).toThrow(
      'Unsupported platform: linux-ia32',
    )
  })
})
