import { useEffect, useState } from 'react'

// Components often want the same clock tick (elapsed timers, countdowns).
// Share one interval per period instead of one timer and callback per hook.
const sharedIntervals = new Map<
  number,
  { timer: ReturnType<typeof setInterval>; listeners: Set<() => void> }
>()

function subscribeInterval(intervalMs: number, listener: () => void): () => void {
  let entry = sharedIntervals.get(intervalMs)
  if (!entry) {
    const listeners = new Set<() => void>()
    const timer = setInterval(() => {
      for (const fn of listeners) fn()
    }, intervalMs)
    entry = { timer, listeners }
    sharedIntervals.set(intervalMs, entry)
  }
  entry.listeners.add(listener)
  return () => {
    const current = sharedIntervals.get(intervalMs)
    if (!current) return
    current.listeners.delete(listener)
    if (current.listeners.size === 0) {
      clearInterval(current.timer)
      sharedIntervals.delete(intervalMs)
    }
  }
}

/**
 * Returns `Date.now()`, refreshed at the given interval. Pass `enabled: false`
 * to freeze the timer (and cancel the interval). Multiple components can call
 * this independently; setIntervals are cheap and React batches the resulting
 * renders.
 *
 * Intended for short-lived UI countdowns like the freebuff session timer or
 * elapsed-in-queue display.
 */
export function useNow(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    return subscribeInterval(intervalMs, () => setNow(Date.now()))
  }, [intervalMs, enabled])
  return now
}
