import path from 'path'

import * as ignore from 'ignore'
import { sortBy } from 'lodash'

import { DEFAULT_IGNORED_PATHS } from './constants/paths'
import { isEnvTemplateFilePath } from './util/env-file-path'
import { fileExists, isValidProjectRoot } from './util/file'
import { isPathInside } from './util/path'
import {
  addIgnoreFileContents,
  isIgnoredByIgnoreChain,
  PROJECT_IGNORE_FILES,
  testChain,
} from './util/project-ignore'

import type { CodebuffFileSystem } from './types/filesystem'
import type { DirectoryNode, FileTreeNode } from './util/file'
import type { DirIgnore } from './util/project-ignore'

/**
 * Logs file tree errors in debug mode only.
 * Errors are logged but not thrown to preserve tree-building behavior.
 *
 * File tree operations commonly encounter expected errors (permissions,
 * deleted files) that are not fatal. We only log in debug mode to avoid
 * noisy output during normal operation.
 */
function logFileTreeError(
  operation: string,
  filePath: string,
  error: unknown,
): void {
  // Only log in debug mode to avoid noisy output
  if (!process.env.DEBUG && !process.env.CODEBUFF_DEBUG) {
    return
  }

  const err = error as { code?: string } | undefined
  const code = err?.code
  const errorMessage = error instanceof Error ? error.message : String(error)

  console.debug(
    `[FileTree] ${operation} failed for "${filePath}"${
      code ? ` (${code})` : ''
    }: ${errorMessage}`,
  )
}

export const DEFAULT_MAX_FILES = 10_000

function createDefaultIgnore(allowEnvTemplate = false): ignore.Ignore {
  const defaultIgnore = ignore.default()
  for (const pattern of DEFAULT_IGNORED_PATHS) {
    if (allowEnvTemplate && (pattern === '.env' || pattern === '.env.*')) {
      continue
    }
    defaultIgnore.add(pattern)
  }
  return defaultIgnore
}

// When the project root is the home directory (or an ancestor), a full scan
// could crawl the user's entire disk. Instead of disabling the file tree
// entirely, do a shallow capped scan so @ mentions still surface
// `project/docs/file.md`-style paths.
export const SHALLOW_SCAN_MAX_DEPTH = 3
const SHALLOW_SCAN_MAX_FILES = 2_000
const SHALLOW_SCAN_MAX_DIRS = 500

/** Whether `getProjectFileTree` will shallow-scan this root (see above). */
export function isShallowScanRoot(
  projectRoot: string | undefined,
): projectRoot is string {
  return !!projectRoot && !isValidProjectRoot(projectRoot)
}

