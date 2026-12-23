import * as os from 'os'
import * as path from 'path'

import { z } from 'zod/v4'

import type { CodebuffFileSystem } from '../types/filesystem'
import type { SkillsMap } from '../types/skill'

export const FileTreeNodeSchema: z.ZodType<FileTreeNode> = z.object({
  name: z.string(),
  type: z.enum(['file', 'directory']),
  children: z.lazy(() => z.array(FileTreeNodeSchema).optional()),
  filePath: z.string(),
})

export interface FileTreeNode {
  name: string
  type: 'file' | 'directory'
  filePath: string
  lastReadTime?: number
  children?: FileTreeNode[]
}

export interface DirectoryNode extends FileTreeNode {
  type: 'directory'
  children: FileTreeNode[]
}

export interface FileNode extends FileTreeNode {
  type: 'file'
  lastReadTime: number
}

export const FileVersionSchema = z.object({
  path: z.string(),
  content: z.string(),
})

export type FileVersion = z.infer<typeof FileVersionSchema>

export const customToolDefinitionsSchema = z
  .record(
    z.string(),
    z.object({
      // inputSchema can be a Zod schema (from MCP tools) or a JSON Schema object
      // (from SDK custom tools that have been serialized). The agent-runtime
      // converts JSON schemas to Zod using ensureZodSchema() before use.
      inputSchema: z.custom<z.ZodType | Record<string, unknown>>(),
      endsAgentStep: z.boolean().optional().default(false),
      description: z.string().optional(),
      exampleInputs: z.record(z.string(), z.any()).array().optional(),
      /** Set only when an MCP tool's exposed name had to be sanitized: the
       *  server key and tool name to call, which can no longer be recovered
       *  by splitting the exposed name. */
      mcpOrigin: z.object({ server: z.string(), tool: z.string() }).optional(),
    }),
  )
  .default(() => ({}))
export type CustomToolDefinitions = NonNullable<
  z.input<typeof customToolDefinitionsSchema>
>

export type ProjectFileContext = {
  projectRoot: string
  cwd: string
  fileTree: FileTreeNode[]
  fileTokenScores: Record<string, Record<string, number>>
  tokenCallers?: Record<string, Record<string, string[]>>
  knowledgeFiles: Record<string, string>
  userKnowledgeFiles?: Record<string, string>
  agentTemplates: Record<string, any>
  customToolDefinitions: CustomToolDefinitions
  skills?: SkillsMap
  /**
   * Whether the HOST's home directory may be searched for skills.
   *
   * Opt-in, and false by omission, so a server can never search its own
   * `~/.agents/skills` on behalf of a repo that lives somewhere else. Mirrors
   * `LoadSkillsOptions.includeHomeSkills`; set it only where the process
   * belongs to the user whose skills these are.
   */
  includeHomeSkills?: boolean
  gitChanges: {
    gitAvailable?: boolean
    branch?: string
    changedFiles?: string[]
    changedFileCount?: number
    changedFileScanTruncated?: boolean
    repositoryVisibility?: 'public' | 'private' | 'internal' | 'unknown'
    commitCount?: number
    historyIsShallow?: boolean
    commitDatePercentiles?: {
      p0: string
      p25: string
      p50: string
      p75: string
      p100: string
    }
    mergedPullRequestCount?: number
    humanContributorCount?: number
    botContributorCount?: number
    historyScanTruncated?: boolean
    /** Legacy field present in run states created before bot separation. */
    contributorCount?: number
    fileCount?: number
    fileCountIsLowerBound?: boolean
    testFileCount?: number
    /** Legacy fields present in run states created before repository summaries. */
    status?: string
    diff?: string
    diffCached?: string
    lastCommitMessages?: string
  }
  changesSinceLastChat: Record<string, string>
  shellConfigFiles: Record<string, string>
  systemInfo: {
    platform: string
    shell: string
    nodeVersion: string
    arch: string
    homedir: string
    cpus: number
    chromeAvailable: boolean
  }
}

/**
 * The ONLY fields of `gitChanges` that may leave the client as telemetry.
 *
 * An explicit allowlist, never a spread, and the exclusions are the point:
 *
 * - `status` / `diff` / `diffCached` / `lastCommitMessages` are the legacy
 *   fields still populated by older clients, and they hold **raw patch
 *   content**. Spreading `gitChanges` would put repository source into the
 *   warehouse.
 * - `branch` and `changedFiles` are names and paths. A repository snapshot is
 *   aggregate scalars, not a manifest; paths and branches are out of contract
 *   (see infobuff/docs/10-feature-registry.md).
 *
 * Everything kept is a count, a bounded enum, or a date percentile. Adding a
 * field here is a deliberate act; widening it by spread is not available.
 */
export const REPO_SNAPSHOT_FIELDS = [
  'gitAvailable',
  'repositoryVisibility',
  'fileCount',
  'fileCountIsLowerBound',
  'testFileCount',
  'commitCount',
  'historyIsShallow',
  'historyScanTruncated',
  'commitDatePercentiles',
  'mergedPullRequestCount',
  'humanContributorCount',
  'botContributorCount',
  'contributorCount',
  'changedFileCount',
  'changedFileScanTruncated',
] as const

export type RepoSnapshot = Pick<
  ProjectFileContext['gitChanges'],
  (typeof REPO_SNAPSHOT_FIELDS)[number]
>

/**
 * Project `gitChanges` down to the exportable aggregate contract.
 *
 * Returns undefined when the snapshot carries nothing worth recording, so a
 * client with no Git and a client that never reported are the same absent
 * column rather than a row of nulls that reads as measured zeroes.
 */
