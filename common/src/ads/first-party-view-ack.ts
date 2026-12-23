import {
  FREEBUFF_EVENT_ID_HEADER,
  FREEBUFF_RENDER_DELAY_HEADER,
} from './ad-event-hygiene'

export type FirstPartyViewAckRequest = {
  /** Stable, opaque impression identity used to coalesce remounts. */
  token: string
  url: string
  init?: RequestInit
  /**
   * The id minted for this logical event. Omit and the transport mints one;
   * either way it is captured once and sent as `X-Freebuff-Event-Id` on every
   * attempt, so the server can tell the retry that lost a race from a fresh
   * event. Pass it only to coordinate with a client-side event you already
   * emitted under the same id.
   */
  clientEventId?: string
  /**
   * Milliseconds from auction-response receipt to card mount on the client's
   * monotonic clock. Sent as `X-Freebuff-Render-Delay-Ms`; omitted when the
   * caller could not measure (the server stores NULL, never a derived value).
   */
  renderDelayMs?: number
  /** Browser callers opt in; native fetch implementations simply omit this. */
  keepalive?: boolean
  fetch?: FirstPartyAckFetch
  /** Injectable only for deterministic focused tests. */
  sleep?: (ms: number) => Promise<void>
  /** Injectable only for deterministic focused tests. */
  attemptTimeoutMs?: number
}

export type FirstPartyAckFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

export const FIRST_PARTY_VIEW_ACK_TIMEOUT_MS = 2_000
/** One day. Anything larger is a broken clock, not a slow render. */
const RENDER_DELAY_MAX_MS = 86_400_000
/**
 * Completed tokens only need to suppress immediate StrictMode/remount repeats.
 * Bound the module-lifetime registry so a long-lived native process cannot
 * retain unbounded opaque token strings.
 */
export const MAX_COMPLETED_FIRST_PARTY_VIEW_ACK_TOKENS = 1_024
const RETRY_DELAYS_MS = [250, 1_000] as const
const completedTokens = new Set<string>()
const inFlightTokens = new Map<string, Promise<void>>()

function timeoutSignal(timeoutMs: number): {
  signal: AbortSignal
  cancel: () => void
} {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return { signal: controller.signal, cancel: () => clearTimeout(timer) }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function markTokenCompleted(token: string): void {
  completedTokens.delete(token)
  while (completedTokens.size >= MAX_COMPLETED_FIRST_PARTY_VIEW_ACK_TOKENS) {
    const oldest = completedTokens.values().next().value
    if (oldest === undefined) break
    completedTokens.delete(oldest)
  }
  completedTokens.add(token)
}

/**
 * Best-effort acknowledgement transport for first-party ad views.
 *
 * The request's token, URL, headers and body are captured once. One
 * acknowledgement sequence is started while its token remains in the bounded
 * module-lifetime registry; each sequence makes up to three HTTP attempts.
 * Concurrent mounts share in-flight work. Callers deliberately do not await
 * this from render or navigation paths.
 */
export function acknowledgeFirstPartyView(
  request: FirstPartyViewAckRequest,
): Promise<void> {
  if (!request.token || completedTokens.has(request.token)) {
    return Promise.resolve()
  }
  const existing = inFlightTokens.get(request.token)
  if (existing) return existing

  const fetchImpl = request.fetch ?? globalThis.fetch
  // Captured ONCE, so all three attempts share the id (and the delay) for
  // free -- a retry is the same logical event, and the header says so.
  const clientEventId = request.clientEventId ?? crypto.randomUUID()
  const headers = new Headers(request.init?.headers)
  headers.set(FREEBUFF_EVENT_ID_HEADER, clientEventId)
  if (
    typeof request.renderDelayMs === 'number' &&
    Number.isFinite(request.renderDelayMs)
  ) {
    headers.set(
      FREEBUFF_RENDER_DELAY_HEADER,
      String(
        Math.min(
          RENDER_DELAY_MAX_MS,
          Math.max(0, Math.round(request.renderDelayMs)),
        ),
      ),
    )
  }
  const init = {
    ...request.init,
    headers,
    ...(request.keepalive ? { keepalive: true } : {}),
  }
  const run = (async () => {
    for (const index of [0, 1, 2] as const) {
      const attempt = index + 1
      const timeout = timeoutSignal(
        request.attemptTimeoutMs ?? FIRST_PARTY_VIEW_ACK_TIMEOUT_MS,
      )
      let retryable = false
      try {
        const response = await fetchImpl(request.url, {
          ...init,
          signal: timeout.signal,
        })
        if (!response.ok) retryable = response.status >= 500
      } catch {
        retryable = true
      } finally {
        timeout.cancel()
      }
      if (!retryable || attempt === 3) return
      await (request.sleep ?? delay)(
        attempt === 1 ? RETRY_DELAYS_MS[0] : RETRY_DELAYS_MS[1],
      )
    }
  })().finally(() => {
    markTokenCompleted(request.token)
    inFlightTokens.delete(request.token)
  })
  inFlightTokens.set(request.token, run)
  return run
}

/**
 * The longest a click report waits behind its own view ack: one full first
 * attempt plus margin. Past it the click goes anyway, and a view that lands
 * later is still inside the refund sweep's grace window.
 */
export const FIRST_PARTY_VIEW_BEFORE_CLICK_WAIT_MS = 2_500

/**
 * Resolve once this token's in-flight view ack has settled, or after
 * `maxWaitMs`, whichever comes first; at once when none is in flight.
 *
 * A click report awaits this before it is sent, so the server sees the view
 * first and does not score a real click `view_pending` or `view_after_click`
 * (ad click IVT). Only the REPORT waits: callers open the click URL without
 * waiting on it, so a slow network never delays the user's click.
 */
export function firstPartyViewAckSettled(
  token: string,
  maxWaitMs: number = FIRST_PARTY_VIEW_BEFORE_CLICK_WAIT_MS,
): Promise<void> {
  const inFlight = token ? inFlightTokens.get(token) : undefined
  if (!inFlight || maxWaitMs <= 0) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, maxWaitMs)
    // A pending wait must never keep a CLI or server process alive.
    ;(timer as { unref?: () => void }).unref?.()
    const settle = () => {
      clearTimeout(timer)
      resolve()
    }
    void inFlight.then(settle, settle)
  })
}

/** Focused unit-test seam for the module-lifetime registry. */
export function resetFirstPartyViewAckRegistryForTests(): void {
  completedTokens.clear()
  inFlightTokens.clear()
}

/** Focused unit-test seam for asserting the completed-token bound. */
export function getCompletedFirstPartyViewAckTokenCountForTests(): number {
  return completedTokens.size
}