export async function getProjectFileTree(params: {
  projectRoot: string
  maxFiles?: number
  fs: CodebuffFileSystem
  /**
   * Gitignore-style patterns skipped during the walk, on top of the defaults,
   * so what they hide is never counted against `maxFiles`.
   */
  extraIgnore?: readonly string[]
}): Promise<FileTreeNode[]> {
  const withDefaults = { maxFiles: DEFAULT_MAX_FILES, ...params }
  const { projectRoot, fs } = withDefaults
  let { maxFiles } = withDefaults
  let maxDepth = Infinity
  let maxDirs = Infinity

  const _start = Date.now()
  const defaultIgnore = createDefaultIgnore()
  for (const pattern of params.extraIgnore ?? []) defaultIgnore.add(pattern)

  if (isShallowScanRoot(projectRoot)) {
    defaultIgnore.add('.*')
    maxDepth = SHALLOW_SCAN_MAX_DEPTH
    maxFiles = Math.min(maxFiles, SHALLOW_SCAN_MAX_FILES)
    maxDirs = SHALLOW_SCAN_MAX_DIRS
  }

  const root: DirectoryNode = {
    name: path.basename(projectRoot),
    type: 'directory',
    children: [],
    filePath: '',
  }
  const queue: {
    node: DirectoryNode
    fullPath: string
    ignores: DirIgnore[]
    depth: number
  }[] = [
    {
      node: root,
      fullPath: projectRoot,
      ignores: [{ base: '', ig: defaultIgnore }],
      depth: 0,
    },
  ]
  let totalFiles = 0
  let dirsScanned = 0
  // Index-based cursor: `queue.shift()` is O(n) per pop and turns a wide tree
  // walk into O(n^2) array moves.
  let head = 0

  while (head < queue.length && totalFiles < maxFiles && dirsScanned < maxDirs) {
    const { node, fullPath, ignores, depth } = queue[head++]!
    dirsScanned++

    let files: string[]
    try {
      files = await fs.readdir(fullPath)
    } catch (error: unknown) {
      // Directory may be inaccessible due to permissions.
      // Log with context for debugging, but continue building the tree.
      logFileTreeError('fs.readdir', fullPath, error)
      continue
    }

    // Reuse this directory's listing to detect ignore files instead of
    // probing each ignore file name with its own stat call.
    const entries = new Set(files)
    const dirIgnores = [
      ...ignores,
      {
        base: path.relative(projectRoot, fullPath),
        ig: await parseGitignoreFromEntries({
          fullDirPath: fullPath,
          entries,
          fs,
        }),
      },
    ]

    const candidates: {
      file: string
      filePath: string
      relativeFilePath: string
    }[] = []
    for (const file of files) {
      const filePath = path.join(fullPath, file)
      const relativeFilePath = path.relative(projectRoot, filePath)
      if (isIgnoredByIgnoreChain(dirIgnores, relativeFilePath)) continue
      candidates.push({ file, filePath, relativeFilePath })
    }

    // Stat entries in bounded concurrent batches instead of awaiting each one
    // serially, which dominates wall time on large directories.
    const STAT_BATCH_SIZE = 32
    for (
      let i = 0;
      i < candidates.length && totalFiles < maxFiles;
      i += STAT_BATCH_SIZE
    ) {
      const batch = candidates.slice(i, i + STAT_BATCH_SIZE)
      const statsResults = await Promise.all(
        batch.map(async (candidate) => {
          try {
            return await fs.stat(candidate.filePath)
          } catch (error: unknown) {
            // File may be inaccessible due to permissions or may have been
            // deleted. Log with context for debugging, but continue.
            logFileTreeError('fs.stat', candidate.filePath, error)
            return null
          }
        }),
      )

      for (let j = 0; j < batch.length; j++) {
        if (totalFiles >= maxFiles) break
        const candidate = batch[j]!
        const stats = statsResults[j]
        if (!stats) continue
        if (stats.isDirectory()) {
          const childNode: DirectoryNode = {
            name: candidate.file,
            type: 'directory',
            children: [],
            filePath: candidate.relativeFilePath,
          }
          node.children.push(childNode)
          // Past maxDepth the directory still shows up as a node above, but
          // its contents are not scanned.
          if (depth + 1 < maxDepth) {
            queue.push({
              node: childNode,
              fullPath: candidate.filePath,
              ignores: dirIgnores,
              depth: depth + 1,
            })
          }
        } else {
          const lastReadTime = stats.atimeMs
          node.children.push({
            name: candidate.file,
            type: 'file',
            lastReadTime,
            filePath: candidate.relativeFilePath,
          })
          totalFiles++
        }
      }
    }
  }
  return root.children
}

async function parseGitignoreWithMode(params: {
  fullDirPath: string
  fs: CodebuffFileSystem
  throwOnReadError: boolean
  explicitRead?: boolean
}): Promise<ignore.Ignore> {
  const { fullDirPath, fs, throwOnReadError, explicitRead = false } = params

  const ig = ignore.default()
  const directoryEntries = throwOnReadError
    ? new Set(await fs.readdir(fullDirPath))
    : undefined

  for (const fileName of PROJECT_IGNORE_FILES) {
    if (explicitRead && fileName === '.gitignore') continue
    const ignoreFilePath = path.join(fullDirPath, fileName)
    if (directoryEntries) {
      if (!directoryEntries.has(fileName)) continue
    } else {
      const ignoreFileExists = await fileExists({ filePath: ignoreFilePath, fs })
      if (!ignoreFileExists) continue
    }

    let ignoreContent: string
    try {
      ignoreContent = await fs.readFile(ignoreFilePath, 'utf8')
    } catch (error: unknown) {
      // Resilient file-tree callers continue without unreadable rules. Access
      // checks can opt into throwing so their caller can fail closed.
      logFileTreeError('fs.readFile (ignore file)', ignoreFilePath, error)
      if (throwOnReadError) throw error
      continue
    }
    addIgnoreFileContents(ig, ignoreContent, (pattern, error) =>
      logFileTreeError('ignore.add (pattern)', pattern, error),
    )
  }

  return ig
}

