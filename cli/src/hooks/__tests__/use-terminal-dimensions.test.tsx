import { expect, test } from 'bun:test'
import { createTestRenderer } from '@opentui/core/testing'
import { createRoot, flushSync } from '@opentui/react'

import { useTerminalDimensions } from '../use-terminal-dimensions'

function Probe({ onDimensions }: { onDimensions: (d: unknown) => void }) {
  onDimensions(useTerminalDimensions())
  return null
}

test('multiple consumers share one renderer resize listener', async () => {
  const setup = await createTestRenderer({ width: 80, height: 24 })
  const root = createRoot(setup.renderer)
  const baseline = setup.renderer.listenerCount('resize')
  const seen: Array<{ terminalWidth: number; terminalHeight: number }> = []

  flushSync(() =>
    root.render(
      <>
        {Array.from({ length: 15 }, (_, index) => (
          <Probe
            key={index}
            onDimensions={(d) => {
              seen[index] = d as { terminalWidth: number; terminalHeight: number }
            }}
          />
        ))}
      </>,
    ),
  )
  expect(setup.renderer.listenerCount('resize')).toBe(baseline + 1)
  expect(seen[0]).toMatchObject({ terminalWidth: 80, terminalHeight: 24 })

  setup.resize(100, 40)
  await setup.renderOnce()
  expect(seen[14]).toMatchObject({ terminalWidth: 100, terminalHeight: 40 })

  flushSync(() => root.unmount())
  expect(setup.renderer.listenerCount('resize')).toBe(baseline)
  setup.renderer.destroy()
})
