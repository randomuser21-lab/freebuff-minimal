import { execSync } from 'child_process'

import { getCliEnv } from './env'

import type { CliEnv } from '../types/env'

type KnownShell = 'bash' | 'zsh' | 'fish' | 'dash' | 'sh' | 'unknown'

type ShellName = KnownShell | string

let cachedShell: ShellName | null = null

const SHELL_ALIASES: Record<string, KnownShell> = {
  bash: 'bash',
  zsh: 'zsh',
  fish: 'fish',
  dash: 'dash',
  sh: 'sh',
}

export function detectShell(env: CliEnv = getCliEnv()): ShellName {
  if (cachedShell) {
    return cachedShell
  }

  const detected =
    detectFromEnvironment(env) ?? detectViaParentProcessInspection() ?? 'unknown'
  cachedShell = detected
  return detected
}

function detectFromEnvironment(env: CliEnv): ShellName | null {
  return normalizeCandidate(env.SHELL)
}

function detectViaParentProcessInspection(): ShellName | null {
  try {
    const parentProcess = execSync(`ps -p ${process.ppid} -o comm=`, {
      stdio: 'pipe',
    })
      .toString()
      .trim()
    const normalized = normalizeCandidate(parentProcess)
    if (normalized) return normalized
  } catch {
    // Ignore inspection errors
  }

  return null
}

function normalizeCandidate(value?: string | null): ShellName | null {
  if (!value) {
    return null
  }

  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }

  const lower = trimmed.toLowerCase()
  const parts = lower.split('/')
  const last = parts.pop() ?? lower

  if (SHELL_ALIASES[last]) {
    return SHELL_ALIASES[last]
  }

  if (last.endsWith('sh')) {
    return last
  }

  return null
}
