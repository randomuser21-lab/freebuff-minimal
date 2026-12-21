import { serveTerminalCommandBroker } from '../../terminal-command-broker'

const rawStopGraceMs = process.env.CODEBUFF_BROKER_TEST_STOP_GRACE_MS
const stopGraceMs = rawStopGraceMs ? Number(rawStopGraceMs) : NaN

await serveTerminalCommandBroker(
  Number.isFinite(stopGraceMs) && stopGraceMs > 0 ? { stopGraceMs } : {},
)
