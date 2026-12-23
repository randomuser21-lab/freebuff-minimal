import { describe, expect, test } from 'bun:test'
import { createTestRenderer } from '@opentui/core/testing'
import { createRoot, flushSync } from '@opentui/react'
import React from 'react'

import { fetchDockArm, useDockPanel, type DockPanelState } from '../use-dock-panel'

import type { CliDockArm } from '@codebuff/common/util/ad-experiment'
import type { AdResponse } from '../use-gravity-ad'

const makeAd = (impUrl: string): AdResponse => ({
  adText: 'App data and vector search, together.',
  title: 'Build your next AI app on Atlas',
  cta: 'Explore Atlas',
  url: 'https://www.mongodb.com/atlas',
  favicon: '',
  clickUrl: 'https://www.mongodb.com/atlas?click=1',
  impUrl,
  provider: 'first_party',
  placementId: 'Single-Ad-Unit-1',
})

/**
 * Drive the hook through a real render tree. The alternative — extracting the
 * reducer — would leave the effects (the arm fetch and the collapse-on-rotate)
 * untested, and those are two of the three things this hook exists for.
 */
async function mountHook(options: {
  arm?: CliDockArm
  ad?: AdResponse | null
  canExpand?: boolean
}): Promise<{
  api: () => DockPanelState
  setAd: (ad: AdResponse | null) => Promise<void>
  act: (fn: (api: DockPanelState) => void) => Promise<void>
  unmount: () => void
}> {
  let latest: DockPanelState | null = null
  let setAdExternal: ((ad: AdResponse | null) => void) | null = null
  let clock = 1_000

  const setup = await createTestRenderer({ width: 80, height: 24 })
  const root = createRoot(setup.renderer)

  // The tree is mounted ONCE and driven from inside, because re-calling
  // `root.render` resets the hook's state and would quietly make every
  // assertion below test a fresh mount instead of a live panel.
  const Harness: React.FC = () => {
    const [ad, setAd] = React.useState<AdResponse | null>(
      options.ad ?? makeAd('imp-1'),
    )
    setAdExternal = setAd
    latest = useDockPanel({
      ad,
      canExpand: options.canExpand ?? true,
      fetchArm: async () => options.arm ?? 'expandable',
      now: () => (clock += 500),
    })
    return <box />
  }

  // A macrotask tick, not just microtasks: React schedules passive effects
  // (the arm fetch and the collapse-on-rotate) on its own scheduler, and
  // awaiting promises alone does not drain it.
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      await setup.renderOnce()
      await new Promise((resolve) => setTimeout(resolve, 0))
      flushSync(() => {})
    }
    await setup.renderOnce()
  }

  flushSync(() => root.render(<Harness />))
  await settle()

  return {
    api: () => latest!,
    setAd: async (ad) => {
      flushSync(() => setAdExternal!(ad))
      await settle()
    },
    act: async (fn) => {
      flushSync(() => fn(latest!))
      await settle()
    },
    unmount: () => {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
    },
  }
}

describe('useDockPanel', () => {
  test('resolves the arm once and reports expandable', async () => {
    const h = await mountHook({ arm: 'expandable' })
    expect(h.api().arm).toBe('expandable')
    expect(h.api().expandable).toBe(true)
    expect(h.api().expanded).toBe(false)
    h.unmount()
  })

  test('the control arm can never open, whatever is pressed', async () => {
    const h = await mountHook({ arm: 'control' })
    await h.act((api) => api.toggle())
    expect(h.api().expandable).toBe(false)
    expect(h.api().expanded).toBe(false)
    h.unmount()
  })

  test('toggles and collapses the panel', async () => {
    const h = await mountHook({})
    await h.act((api) => api.toggle())
    expect(h.api().expanded).toBe(true)
    await h.act((api) => api.collapse())
    expect(h.api().expanded).toBe(false)
    h.unmount()
  })

  test('a rotation under an open panel collapses it', async () => {
    const h = await mountHook({})
    await h.act((api) => api.toggle())
    expect(h.api().expanded).toBe(true)

    await h.setAd(makeAd('imp-next'))
    expect(h.api().expanded).toBe(false)
    h.unmount()
  })

  test('the ad going away collapses it', async () => {
    const h = await mountHook({})
    await h.act((api) => api.toggle())
    await h.setAd(null)
    expect(h.api().expanded).toBe(false)
    h.unmount()
  })

  test('a click yields its origin and dwell', async () => {
    const h = await mountHook({})
    await h.act((api) => api.toggle())

    const panel = h.api().clickContext('panel')
    expect(panel.from).toBe('panel')
    expect(panel.dwellMs).toBeGreaterThan(300)
    expect(panel.accidental).toBe(false)

    const dock = h.api().clickContext('dock')
    expect(dock.from).toBe('dock')
    expect(dock.dwellMs).toBe(0)
    expect(dock.accidental).toBe(false)
    h.unmount()
  })

  test('refuses to open when the panel would not fit', async () => {
    const h = await mountHook({ canExpand: false })
    await h.act((api) => api.toggle())
    expect(h.api().expanded).toBe(false)
    h.unmount()
  })
})

describe('fetchDockArm', () => {
  const ok = (body: unknown) =>
    (async () =>
      ({ ok: true, json: async () => body }) as unknown as Response) as
      unknown as typeof fetch

  test('lands on control for every failure mode', async () => {
    const failures: Array<typeof fetch> = [
      (async () => {
        throw new Error('network')
      }) as unknown as typeof fetch,
      (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch,
      ok({}),
      ok({ dockArm: 'nonsense' }),
      ok({ dockArm: null }),
      (async () => ({
        ok: true,
        json: async () => {
          throw new Error('bad json')
        },
      })) as unknown as typeof fetch,
    ]
    for (const impl of failures) {
      expect(await fetchDockArm(impl, 'https://example.invalid')).toBe('control')
    }
  })

  test('returns control without an auth token, without calling out', async () => {
    let called = false
    const spy = (async () => {
      called = true
      return { ok: true, json: async () => ({ dockArm: 'expandable' }) }
    }) as unknown as typeof fetch
    // No CLI auth token is set in the test environment.
    expect(await fetchDockArm(spy, 'https://example.invalid')).toBe('control')
    expect(called).toBe(false)
  })
})
