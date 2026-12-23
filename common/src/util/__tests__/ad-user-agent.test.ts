import { describe, expect, test } from 'bun:test'

import { getAdUserAgent, resolveGravityUserAgent } from '../ad-user-agent'

describe('getAdUserAgent', () => {
  test('returns a browser-like Linux UA', () => {
    const userAgent = getAdUserAgent()
    expect(userAgent).toContain('X11; Linux x86_64')
    expect(userAgent).toContain('Chrome/')
    expect(userAgent).not.toStartWith('Bun/')
  })
})

describe('resolveGravityUserAgent', () => {
  test.each([
    ['Freebuff-CLI/0.0.140', 'Freebuff-CLI/0.0.140'],
    ['  Freebuff-CLI/0.0.140 ', 'Freebuff-CLI/0.0.140'],
    ['Bun/1.3.11', 'Bun/1.3.11'],
    ['', 'Mozilla/5.0 fallback'],
    ['   ', 'Mozilla/5.0 fallback'],
    [undefined, 'Mozilla/5.0 fallback'],
  ])('header %j resolves to %s', (requestHeader, expected) => {
    expect(
      resolveGravityUserAgent({
        requestHeader,
        fallback: 'Mozilla/5.0 fallback',
      }),
    ).toBe(expected)
  })
})
