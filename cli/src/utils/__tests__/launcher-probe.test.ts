import { expect, test } from 'bun:test'

import { isProcessAlive } from '../freebuff-session-relaunch'

// A failed launcher probe (EUNKNOWN/ENOMEM/EPERM) must keep a healthy CLI
// running: only a gone launcher may end it.
test('a failed launcher probe reads as alive; only a gone process reads as dead', () => {
  const killFailingWith = (code: string) => () => {
    throw Object.assign(new Error(`${code}: kill`), { code })
  }

  for (const code of ['EUNKNOWN', 'ENOMEM', 'EPERM']) {
    expect(isProcessAlive(4242, killFailingWith(code))).toBe(true)
  }
  expect(isProcessAlive(4242, killFailingWith('ESRCH'))).toBe(false)
  expect(isProcessAlive(4242, () => true)).toBe(true)
})
