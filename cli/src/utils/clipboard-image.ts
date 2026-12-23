import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'

import { isImageFile, resolveFilePath } from './image-handler'

export interface ClipboardImageResult {
  success: boolean
  imagePath?: string
  filename?: string
  error?: string
}

/**
 * Get a temp directory for clipboard images
 */
function getClipboardTempDir(): string {
  const tempDir = path.join(os.tmpdir(), 'codebuff-clipboard-images')
  if (!existsSync(tempDir)) {
    mkdirSync(tempDir, { recursive: true })
  }
  return tempDir
}

/**
 * Generate a unique filename for a clipboard image
 */
function generateImageFilename(): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `clipboard-${timestamp}.png`
}

/**
 * Check if clipboard contains an image (Linux)
 */
function hasImageLinux(): boolean {
  try {
    // Check available clipboard targets
    const result = spawnSync(
      'xclip',
      ['-selection', 'clipboard', '-t', 'TARGETS', '-o'],
      { encoding: 'utf-8', timeout: 5000 },
    )

    if (result.status !== 0) {
      // Try wl-paste for Wayland
      const wlResult = spawnSync('wl-paste', ['--list-types'], {
        encoding: 'utf-8',
        timeout: 5000,
      })
      if (wlResult.status === 0) {
        const output = wlResult.stdout || ''
        return output.includes('image/')
      }
      return false
    }

    const output = result.stdout || ''
    return (
      output.includes('image/png') ||
      output.includes('image/jpeg') ||
      output.includes('image/tiff')
    )
  } catch {
    return false
  }
}

/**
 * Read image from clipboard (Linux)
 */
function readImageLinux(): ClipboardImageResult {
  try {
    const tempDir = getClipboardTempDir()
    const filename = generateImageFilename()
    const imagePath = path.join(tempDir, filename)

    // Try xclip first
    let result = spawnSync(
      'xclip',
      ['-selection', 'clipboard', '-t', 'image/png', '-o'],
      { timeout: 5000, maxBuffer: 50 * 1024 * 1024 },
    )

    if (result.status === 0 && result.stdout && result.stdout.length > 0) {
      writeFileSync(imagePath, result.stdout)
      return { success: true, imagePath, filename }
    }

    // Try wl-paste for Wayland
    result = spawnSync('wl-paste', ['--type', 'image/png'], {
      timeout: 5000,
      maxBuffer: 50 * 1024 * 1024,
    })

    if (result.status === 0 && result.stdout && result.stdout.length > 0) {
      writeFileSync(imagePath, result.stdout)
      return { success: true, imagePath, filename }
    }

    return {
      success: false,
      error: 'No image found in clipboard or failed to read',
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Check if clipboard contains an image.
 */
export function hasClipboardImage(): boolean {
  return hasImageLinux()
}

/**
 * Read image from clipboard and save to temp file
 * Returns the path to the saved image file
 */
export function readClipboardImage(): ClipboardImageResult {
  return readImageLinux()
}

/**
 * Check if text looks like a single file path pointing to an existing non-image
 * file or folder. Used to detect drag-drop of files/folders into the terminal.
 * Returns the resolved path and whether it's a directory, or null.
 */
export function getFileOrFolderPathFromText(
  text: string,
  cwd: string,
): { path: string; isDirectory: boolean } | null {
  // Must be single line
  if (text.includes('\n') || text.includes('\r')) return null

  let trimmed = text.trim()
  if (!trimmed) return null

  // Handle file:// URLs
  if (trimmed.startsWith('file://')) {
    trimmed = decodeURIComponent(trimmed.slice(7))
  }

  // Skip other URLs
  if (trimmed.includes('://')) return null

  // Remove surrounding quotes
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1)
  }

  try {
    const resolvedPath = resolveFilePath(trimmed, cwd)
    if (!existsSync(resolvedPath)) return null
    // Skip images — they're handled by image-specific logic
    if (isImageFile(resolvedPath)) return null

    const stats = statSync(resolvedPath)
    return {
      path: resolvedPath,
      isDirectory: stats.isDirectory(),
    }
  } catch {
    return null
  }
}

/**
 * Check if text looks like a single file path pointing to an existing image.
 * Used to detect drag-drop of image files into the terminal.
 * Returns the resolved absolute path if valid, null otherwise.
 */
export function getImageFilePathFromText(
  text: string,
  cwd: string,
): string | null {
  // Must be single line (no internal newlines)
  if (text.includes('\n') || text.includes('\r')) return null

  // Must not be empty or have only whitespace
  let trimmed = text.trim()
  if (!trimmed) return null

  // Handle file:// URLs that some systems use for dragged files
  if (trimmed.startsWith('file://')) {
    trimmed = decodeURIComponent(trimmed.slice(7))
  }

  // Skip if it looks like a URL (but not file:// which we already handled)
  if (trimmed.includes('://')) return null

  // Remove surrounding quotes that some terminals add
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1)
  }

  try {
    // Try to resolve the path
    const resolvedPath = resolveFilePath(trimmed, cwd)

    // Check if file exists
    if (!existsSync(resolvedPath)) return null

    // Check if it's a supported image format
    if (!isImageFile(resolvedPath)) return null

    return resolvedPath
  } catch {
    return null
  }
}

