import { getCliEnv } from './env'

import type { MarkdownPalette } from './markdown-renderer'
import type { CliEnv } from '../types/env'
import type {
  ChatTheme,
  MarkdownHeadingLevel,
} from '../types/theme-system'

/**
 * Check if the terminal supports truecolor (24-bit color).
 * Terminals like macOS Terminal.app only support 256 colors and cannot
 * render hex colors properly - they need ANSI color name fallbacks.
 */
// Cache the truecolor support result since it won't change during runtime
let _truecolorSupport: boolean | null = null

export function supportsTruecolor(env: CliEnv = getCliEnv()): boolean {
  if (_truecolorSupport !== null) {
    return _truecolorSupport
  }

  const termProgram = env.TERM_PROGRAM?.toLowerCase() ?? ''

  // Terminal.app (Apple_Terminal) does NOT support truecolor - only 256 colors
  if (termProgram === 'apple_terminal') {
    _truecolorSupport = false
    return false
  }

  const colorterm = env.COLORTERM?.toLowerCase()
  if (colorterm === 'truecolor' || colorterm === '24bit') {
    _truecolorSupport = true
    return true
  }

  // Some terminals that are known to support truecolor
  const truecolorTerminals = [
    'iterm.app',
    'hyper',
    'wezterm',
    'alacritty',
    'kitty',
    'ghostty',
    'vscode',
  ]

  if (truecolorTerminals.some((t) => termProgram.includes(t))) {
    _truecolorSupport = true
    return true
  }

  // Check TERM for known truecolor-capable values
  const term = env.TERM?.toLowerCase() ?? ''
  if (term.includes('truecolor') || term.includes('24bit')) {
    _truecolorSupport = true
    return true
  }

  // xterm-kitty, alacritty, etc.
  if (term === 'xterm-kitty' || term === 'alacritty' || term.includes('ghostty')) {
    _truecolorSupport = true
    return true
  }

  _truecolorSupport = false
  return false
}

/**
 * Get the block color for the logo based on terminal capabilities.
 */
export function getLogoBlockColor(env: CliEnv = getCliEnv()): string {
  return supportsTruecolor(env) ? '#ffffff' : 'white'
}

/**
 * Get the accent color for the logo based on terminal capabilities.
 */
export function getLogoAccentColor(env: CliEnv = getCliEnv()): string {
  return supportsTruecolor(env) ? '#9EFC62' : 'lime'
}

const darkTheme: ChatTheme = {
  // Core semantic colors
  primary: '#9EFC62',
  secondary: '#a3aed0',
  success: '#22c55e',
  error: '#ef4444',
  warning: '#FFA500',
  info: '#9EFC62',
  link: '#3B82F6',
  directory: '#9CA3AF',

  // Neutral scale
  foreground: '#f1f5f9',
  background: 'transparent',
  muted: '#acb3bf',
  border: '#536175',
  surface: '#202327',
  surfaceHover: '#334155',

  // Context-specific
  aiLine: '#6b7280',
  userLine: '#9EFC62',

  // Agent backgrounds
  agentToggleHeaderBg: '#f97316',
  agentToggleExpandedBg: '#1d4ed8',
  agentFocusedBg: '#334155',
  agentContentBg: '#000000',
  inputFg: '#f5f5f5',
  inputFocusedFg: '#ffffff',

  // Mode toggles
  modeFastBg: '#f97316',
  modeFastText: '#f97316',
  modeMaxBg: '#dc2626',
  modeMaxText: '#dc2626',
  modePlanBg: '#1e40af',
  modePlanText: '#1e40af',

  // Image card
  imageCardBorder: '#6B7280',

  // Markdown
  markdown: {
    // Dark mode: slightly darker gray for less brightness
    codeBackground: '#374151',
    codeHeaderFg: '#5b647a',
    inlineCodeFg: '#FF8534',
    codeTextFg: '#f1f5f9',
    headingFg: {
      1: '#facc15',
      2: '#facc15',
      3: '#facc15',
      4: '#facc15',
      5: '#facc15',
      6: '#facc15',
    },
    listBulletFg: '#a3aed0',
    blockquoteBorderFg: '#334155',
    blockquoteTextFg: '#e2e8f0',
    dividerFg: '#283042',
    codeMonochrome: false,
  },
}

export const chatThemes = {
  dark: darkTheme,
}

export const createMarkdownPalette = (theme: ChatTheme): MarkdownPalette => {
  const headingDefaults: Record<MarkdownHeadingLevel, string> = {
    1: theme.primary,
    2: theme.primary,
    3: theme.primary,
    4: theme.primary,
    5: theme.primary,
    6: theme.primary,
  }

  const overrides = theme.markdown?.headingFg ?? {}

  return {
    inlineCodeFg: theme.markdown?.inlineCodeFg ?? theme.foreground,
    codeBackground: theme.markdown?.codeBackground ?? theme.background,
    codeHeaderFg: theme.markdown?.codeHeaderFg ?? theme.secondary,
    headingFg: {
      ...headingDefaults,
      ...overrides,
    },
    listBulletFg: theme.markdown?.listBulletFg ?? theme.secondary,
    blockquoteBorderFg: theme.markdown?.blockquoteBorderFg ?? theme.secondary,
    blockquoteTextFg: theme.markdown?.blockquoteTextFg ?? theme.foreground,
    dividerFg: theme.markdown?.dividerFg ?? theme.secondary,
    codeTextFg: theme.markdown?.codeTextFg ?? theme.foreground,
    codeMonochrome: theme.markdown?.codeMonochrome ?? true,
    linkFg: theme.markdown?.linkFg ?? theme.link,
  }
}