const EMPTY_IGNORE = ignore.default()

/**
 * Parses the ignore files of a directory whose entries are already listed.
 * Used by the file-tree walk so it does not probe absent ignore files.
 */
async function parseGitignoreFromEntries(params: {
  fullDirPath: string
  entries: ReadonlySet<string>
  fs: CodebuffFileSystem
}): Promise<ignore.Ignore> {
  const { fullDirPath, entries, fs } = params
  let ig: ignore.Ignore | undefined
  for (const fileName of PROJECT_IGNORE_FILES) {
    if (!entries.has(fileName)) continue
    const ignoreFilePath = path.join(fullDirPath, fileName)
    let ignoreContent: string
    try {
      ignoreContent = await fs.readFile(ignoreFilePath, 'utf8')
    } catch (error: unknown) {
      logFileTreeError('fs.readFile (ignore file)', ignoreFilePath, error)
      continue
    }
    ig ??= ignore.default()
    addIgnoreFileContents(ig, ignoreContent, (pattern, error) =>
      logFileTreeError('ignore.add (pattern)', pattern, error),
    )
  }
  // Share one empty matcher across directories with no ignore files.
  return ig ?? EMPTY_IGNORE
}

export async function parseGitignore(params: {
  fullDirPath: string
  fs: CodebuffFileSystem
}): Promise<ignore.Ignore> {
  return parseGitignoreWithMode({ ...params, throwOnReadError: false })
}

/**
 * `getProjectFileTree`'s ignore decision for a flat list of files that another
 * lister found (the SDK's ripgrep listing), built from the same rules in the
 * same order: the defaults, then each directory's ignore files from the root
 * down. `ignoreFileDirs` names every directory (POSIX, relative, `''` for the
 * root) holding one of PROJECT_IGNORE_FILES; any other directory adds no rules.
 * Returns whether a file is ignored.
 */
export async function createProjectIgnoreFilter(params: {
  projectRoot: string
  fs: CodebuffFileSystem
  ignoreFileDirs: Iterable<string>
}): Promise<(relativeFilePath: string) => boolean> {
  const { projectRoot, fs } = params
  const rulesByDir = new Map<string, ignore.Ignore>()
  await Promise.all(
    [...new Set(params.ignoreFileDirs)].map(async (dir) => {
      const fullDirPath = path.join(projectRoot, dir)
      rulesByDir.set(dir, await parseGitignore({ fullDirPath, fs }))
    }),
  )

  const chainByDir = new Map<string, DirIgnore[]>()
  const chainFor = (dir: string): DirIgnore[] => {
    const cached = chainByDir.get(dir)
    if (cached) return cached
    const inherited =
      dir === ''
        ? [{ base: '', ig: createDefaultIgnore() }]
        : chainFor(parentDir(dir))
    const own = rulesByDir.get(dir)
    const chain = own ? [...inherited, { base: dir, ig: own }] : inherited
    chainByDir.set(dir, chain)
    return chain
  }

  // What the walk decides for a directory, decided once instead of once per
  // file under it. The walk prunes it when its parent's chain ignores either
  // its bare name, tested before it descends, or its `dir/` form, tested for
  // each file inside; a `!` that matches only one form does not save it.
  const dirIgnored = new Map<string, boolean>()
  const isDirIgnored = (dir: string): boolean => {
    if (dir === '') return false
    const cached = dirIgnored.get(dir)
    if (cached !== undefined) return cached
    const parent = parentDir(dir)
    const chain = chainFor(parent)
    const ignored =
      isDirIgnored(parent) ||
      testChain(chain, dir) ||
      testChain(chain, `${dir}/`)
    dirIgnored.set(dir, ignored)
    return ignored
  }

  return (relativeFilePath) => {
    const dir = parentDir(relativeFilePath)
    return isDirIgnored(dir) || testChain(chainFor(dir), relativeFilePath)
  }
}

function parentDir(posixPath: string): string {
  return posixPath.slice(0, Math.max(posixPath.lastIndexOf('/'), 0))
}