/**
 * Read file path from clipboard when a file has been copied (Linux).
 * Returns the file path if found, null otherwise.
 */
function readClipboardFilePathLinux(): string | null {
  try {
    // Try to get file URI from clipboard
    let result = spawnSync(
      'xclip',
      ['-selection', 'clipboard', '-t', 'text/uri-list', '-o'],
      { encoding: 'utf-8', timeout: 1000 },
    )

    if (result.status !== 0) {
      // Try wl-paste for Wayland
      result = spawnSync('wl-paste', ['--type', 'text/uri-list'], {
        encoding: 'utf-8',
        timeout: 1000,
      })
    }

    if (result.status === 0 && result.stdout) {
      const output = result.stdout.trim()
      // Parse file:// URLs
      const lines = output.split('\n')
      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.startsWith('file://')) {
          const filePath = decodeURIComponent(trimmed.slice(7))
          if (existsSync(filePath)) {
            return filePath
          }
        }
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Read file path from clipboard when a file has been copied.
 * This handles the case where a user copies a file in their file manager.
 * Returns the file path if found, null otherwise.
 *
 * Note: This returns ANY file path, not just images. Callers should check
 * if the file is an image using isImageFile() if needed.
 */
export function readClipboardFilePath(): string | null {
  return readClipboardFilePathLinux()
}

/**
 * Read image file path from clipboard when an image file has been copied.
 * This is a convenience wrapper that combines readClipboardFilePath() with
 * an image file check.
 * Returns the file path if it's an image file, null otherwise.
 */
export function readClipboardImageFilePath(): string | null {
  const filePath = readClipboardFilePath()
  if (filePath && isImageFile(filePath)) {
    return filePath
  }
  return null
}

/**
 * The Linux text readers, in the order the write path in `clipboard.ts` tries
 * their counterparts. xclip alone was not enough: a Wayland-only box ships
 * wl-clipboard and often no xclip at all, so Ctrl+V pasted nothing there,
 * even though the image readers above already fall through to wl-paste.
 * wl-paste is asked for `text/plain` so an image-only clipboard cannot dump
 * binary into the composer.
 */
const LINUX_TEXT_READERS: [string, string[]][] = [
  ['xclip', ['-selection', 'clipboard', '-o']],
  ['xsel', ['--clipboard', '--output']],
  ['wl-paste', ['--no-newline', '--type', 'text/plain']],
]

function clipboardToolOutput(
  result: ReturnType<typeof spawnSync>,
): string | null {
  if (result.status !== 0 || !result.stdout) return null
  const output =
    typeof result.stdout === 'string'
      ? result.stdout
      : result.stdout.toString('utf-8')
  return output.replace(/\n+$/, '')
}

/**
 * Read text from clipboard. Returns null if reading fails.
 */
export function readClipboardText(): string | null {
  try {
    for (const [command, args] of LINUX_TEXT_READERS) {
      const output = clipboardToolOutput(
        spawnSync(command, args, { encoding: 'utf-8', timeout: 1000 }),
      )
      if (output) return output
    }
    return null
  } catch {
    return null
  }
}
