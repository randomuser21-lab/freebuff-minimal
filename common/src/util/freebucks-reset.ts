
export const FREEBUCKS_REFILL_PENDING_LABEL = 'Updating balance…'

export function freebucksRefillPending(
  resetAt: string,
  nowMs: number,
): boolean {
  return Date.parse(resetAt) <= nowMs
}
