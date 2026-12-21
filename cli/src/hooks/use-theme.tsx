/**
 * Theme Hooks
 *
 * Simple hooks for accessing the dark theme from a zustand store.
 */

import { create } from 'zustand'

import { chatThemes } from '../utils/theme-system'

import type { ChatTheme } from '../types/theme-system'
import type { StoreApi, UseBoundStore } from 'zustand'

type ThemeStore = {
  theme: ChatTheme
}

export let useThemeStore: UseBoundStore<StoreApi<ThemeStore>> = (() => {
  throw new Error('useThemeStore not initialized')
}) as any
let themeStoreInitialized = false

export function initializeThemeStore() {
  if (themeStoreInitialized) {
    return
  }
  themeStoreInitialized = true

  useThemeStore = create<ThemeStore>(() => ({
    theme: chatThemes.dark,
  }))
}

export const useTheme = (): ChatTheme => {
  return useThemeStore((state) => state.theme)
}
