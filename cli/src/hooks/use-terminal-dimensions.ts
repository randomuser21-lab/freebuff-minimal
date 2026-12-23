import { useRenderer } from '@opentui/react'
import { useCallback, useMemo, useSyncExternalStore } from 'react'

import type { CliRenderer } from '@opentui/core'

type Dimensions = { width: number; height: number }

type RendererDimensionsStore = {
  dimensions: Dimensions
  subscribers: Set<() => void>
  onResize: (width: number, height: number) => void
}

// Every component needing terminal size shares one `resize` listener per
// renderer. OpenTUI's own useTerminalDimensions subscribes per caller, which
// trips Node's MaxListenersExceededWarning once a screen mounts more than ten.
const stores = new WeakMap<CliRenderer, RendererDimensionsStore>()

function getRendererStore(renderer: CliRenderer): RendererDimensionsStore {
  let store = stores.get(renderer)
  if (!store) {
    const subscribers = new Set<() => void>()
    store = {
      dimensions: { width: renderer.width, height: renderer.height },
      subscribers,
      onResize: (width, height) => {
        store!.dimensions = { width, height }
        for (const notify of subscribers) notify()
      },
    }
    stores.set(renderer, store)
  }
  return store
}

function subscribeToDimensions(
  renderer: CliRenderer,
  store: RendererDimensionsStore,
  onStoreChange: () => void,
): () => void {
  const wasEmpty = store.subscribers.size === 0
  if (wasEmpty) renderer.on('resize', store.onResize)
  store.subscribers.add(onStoreChange)
  if (wasEmpty) {
    // A resize may have happened between render and this effect.
    const { width, height } = renderer
    if (width !== store.dimensions.width || height !== store.dimensions.height) {
      store.dimensions = { width, height }
      onStoreChange()
    }
  }
  return () => {
    store.subscribers.delete(onStoreChange)
    if (store.subscribers.size === 0) renderer.off('resize', store.onResize)
  }
}

export const useTerminalDimensions = () => {
  const renderer = useRenderer()
  const store = getRendererStore(renderer)
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      subscribeToDimensions(renderer, store, onStoreChange),
    [renderer, store],
  )
  const getSnapshot = useCallback(() => store.dimensions, [store])
  const { width: measuredWidth, height: measuredHeight } =
    useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const sanitizeDimension = (
    value: number | null | undefined,
  ): number | null => {
    if (typeof value !== 'number') return null
    if (!Number.isFinite(value) || value <= 0) return null
    return value
  }

  const resolvedTerminalWidth = useMemo(
    () =>
      sanitizeDimension(measuredWidth) ?? sanitizeDimension(renderer?.width) ?? 80,
    [measuredWidth, renderer?.width],
  )

  const resolvedTerminalHeight = useMemo(
    () =>
      sanitizeDimension(measuredHeight) ?? sanitizeDimension(renderer?.height) ?? 24,
    [measuredHeight, renderer?.height],
  )

  const terminalWidth = resolvedTerminalWidth
  const terminalHeight = resolvedTerminalHeight
  const separatorWidth = useMemo(
    () => Math.max(1, Math.floor(terminalWidth) - 2),
    [terminalWidth],
  )

  const contentMaxWidth = useMemo(
    () => Math.max(10, Math.min(terminalWidth - 4, 80)),
    [terminalWidth],
  )

  return {
    terminalWidth,
    terminalHeight,
    separatorWidth,
    contentMaxWidth,
  }
}