export function getAllFilePaths(
  nodes: FileTreeNode[],
  basePath: string = '',
): string[] {
  const result: string[] = []
  const stack: { node: FileTreeNode; basePath: string }[] = []
  for (let i = nodes.length - 1; i >= 0; i--) {
    stack.push({ node: nodes[i]!, basePath })
  }
  while (stack.length > 0) {
    const { node, basePath: dir } = stack.pop()!
    if (node.type === 'file') {
      result.push(path.join(dir, node.name))
      continue
    }
    const childBase = path.join(dir, node.name)
    const children = node.children ?? []
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ node: children[i]!, basePath: childBase })
    }
  }
  return result
}

export interface PathInfo {
  path: string
  isDirectory: boolean
}

export function getAllPathsWithDirectories(
  nodes: FileTreeNode[],
  basePath: string = '',
): PathInfo[] {
  const result: PathInfo[] = []
  const stack: { node: FileTreeNode; basePath: string }[] = []
  for (let i = nodes.length - 1; i >= 0; i--) {
    stack.push({ node: nodes[i]!, basePath })
  }
  while (stack.length > 0) {
    const { node, basePath: dir } = stack.pop()!
    const nodePath = dir ? path.join(dir, node.name) : node.name
    if (node.type === 'file') {
      result.push({ path: nodePath, isDirectory: false })
      continue
    }
    // Include the directory itself, then its children in order.
    result.push({ path: nodePath, isDirectory: true })
    const children = node.children ?? []
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ node: children[i]!, basePath: nodePath })
    }
  }
  return result
}

export function flattenTree(nodes: FileTreeNode[]): FileTreeNode[] {
  const result: FileTreeNode[] = []
  const stack: FileTreeNode[] = []
  for (let i = nodes.length - 1; i >= 0; i--) {
    stack.push(nodes[i]!)
  }
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node.type === 'file') {
      result.push(node)
      continue
    }
    const children = node.children ?? []
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push(children[i]!)
    }
  }
  return result
}

export function getLastReadFilePaths(
  flattenedNodes: FileTreeNode[],
  count: number,
) {
  return sortBy(
    flattenedNodes.filter((node) => node.lastReadTime),
    'lastReadTime',
  )
    .reverse()
    .slice(0, count)
    .map((node) => node.filePath)
}

export async function isFileIgnored(params: {
  filePath: string
  projectRoot: string
  fs: CodebuffFileSystem
  /** Allow the env template past built-in rules while strictly applying project rules. */
  allowEnvTemplate?: boolean
  /** Explicit reads skip Git/discovery exclusions, but keep agent-owned ignore rules. */
  explicitRead?: boolean
}): Promise<boolean> {
  const {
    filePath,
    projectRoot,
    fs,
    allowEnvTemplate: allowEnvTemplateRequested = false,
    explicitRead = false,
  } = params
  const allowEnvTemplate =
    allowEnvTemplateRequested && isEnvTemplateFilePath(filePath)

  const resolvedProjectRoot = path.resolve(projectRoot)
  const fullFilePath = path.resolve(resolvedProjectRoot, filePath)
  if (!isPathInside(resolvedProjectRoot, fullFilePath)) return false

  const defaultIgnore =
    explicitRead && !allowEnvTemplate
      ? ignore.default()
      : createDefaultIgnore(allowEnvTemplate)

  const relativeFilePath = path.relative(resolvedProjectRoot, fullFilePath)

  // Get ignore patterns from the directory containing the file and all parent directories
  const dirIgnores: DirIgnore[] = []
  let currentDir = path.dirname(fullFilePath)
  while (true) {
    let ig: ignore.Ignore
    try {
      ig = await parseGitignoreWithMode({
        fullDirPath: currentDir,
        fs,
        throwOnReadError: allowEnvTemplate,
        explicitRead: explicitRead && !allowEnvTemplate,
      })
    } catch (error) {
      if (allowEnvTemplate) return true
      throw error
    }
    dirIgnores.push({
      base: path.relative(resolvedProjectRoot, currentDir),
      ig,
    })
    if (path.relative(resolvedProjectRoot, currentDir) === '') break

    const parentDir = path.dirname(currentDir)
    if (parentDir === currentDir) break
    currentDir = parentDir
  }

  return isIgnoredByIgnoreChain(
    [{ base: '', ig: defaultIgnore }, ...dirIgnores.reverse()],
    relativeFilePath,
  )
}