export const toRepoSnapshot = (
  gitChanges: ProjectFileContext['gitChanges'] | undefined,
): RepoSnapshot | undefined => {
  if (!gitChanges) return undefined
  const snapshot: Record<string, unknown> = {}
  for (const field of REPO_SNAPSHOT_FIELDS) {
    const value = gitChanges[field]
    if (value !== undefined) snapshot[field] = value
  }
  return Object.keys(snapshot).length > 0
    ? (snapshot as RepoSnapshot)
    : undefined
}

export const fileRegex =
  /<write_file>\s*<path>([^<]+)<\/path>\s*<content>([\s\S]*?)<\/content>\s*<\/write_file>/g

export const getStubProjectFileContext = (): ProjectFileContext => ({
  projectRoot: '',
  cwd: '',
  fileTree: [],
  fileTokenScores: {},
  knowledgeFiles: {},
  userKnowledgeFiles: {},
  agentTemplates: {},
  customToolDefinitions: {},
  skills: {},
  gitChanges: {
    gitAvailable: false,
    changedFiles: [],
    changedFileCount: 0,
    repositoryVisibility: 'unknown',
    fileCount: 0,
    testFileCount: 0,
  },
  changesSinceLastChat: {},
  shellConfigFiles: {},
  systemInfo: {
    platform: '',
    shell: '',
    nodeVersion: '',
    arch: '',
    homedir: '',
    cpus: 0,
    chromeAvailable: false,
  },
})

export const createMarkdownFileBlock = (filePath: string, content: string) => {
  return `\`\`\`${filePath}\n${content}\n\`\`\``
}

export function printFileTree(
  nodes: FileTreeNode[],
  depth: number = 0,
): string {
  let result = ''
  const indentation = ' '.repeat(depth)
  for (const node of nodes) {
    result += `${indentation}${node.name}${node.type === 'directory' ? '/' : ''}\n`
    if (node.type === 'directory' && node.children) {
      result += printFileTree(node.children, depth + 1)
    }
  }
  return result
}

export function printFileTreeWithTokens(
  nodes: FileTreeNode[],
  fileTokenScores: Record<string, Record<string, number>>,
  path: string[] = [],
): string {
  let result = ''
  const depth = path.length
  const indentToken = ' '
  const indentation = indentToken.repeat(depth)
  const indentationWithFile = indentToken.repeat(depth + 1)
  for (const node of nodes) {
    if (
      node.type === 'directory' &&
      (!node.children || node.children.length === 0)
    ) {
      // Skip empty directories
      continue
    }
    result += `${indentation}${node.name}${node.type === 'directory' ? '/' : ''}`
    path.push(node.name)
    const filePath = path.join('/')
    const tokenScores = fileTokenScores[filePath]
    if (node.type === 'file' && tokenScores) {
      const tokens = Object.keys(tokenScores)
      if (tokens.length > 0) {
        result += `\n${indentationWithFile}${tokens.join(' ')}`
      }
    }
    result += '\n'
    if (node.type === 'directory' && node.children) {
      result += printFileTreeWithTokens(node.children, fileTokenScores, path)
    }
    path.pop()
  }
  return result
}

/**
 * Node-compatible file existence check.
 * Uses fs.stat instead of Bun-specific fs.exists.
 */
export async function fileExists(params: {
  filePath: string
  fs: CodebuffFileSystem
}): Promise<boolean> {
  const { filePath, fs } = params

  try {
    await fs.stat(filePath)
    return true
  } catch {
    return false
  }
}

async function directoryExists(params: {
  path: string
  fs: CodebuffFileSystem
}): Promise<boolean> {
  try {
    return (await params.fs.stat(params.path)).isDirectory()
  } catch {
    return false
  }
}

function errorCode(error: unknown): string | null {
  return error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : null
}

export const ensureDirectoryExists = async (params: {
  baseDir: string
  fs: CodebuffFileSystem
}) => {
  const { baseDir, fs } = params

  if (await directoryExists({ path: baseDir, fs })) return

  try {
    await fs.mkdir(baseDir, { recursive: true })
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error

    // Windows cloud filesystem drivers can expose a new directory a few milliseconds late.
    for (const delayMs of [0, 10, 50, 100]) {
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (await directoryExists({ path: baseDir, fs })) return
    }

    throw error
  }
}

/**
 * Removes markdown code block syntax if present, including any language tag
 */
export const cleanMarkdownCodeBlock = (content: string): string => {
  const cleanResponse = content.match(/^```(?:[a-zA-Z]+)?\n([\s\S]*)\n```$/)
    ? content.replace(/^```(?:[a-zA-Z]+)?\n/, '').replace(/\n```$/, '')
    : content
  return cleanResponse
}

export async function isDir(params: {
  path: string
  fs: CodebuffFileSystem
}): Promise<boolean> {
  const { path, fs } = params

  try {
    const stats = await fs.stat(path)
    return stats.isDirectory()
  } catch {
    return false
  }
}

/**
 * Returns true if the `toPath` is a subdirectory of `fromPath`.
 */
export function isSubdir(fromPath: string, toPath: string) {
  const resolvedFrom = path.resolve(fromPath)
  const resolvedTo = path.resolve(toPath)

  if (process.platform === 'win32') {
    const fromDrive = path.parse(resolvedFrom).root.toLowerCase()
    const toDrive = path.parse(resolvedTo).root.toLowerCase()
    if (fromDrive !== toDrive) {
      return false
    }
  }

  return !path.relative(resolvedFrom, resolvedTo).startsWith('..')
}

export function isValidProjectRoot(dir: string): boolean {
  return !isSubdir(dir, os.homedir())
}
