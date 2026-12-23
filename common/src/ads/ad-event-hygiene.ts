/**
 * Ad-event hygiene shared by every ack/click client (COD-365): the
 * client-minted event id and the client-measured render delay.
 *
 * Everything here is OPTIONAL on the wire. A binary that predates these
 * fields must keep acking and clicking exactly as before (AC8), so a route
 * reads each value as "present and well-formed, or unknown" and never
 * rejects a request over one of them -- optional metadata must not fail a
 * revenue-adjacent ack.
 */

/**
 * One UUID per LOGICAL client event, reused on every retry of that event.
 * A header rather than a body field because the Web rail's ack is a bodyless
 * GET on a signed capability URL, and a query parameter on a signed URL is
 * unsigned client input; a header works on the browser's keepalive fetch and
 * on every native client alike.
 */
export const FREEBUFF_EVENT_ID_HEADER = 'X-Freebuff-Event-Id'

/**
 * Milliseconds from auction-response RECEIPT to card mount, on the client's
 * monotonic clock. Same header reasoning as the event id; POST clients may
 * also send it as `renderDelayMs` in the body, and the routes accept either.
 */
export const FREEBUFF_RENDER_DELAY_HEADER = 'X-Freebuff-Render-Delay-Ms'

/* ------------------------------------------------------------------------- *
 * Dock expansion (COD-457)
 *
 * Expanding the dock is a UI gesture, NOT an ad event in the billable sense:
 * it fires no impression and no click, and nothing downstream may be tempted
 * to settle on it.
 * ------------------------------------------------------------------------- */

/** Where a CTA click was pressed. Rides the click event, never the ack body. */
export const DOCK_CLICK_ORIGINS = ['dock', 'panel'] as const
export type DockClickOrigin = (typeof DOCK_CLICK_ORIGINS)[number]

/**
 * Under this, a click is flagged `accidental_click`: a LABEL for reporting.
 * Settlement is not this module's concern.
 */
export const DOCK_ACCIDENTAL_CLICK_MS = 300

/** Non-negative whole milliseconds; a clock that moved backwards is a zero. */
export function dockDwellMs(openedAtMs: number, now: number): number {
  if (!Number.isFinite(openedAtMs) || !Number.isFinite(now)) return 0
  return Math.max(0, Math.round(now - openedAtMs))
}
