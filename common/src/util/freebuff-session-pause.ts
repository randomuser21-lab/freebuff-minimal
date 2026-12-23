
/** What pausing takes off the time left. */
export const FREEBUFF_SESSION_PAUSE_COST_MS = 15 * 60_000

/** The least a pause may keep: below this there is nothing worth saving. */
export const FREEBUFF_SESSION_PAUSE_MIN_KEEP_MS = 60_000

/** The time a pause at `nowMs` would keep of an hour ending at
 *  `expiresAtMs`, or 0 when it would keep less than the minimum. */
export function freebuffSessionPauseKeepsMs(
  expiresAtMs: number,
  nowMs: number,
): number {
  if (!Number.isFinite(expiresAtMs) || !Number.isFinite(nowMs)) return 0
  const kept = expiresAtMs - nowMs - FREEBUFF_SESSION_PAUSE_COST_MS
  return kept >= FREEBUFF_SESSION_PAUSE_MIN_KEEP_MS ? kept : 0
}

/** Why the server would not pause an hour. */
export type FreebuffSessionPauseRefusal =
  /** No live paid hour on this claim (ended, expired, or never bought). */
  | 'not_found'
  /** A turn is running or queued on it: stop or finish it first. */
  | 'busy'
  /** Less than the cost plus the minimum is left. */
  | 'too_short'
  /** Nothing has run on it yet: ending it refunds the hour in full. */
  | 'unused'

export type FreebuffSessionPauseResponse =
  | {
      status: 'paused'
      /** The time the hour keeps, already less the cost. */
      keptMs: number
      /** ISO instant the paused hour stops waiting. */
      pausedUntil: string
    }
  | {
      status: 'refused'
      reason: FreebuffSessionPauseRefusal
      message: string
    }
