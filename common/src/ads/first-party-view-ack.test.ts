import { afterEach, describe, expect, test } from 'bun:test'

import {
  FREEBUFF_EVENT_ID_HEADER,
  FREEBUFF_RENDER_DELAY_HEADER,
} from './ad-event-hygiene'
import {
  acknowledgeFirstPartyView,
  FIRST_PARTY_VIEW_ACK_TIMEOUT_MS,
  firstPartyViewAckSettled,
  getCompletedFirstPartyViewAckTokenCountForTests,
  MAX_COMPLETED_FIRST_PARTY_VIEW_ACK_TOKENS,
  resetFirstPartyViewAckRegistryForTests,
} from './first-party-view-ack'

afterEach(resetFirstPartyViewAckRegistryForTests)

const request = (
  overrides: Partial<Parameters<typeof acknowledgeFirstPartyView>[0]> = {},
) => ({
  token: 'opaque-token',
  url: '/api/ads/first-party/impression/opaque-token',
  ...overrides,
})

describe('acknowledgeFirstPartyView', () => {
  test('retries a 5xx with the same request and browser keepalive', async () => {
    const calls: RequestInit[] = []
    let count = 0
    await acknowledgeFirstPartyView(
      request({
        init: { method: 'POST', body: '{"immutable":true}' },
        keepalive: true,
        fetch: async (_url, init) => {
          calls.push(init!)
          count++
          return count === 1
            ? new Response(null, { status: 503 })
            : new Response(null, { status: 204 })
        },
      }),
    )
    expect(calls).toHaveLength(2)
    expect(
      calls.every(
        (call) => call.keepalive === true && call.body === '{"immutable":true}',
      ),
    ).toBe(true)
  })

  test('does not retry 4xx responses, including rate limits', async () => {
    let calls = 0
    await acknowledgeFirstPartyView(
      request({
        fetch: async () => {
          calls++
          return new Response(null, { status: 429 })
        },
      }),
    )
    expect(calls).toBe(1)
  })

  test('accepts a JSON acknowledgement and coalesces remounts', async () => {
    let calls = 0
    const fetch = async () => {
      calls++
      return Response.json({ alreadyRecorded: true })
    }
    await Promise.all([
      acknowledgeFirstPartyView(request({ fetch })),
      acknowledgeFirstPartyView(request({ fetch })),
    ])
    await acknowledgeFirstPartyView(request({ fetch }))
    expect(calls).toBe(1)
  })

  test('retries network failures at exactly 250ms then 1s and caps at three attempts', async () => {
    const delays: number[] = []
    let calls = 0
    await acknowledgeFirstPartyView(
      request({
        fetch: async () => {
          calls++
          throw new Error('offline')
        },
        sleep: async (ms) => void delays.push(ms),
      }),
    )
    expect(calls).toBe(3)
    expect(delays).toEqual([250, 1000])
  })

  test('uses the two-second timeout policy and stops after three timed-out attempts', async () => {
    let calls = 0
    await acknowledgeFirstPartyView(
      request({
        attemptTimeoutMs: 1,
        fetch: async (_url, init) => {
          calls++
          return new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () =>
              reject(new Error('aborted')),
            ),
          )
        },
        sleep: async () => {},
      }),
    )
    expect(calls).toBe(3)
    expect(FIRST_PARTY_VIEW_ACK_TIMEOUT_MS).toBe(2_000)
  })

  test('bounds completed tokens while retaining recent-token remount coalescing', async () => {
    let calls = 0
    const fetch = async () => {
      calls++
      return new Response(null, { status: 204 })
    }
    for (
      let index = 0;
      index <= MAX_COMPLETED_FIRST_PARTY_VIEW_ACK_TOKENS;
      index++
    ) {
      await acknowledgeFirstPartyView(
        request({ token: `token-${index}`, fetch }),
      )
    }

    expect(getCompletedFirstPartyViewAckTokenCountForTests()).toBe(
      MAX_COMPLETED_FIRST_PARTY_VIEW_ACK_TOKENS,
    )
    await acknowledgeFirstPartyView(
      request({
        token: `token-${MAX_COMPLETED_FIRST_PARTY_VIEW_ACK_TOKENS}`,
        fetch,
      }),
    )
    expect(calls).toBe(MAX_COMPLETED_FIRST_PARTY_VIEW_ACK_TOKENS + 1)
  })

  // COD-365: one id per LOGICAL event, so the server can tell a retry that
  // lost a race from a fresh acknowledgement. Captured once with the rest of
  // the request, so every attempt carries the same value for free.
  test('sends one X-Freebuff-Event-Id on every attempt', async () => {
    const seen: string[] = []
    let count = 0
    await acknowledgeFirstPartyView(
      request({
        init: {
          method: 'POST',
          headers: {
            Authorization: 'Bearer t',
            'Content-Type': 'application/json',
          },
        },
        renderDelayMs: 1234.4,
        sleep: async () => {},
        fetch: async (_url, init) => {
          const headers = new Headers(init?.headers)
          seen.push(headers.get(FREEBUFF_EVENT_ID_HEADER)!)
          expect(headers.get('authorization')).toBe('Bearer t')
          expect(headers.get(FREEBUFF_RENDER_DELAY_HEADER)).toBe('1234')
          count++
          return count < 3
            ? new Response(null, { status: 503 })
            : new Response(null, { status: 204 })
        },
      }),
    )
    expect(seen).toHaveLength(3)
    expect(new Set(seen).size).toBe(1)
    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('honours a caller-minted id and omits the delay header when unmeasured', async () => {
    let headers: Headers | undefined
    await acknowledgeFirstPartyView(
      request({
        clientEventId: 'caller-minted-id',
        fetch: async (_url, init) => {
          headers = new Headers(init?.headers)
          return new Response(null, { status: 204 })
        },
      }),
    )
    expect(headers!.get(FREEBUFF_EVENT_ID_HEADER)).toBe('caller-minted-id')
    expect(headers!.has(FREEBUFF_RENDER_DELAY_HEADER)).toBe(false)
  })

  test('clamps the render delay header to one day', async () => {
    let headers: Headers | undefined
    await acknowledgeFirstPartyView(
      request({
        renderDelayMs: 9e9,
        fetch: async (_url, init) => {
          headers = new Headers(init?.headers)
          return new Response(null, { status: 204 })
        },
      }),
    )
    expect(headers!.get(FREEBUFF_RENDER_DELAY_HEADER)).toBe('86400000')
  })
})

describe('firstPartyViewAckSettled', () => {
  test('resolves at once when no view ack was ever started', async () => {
    let settled = false
    void firstPartyViewAckSettled('never-viewed', 60_000).then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(true)
  })

  test('holds a click until its in-flight view ack settles', async () => {
    const order: string[] = []
    let answer!: (response: Response) => void
    void acknowledgeFirstPartyView(
      request({
        fetch: () =>
          new Promise<Response>((resolve) => {
            answer = resolve
          }),
      }),
    ).then(() => order.push('view'))
    const click = firstPartyViewAckSettled('opaque-token', 60_000).then(() =>
      order.push('click'),
    )
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(order).toEqual([])
    answer(new Response(null, { status: 204 }))
    await click
    expect(order).toEqual(['view', 'click'])
  })

  test('stops waiting on a slow view ack after the bound', async () => {
    void acknowledgeFirstPartyView(
      request({ fetch: () => new Promise<Response>(() => {}) }),
    )
    const startedAt = Date.now()
    await firstPartyViewAckSettled('opaque-token', 20)
    expect(Date.now() - startedAt).toBeLessThan(1_000)
  })
})
