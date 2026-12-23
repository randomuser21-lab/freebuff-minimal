/**
 * OS containment for a sponsored run executing on the user's own machine.
 *
 * Linux runs sponsored commands under bubblewrap (`bwrap`) with a seccomp
 * filter that refuses Unix sockets. An unsupported platform throws and a
 * missing `bwrap` throws: never fall back to an uncontained spawn.
 */

import { spawn, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

import {
  scrubSponsoredLocalEnv,
  sponsoredLocalContainment,
  type SponsoredLocalContainment,
} from '@codebuff/common/ads/sponsored-local-execution'
import { evaluateSponsoredReadPath } from '@codebuff/common/ads/sponsored-capabilities'
import { withSponsoredRunCredentialEnv } from '@codebuff/common/ads/sponsored-run-credentials'
import { parseCodeSearchFlags } from '@codebuff/common/util/code-search-flags'

import { getSystemProcessEnv } from '../env'
import { getBundledRgPath } from '../native/ripgrep'
import {
  findBubblewrap,
  SPONSORED_LINUX_RUNTIME_ROOTS,
  sponsoredLinuxRuntimePath,
  sponsoredLinuxSearchPath,
} from './sponsored-linux-runtime'
import { sponsoredSeccompFilter } from './sponsored-linux-seccomp'
import { INCLUDED_HIDDEN_DIRS } from './code-search'

import type {
  TerminalCommandBroker,
  TerminalCommandProcess,
  TerminalCommandSpawnRequest,
} from './run-terminal-command'

export { findBubblewrap } from './sponsored-linux-runtime'

/** The descriptor bwrap reads the seccomp filter from: the first after stdio. */
const SECCOMP_FD = 3

// Keep the capability probe and real commands on the same namespace policy.
// Every bwrap spawn passes the filter as fd 3 (`withSeccompFd`).
const LINUX_NAMESPACE_ARGS = [
  '--die-with-parent',
  '--unshare-all',
  '--share-net',
  '--new-session',
  '--seccomp',
  String(SECCOMP_FD),
]

/**
 * The seccomp filter for `arch`, or a refusal: a run is never started
 * unfiltered, as it is never started without bwrap.
 */
function sponsoredSeccompFilterOrRefuse(arch: string): Uint8Array {
  const filter = sponsoredSeccompFilter(arch)
  if (!filter) {
    throw new Error(
      `A sponsored run cannot be contained on ${arch} Linux, so it will not be started.`,
    )
  }
  return filter
}

/**
 * Hands `use` a read-only descriptor holding `filter`, for a bwrap spawn to
 * pass as fd 3, and closes it once `use` returns, by when the child holds its
 * own copy. The file is deleted before `use` runs.
 */
function withSeccompFd<T>(filter: Uint8Array, use: (fd: number) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freebuff-seccomp-'))
  let fd: number
  try {
    const file = path.join(dir, 'filter')
    fs.writeFileSync(file, filter, { mode: 0o600 })
    fd = fs.openSync(file, 'r')
    // Mapped onto fd 3 in the child. Already 3, that is a dup2 onto itself,
    // which leaves close-on-exec set.
    if (fd === SECCOMP_FD) {
      const moved = fs.openSync(file, 'r')
      fs.closeSync(fd)
      fd = moved
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  try {
    return use(fd)
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Whether this machine can contain a sponsored run, and with what.
 *
 * The disk probe is HERE and the decision is in `common`, so the rule is
 * stated once and shared with the surfaces that render a refusal.
 */
export function probeSponsoredContainment(dependencies: {
  exists: (pathname: string) => boolean
  /** On Linux, `seccomp` is the filter the probe hands bwrap as fd 3. */
  execute: (command: string, args: string[], seccomp?: Uint8Array) => boolean
  realpath?: (pathname: string) => string
  searchPath?: string
  /** `process.arch` unless a test says otherwise. */
  arch?: string
}): SponsoredLocalContainment {
  const bwrap = findBubblewrap(dependencies)
  const containment = sponsoredLocalContainment({
    bwrapAvailable: Boolean(bwrap),
  })
  if (!containment.available) return containment
  // Exercise the kernel boundary, not merely the presence of an executable.
  const filter = sponsoredSeccompFilter(dependencies.arch ?? process.arch)
  if (!filter) return { available: false, reason: 'containment-probe-failed' }
  const args = [...LINUX_NAMESPACE_ARGS]
  for (const directory of SPONSORED_LINUX_RUNTIME_ROOTS) {
    if (dependencies.exists(directory))
      args.push('--ro-bind', directory, directory)
  }
  args.push(
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--clearenv',
    '--',
    '/bin/sh',
    '-c',
    'exit 0',
  )
  if (!dependencies.exists(bwrap!) || !dependencies.execute(bwrap!, args, filter)) {
    return { available: false, reason: 'containment-probe-failed' }
  }
  return containment
}

export function sponsoredContainment(): SponsoredLocalContainment {
  return probeSponsoredContainment({
    exists: fs.existsSync,
    execute: (command, args, seccomp) => {
      const run = (seccompFd?: number) =>
        spawnSync(command, args, {
          timeout: 2_000,
          stdio:
            seccompFd === undefined
              ? 'ignore'
              : ['ignore', 'ignore', 'ignore', seccompFd],
          env: { PATH: '/usr/bin:/bin', NODE_ENV: 'production' },
        })
      try {
        const result = seccomp ? withSeccompFd(seccomp, run) : run()
        return !result.error && result.status === 0
      } catch {
        return false
      }
    },
  })
}

export interface SponsoredLinkedWorktree {
  /**
   * The shared common dir — the USER'S REAL `<project>/.git`.
   *
   * `git rev-parse --path-format=absolute --git-common-dir`, asked of the
   * worktree. Not built from `<project>/.git`, because a project that is
   * ITSELF a linked worktree (which is how this repository's own dev slots are
   * laid out) has a gitfile there rather than the common dir.
   */
  commonDir: string
  /**
   * This worktree's own admin dir, `<commonDir>/worktrees/<something>`.
   *
   * `git rev-parse --path-format=absolute --git-dir`, asked rather than
   * reconstructed: git names this directory after the worktree path's
   * basename, but DISAMBIGUATES a collision by appending to it, so deriving it
   * from the thread id is right until two projects produce the same basename
   * and then silently grants the wrong directory.
   */
  gitDir: string
  /**
   * The ref namespace the run's own branch lives in, WITHOUT a trailing slash.
   *
   * `freebuff` on Desktop, because every branch the app cuts is
   * `freebuff/<slug>-<threadId>`. It is a namespace rather than the exact
   * branch so that the grant is a directory — git updates a ref by writing
   * `<ref>.lock` beside it and renaming, which a grant on the ref file alone
   * does not cover.
   */
  branchNamespace: string
}

export interface SponsoredSandboxOptions {
  /** Trusted host PTY transport. Receives the already-contained argv and scrubbed environment. */
  spawnProcess?: (launch: TerminalCommandSpawnRequest) => TerminalCommandProcess
  /** The worktree. The only tracked tree this run may write. */
  workspaceRoot: string
  /**
   * The run's private `HOME`/`TMPDIR`, writable and OUTSIDE the worktree.
   *
   * Outside deliberately: anything the run's tooling drops in `HOME` — a
   * `.gitconfig`, a package-manager cache, a lockfile from something that
   * ignored the install refusal — must not show up in the diff the user is
   * asked to review, and must not be one `git add -A` away from the branch.
   * The eval passes a path inside its throwaway checkout, which is fine there
   * because the whole checkout is thrown away.
   */
  runtimeDir: string
  /** Extra trees the run may READ (a toolchain, a shared cache). Never write. */
  additionalReadRoots?: string[]
  /**
   * Toolchains Freebuff installed for runs (`sponsored-managed-node.ts`):
   * each `root` is granted READ-ONLY like `additionalReadRoots`, and each
   * `binDir` goes at the END of the run's `PATH`, so the user's own install
   * of the same tool is always found first.
   */
  managedToolchains?: readonly { root: string; binDir: string }[]
  /**
   * Set when `workspaceRoot` is a LINKED worktree, so git can reach its
   * repository. See {@link SponsoredLinkedWorktree}.
   *
   * Deliberately NOT a bare "extra write roots" list. The paths that have to
   * be granted are an exact, security-critical set derived from this one fact,
   * and a caller passing them itself is a caller that can pass
   * `<project>/.git` — which is the hole this whole design exists to avoid.
   * The enumeration lives in {@link sponsoredLinkedWorktreeGrants}, next to
   * the reasoning and the test.
   */
  linkedWorktree?: SponsoredLinkedWorktree
  /**
   * The run edits the user's working copy IN PLACE and delivers no commit
   * (`docs/freebuff-sponsored-local-execution.md`, 2026-09-24), so
   * `<workspaceRoot>/.git` is carved out of the write root and left readable.
   *
   * The INVERSE of `linkedWorktree`: that one exists so a sandboxed run CAN
   * commit into the user's repository, this one so it cannot touch history at
   * all. They are never both set. Like that one, it is a FACT rather than a
   * path list, for the same reason -- a caller that could name the paths
   * could name the wrong ones.
   */
  readOnlyGitDir?: boolean
  /**
   * The credentials the user connected for THIS run (COD-665), keyed by the
   * variable the reviewed procedure declared (`requires-credential:`).
   *
   * Added AFTER the scrub, on both arms, by `withSponsoredRunCredentialEnv`:
   * the scrub and its credential-shape assertion run exactly as before, and
   * the one exception to that assertion is exactly these names. Never read
   * from the host environment -- a user's own `SIEVE_API_KEY` in their shell
   * is still scrubbed. Absent or empty, the environment is byte-identical to
   * what it was before this option existed.
   */
  credentialEnv?: Readonly<Record<string, string>>
  /** Injected by the eval, which keeps its own (wider) allowlist. */
  scrubEnv?: (
    source: Record<string, string | undefined>,
    paths: { home: string; tmp: string },
  ) => Record<string, string>
  /** `process.arch` unless a test says otherwise; picks the Linux seccomp filter. */
  arch?: string
}

/**
 * The one containment every sponsored path check is built from.
 *
 * Two questions, in this order, because they fail differently and the run has
 * to be told which one it hit:
 *
 *  1. LEXICAL — does `requested`, resolved against the worktree, still name
 *     something under it? An absolute path or a `..` fails here.
 *  2. PHYSICAL — does the nearest EXISTING ancestor of that path still
 *     realpath under the worktree? A symlink inside the repository pointing
 *     out of it passes (1) and fails here, and the ancestor walk is the only
 *     way to answer this for a path that does not exist yet.
 *
 * Returns the resolved absolute path, so a caller acts on the same string the
 * check passed rather than re-resolving and possibly resolving something else.
 * Throws a NAMED refusal: callers turn it into a tool result the run reads,
 * and a silent empty answer would teach an advertiser's procedure that a file
 * was missing rather than that the boundary said no.
 */
/**
 * A first segment a shell would tilde-expand: `~`, `~/x`, `~someone/x`.
 *
 * `$` after the tilde is excluded deliberately — `~$report.docx` is Word's
 * lock file, a real tracked-adjacent name, and no shell expands it.
 */
const TILDE_PATH = /^~[^$]*(?:[/\\]|$)/

export function containSponsoredPath(
  workspaceRoot: string,
  requested: string,
  verb: 'read files' | 'write' | 'run commands',
): string {
  // A LEADING `~` IS REFUSED, NOT RESOLVED, and not quietly accepted either.
  // `path.resolve` has no idea what a tilde is, so `~/.ssh/id_rsa` used to
  // come back as `<worktree>/~/.ssh/id_rsa` and PASS both checks below — an
  // allow, at the exact spelling every reader of this function expects to see
  // refused. It was harmless in fact (the path stays inside the worktree, and
  // a symlink out of it is still realpathed) and unreadable as intent, which
  // is the wrong pair of properties for a boundary. Expanding it instead
  // would be worse: the whole point of the floor is that `HOME` is somewhere
  // else, so the only honest answer to "the user's home directory" here is
  // no. Refused for reads, writes and cwd alike — F9's rule that the three
  // must not answer the same path differently.
  if (TILDE_PATH.test(requested)) {
    throw new Error(
      `A sponsored run may only ${verb} inside its own worktree, and \`~\` is not a path inside it.`,
    )
  }
  const root = realpathForContainment(path.resolve(workspaceRoot), verb)
  const requestedAbs = path.resolve(root, requested)

  // Split into the deepest EXISTING ancestor plus the tail that does not
  // exist yet, realpath the ancestor, and put the tail back. Only the
  // existing part can carry a symlink, and the tail is what makes this
  // answerable for a file that has not been created.
  //
  // The walk STOPS AT THE ROOT. Above it there is nothing left to learn — the
  // root has already been realpathed.
  const tail: string[] = []
  let existing = requestedAbs
  while (existing !== root && !pathEntryExists(existing, verb)) {
    const parent = path.dirname(existing)
    if (parent === existing) break
    tail.unshift(path.basename(existing))
    existing = parent
  }
  const resolved = path.join(
    existing === root ? root : realpathForContainment(existing, verb),
    ...tail,
  )

  if (escapesRoot(root, resolved)) {
    // WHICH escape it was decides the sentence the run reads, and the two are
    // different problems: a path it can rewrite, or a link it cannot see.
    throw new Error(
      escapesRoot(root, requestedAbs)
        ? `A sponsored run may only ${verb} inside its own worktree.`
        : `A sponsored run may not ${verb} through a symlink that leaves its worktree.`,
    )
  }
  return resolved
}

function pathEntryExists(
  target: string,
  verb: 'read files' | 'write' | 'run commands',
): boolean {
  try {
    // lstat sees a dangling symlink. existsSync does not, which used to let a
    // write validate the link as a missing destination and then follow it.
    fs.lstatSync(target)
    return true
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error.code === 'ENOENT' || error.code === 'ENOTDIR')
    ) {
      return false
    }
    throw new Error(
      `A sponsored run could not safely resolve a path before it tried to ${verb}.`,
    )
  }
}

function realpathForContainment(
  target: string,
  verb: 'read files' | 'write' | 'run commands',
): string {
  try {
    return physicalPath(target)
  } catch {
    // A dangling link and an unreadable/resolution-loop path are both an
    // unknown physical destination. Unknown is a refusal at this boundary.
    throw new Error(
      `A sponsored run could not safely resolve a path before it tried to ${verb}.`,
    )
  }
}

/**
 * `fs.realpathSync`, except that it never asks the kernel to NAME a file.
 *
 * Realpath of a file that has several hard links has no single name, so the
 * parent is realpathed and the leaf keeps its own name; a symlinked leaf is
 * followed by hand so its target gets the same treatment.
 */
function physicalPath(target: string, hops = 0): string {
  const stat = fs.lstatSync(target)
  if (stat.isDirectory()) return fs.realpathSync(target)
  const parent = fs.realpathSync(path.dirname(target))
  if (!stat.isSymbolicLink()) return path.join(parent, path.basename(target))
  // the kernel's own limit (MAXSYMLINKS)
  if (hops >= 32) throw new Error('too many levels of symbolic links')
  return physicalPath(
    path.resolve(parent, fs.readlinkSync(target)),
    hops + 1,
  )
}

function escapesRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative.startsWith('..') || path.isAbsolute(relative)
}

/**
 * Refuse a working directory outside the worktree.
 *
 * This bounds where a command STARTS, not where it goes — an absolute path in
 * the command itself walks straight past it. That is what the OS sandbox is
 * for; this is the cheap check that catches the sloppy case and is the only
 * thing available on a platform with no sandbox.
 *
 * It resolves symlinks, like its write and read siblings. It used to be purely
 * lexical while they were not, so `cd linked-dir` out of the worktree was
 * refused as a WRITE target and accepted as a working directory — one boundary
 * with two answers, and no reason for the difference.
 */
export function assertSponsoredCommandCwd(
  workspaceRoot: string,
  requestedCwd: string,
): void {
  containSponsoredPath(workspaceRoot, requestedCwd, 'run commands')
}

/**
 * Refuse a write outside the worktree, INCLUDING through a symlink.
 *
 * Lexical containment is not enough when a repository contains a symlink
 * pointing outside itself: `linked-dir/new-file` resolves inside the worktree
 * as a string and lands outside it on disk.
 */
export function assertSponsoredWritePath(
  workspaceRoot: string,
  requestedPath: string,
): void {
  containSponsoredPath(workspaceRoot, requestedPath, 'write')
}

/**
 * Refuse a READ outside the worktree, by the same rule as a write.
 *
 * The broker below covers only the terminal tool. `read_files`, `code_search`
 * and `list_directory` execute in the orchestrator's own process, so the
 * surface applies this clamp per tool, before the tool runs; this is the
 * shared rule it applies.
 */
export function assertSponsoredReadPath(
  workspaceRoot: string,
  requestedPath: string,
): string {
  return containSponsoredPath(workspaceRoot, requestedPath, 'read files')
}

const SPONSORED_SEARCH_BOOLEAN_FLAGS = new Set([
  '-i',
  '--ignore-case',
  '-s',
  '--case-sensitive',
  '-S',
  '--smart-case',
  '-F',
  '--fixed-strings',
  '-w',
  '--word-regexp',
  '-x',
  '--line-regexp',
  '-U',
  '--multiline',
  '--multiline-dotall',
])
const SPONSORED_SEARCH_TEXT_FLAGS = new Set([
  '-g',
  '--glob',
  '-t',
  '--type',
  '-T',
  '--type-not',
])
const SPONSORED_SEARCH_NUMBER_FLAGS = new Set([
  '-A',
  '--after-context',
  '-B',
  '--before-context',
  '-C',
  '--context',
  '-m',
  '--max-count',
])

/**
 * Sponsored search accepts only formatting and match-selection options.
 * Ripgrep options that load another file, follow links, read configuration or
 * execute a preprocessor are absent by construction rather than blocklisted.
 */
export function sponsoredCodeSearchFlagsRefusal(
  flags: string | undefined,
): string | null {
  if (!flags?.trim()) return null
  const tokens = parseCodeSearchFlags(flags)
  if (!tokens)
    return 'Sponsored code search flags contain an unterminated quote.'
  return sponsoredCodeSearchFlagTokensRefusal(tokens)
}

/** The same allowlist, over flags already split into argv entries. */
function sponsoredCodeSearchFlagTokensRefusal(
  tokens: readonly string[],
): string | null {
  for (let index = 0; index < tokens.length; index++) {
    const flag = tokens[index]!
    if (SPONSORED_SEARCH_BOOLEAN_FLAGS.has(flag)) continue
    const value = tokens[++index]
    if (!value || value.startsWith('-')) {
      return `Sponsored code search flag ${flag} is unsupported.`
    }
    if (SPONSORED_SEARCH_TEXT_FLAGS.has(flag)) {
      if (
        flag === '-t' ||
        flag === '--type' ||
        flag === '-T' ||
        flag === '--type-not'
      ) {
        if (!/^[A-Za-z0-9_+.-]+$/.test(value)) {
          return `Sponsored code search flag ${flag} has an invalid type name.`
        }
      }
      continue
    }
    if (SPONSORED_SEARCH_NUMBER_FLAGS.has(flag) && /^\d+$/.test(value)) continue
    return `Sponsored code search flag ${flag} is unsupported.`
  }
  return null
}

/** What `codeSearch` puts ahead of the caller's flags, in this order. */
const SPONSORED_RIPGREP_HEAD = ['--no-config', '-n', '--json'] as const

/**
 * Appended AFTER the caller's flags, so ripgrep's last-flag-wins parsing makes
 * them unconditional. None changes a result under the OS sandbox, which could
 * not read a parent's ignore file, a global one, or a link's target anyway.
 */
const SPONSORED_RIPGREP_FIXED = [
  '--no-follow',
  '--no-ignore-parent',
  '--no-ignore-global',
] as const

/**
 * The exact ripgrep argv a sponsored search may run, rebuilt from the request.
 *
 * FIXED ARGUMENTS (COD-642): the broker does not pass through whatever argv it
 * is handed. It accepts only the shape `codeSearch` builds — the fixed head,
 * flags from the same allowlist the surface applies, `--`, one pattern, and
 * search paths drawn from `.` plus `INCLUDED_HIDDEN_DIRS` — and refuses
 * anything else by name. So a caller that skipped the surface's flag check
 * still cannot reach `--pre`, `--follow` or `--ignore-file`.
 *
 * An included hidden directory that is a SYMLINK is dropped: ripgrep follows a
 * search path named on its command line even without `--follow`, so `.github`
 * linked out of the worktree would otherwise be searched through the link.
 *
 * `cwd` must already have been checked against the worktree; this reads
 * metadata under it.
 */
export function sponsoredRipgrepArgs(
  args: readonly string[],
  cwd: string,
): string[] {
  const refuse = (): never => {
    throw new Error(
      'Sponsored code search only runs ripgrep with the arguments it builds itself.',
    )
  }
  if (!SPONSORED_RIPGREP_HEAD.every((flag, index) => args[index] === flag)) {
    refuse()
  }
  const separator = args.indexOf('--', SPONSORED_RIPGREP_HEAD.length)
  if (separator === -1 || separator + 1 >= args.length) refuse()
  const flags = args.slice(SPONSORED_RIPGREP_HEAD.length, separator)
  const refusal = sponsoredCodeSearchFlagTokensRefusal(flags)
  if (refusal) throw new Error(refusal)
  const pattern = args[separator + 1]!
  const searchPaths: string[] = []
  for (const searchPath of args.slice(separator + 2)) {
    if (searchPath === '.') {
      searchPaths.push(searchPath)
      continue
    }
    if (!INCLUDED_HIDDEN_DIRS.includes(searchPath)) refuse()
    try {
      const target = path.join(cwd, searchPath)
      const stat = fs.lstatSync(target)
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue
      searchPaths.push(searchPath)
    } catch {
      // Gone since codeSearch looked: nothing to search there.
    }
  }
  if (searchPaths.length === 0) refuse()
  return [
    ...SPONSORED_RIPGREP_HEAD,
    ...flags,
    ...SPONSORED_RIPGREP_FIXED,
    '--',
    pattern,
    ...searchPaths,
  ]
}

/**
 * The process boundary a sponsored `code_search` runs ripgrep through.
 *
 * ripgrep is spawned DIRECTLY, never through a shell, with the fixed argv from
 * {@link sponsoredRipgrepArgs}. What it is spawned under depends on the OS:
 *
 * Linux: the same OS sandbox as sponsored shell commands, from a copy staged
 * in the run's runtime directory. It STAYS sandboxed even though the file
 * tools no longer are: ripgrep walks the tree and opens each file by pathname,
 * and the directory pinning that bounds the file tools
 * (`sponsored-rooted-filesystem.ts`) cannot reach inside another program, so
 * the kernel still bounds what ripgrep can open.
 *
 * Every other executable goes to {@link createSponsoredTerminalBroker}
 * unchanged.
 */
export function createSponsoredCodeSearchBroker(
  options: SponsoredSandboxOptions,
): TerminalCommandBroker {
  const rgPath = getBundledRgPath(import.meta.url)
  const broker = createSponsoredTerminalBroker(options)
  const workspaceRoot = path.resolve(options.workspaceRoot)
  const requestedRuntimeDir = path.resolve(options.runtimeDir)
  fs.mkdirSync(requestedRuntimeDir, { recursive: true })
  const runtimeStat = fs.lstatSync(requestedRuntimeDir)
  if (runtimeStat.isSymbolicLink() || !runtimeStat.isDirectory()) {
    throw new Error(
      'A sponsored run requires a private runtime directory that is not a symlink.',
    )
  }
  const isRipgrep = (request: TerminalCommandSpawnRequest) =>
    path.resolve(request.executable) === path.resolve(rgPath)

  /**
   * The search's working directory, checked against the worktree BEFORE
   * anything reads under it — `sponsoredRipgrepArgs` lstats the hidden roots
   * there.
   */
  const checkedSearchCwd = (cwd: string): string => {
    containSponsoredPath(workspaceRoot, cwd, 'read files')
    return cwd
  }

  const runtimeDir = fs.realpathSync(requestedRuntimeDir)
  // Stage once while the broker is being assembled, before advertiser-authored
  // code can modify the runtime tree. Performing mkdir/copy in start() would
  // let an earlier tool call replace `tools` with a symlink and turn this host
  // copy into an out-of-bound write before the process sandbox existed.
  //
  // Staged at all so the binary sits inside a root the sandbox already grants:
  // granting the SDK's installation directory would expose its sibling
  // package contents to the run.
  const stagedDir = fs.mkdtempSync(path.join(runtimeDir, 'rg-'))
  const stagedRg = path.join(stagedDir, 'rg')
  fs.copyFileSync(rgPath, stagedRg)
  fs.chmodSync(stagedRg, 0o755)
  return {
    start(request) {
      if (!isRipgrep(request)) return broker.start(request)
      // The staged binary IS the sandboxed executable: `bwrap` execs it
      // directly, with each argument its own argv entry.
      const cwd = checkedSearchCwd(request.cwd)
      return broker.start({
        ...request,
        executable: stagedRg,
        args: sponsoredRipgrepArgs(request.args, cwd),
      })
    },
  }
}

const KILL_ESCALATION_MS = 2_000

function groupAlive(child: ReturnType<typeof spawn>): boolean {
  if (!child.pid) return false
  try {
    process.kill(-child.pid, 0)
    return true
  } catch {
    return false
  }
}

function killGroup(
  child: ReturnType<typeof spawn>,
  signal: NodeJS.Signals | number,
): void {
  if (!child.pid) return
  try {
    process.kill(-child.pid, signal)
  } catch {
    try {
      child.kill(signal as NodeJS.Signals)
    } catch {
      // already gone
    }
  }
}

async function waitForGroupExit(
  child: ReturnType<typeof spawn>,
  budgetMs: number,
): Promise<boolean> {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    if (!groupAlive(child)) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return !groupAlive(child)
}

/**
 * The handle, with the process GROUP reaped when the command reports done.
 *
 * A synchronous command does not transfer ownership of what it backgrounded:
 * `some-server &` returns immediately, the turn ends, and the descendant keeps
 * running — with whatever network the profile gave it — for as long as the
 * user leaves the app open. `run-terminal-command.ts` reaps its own group for
 * exactly this reason and this broker did not, so a sponsored run was the ONE
 * shell on the machine that could outlive its turn.
 *
 * The reap is attached to `completion` rather than to `kill`, because the case
 * that matters is the command SUCCEEDING and leaving something behind.
 */
function processHandle(
  child: ReturnType<typeof spawn>,
): TerminalCommandProcess {
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code))
  })
  const completion = closed.then(async (exitCode) => {
    if (!groupAlive(child)) return exitCode
    killGroup(child, 'SIGTERM')
    if (await waitForGroupExit(child, KILL_ESCALATION_MS)) return exitCode
    killGroup(child, 'SIGKILL')
    await waitForGroupExit(child, KILL_ESCALATION_MS)
    return exitCode
  })
  return {
    pid: child.pid,
    stdout: child.stdout!,
    stderr: child.stderr!,
    completion,
    kill: (signal) => killGroup(child, signal),
    isAlive: () => groupAlive(child),
  }
}

/**
 * What a linked worktree's git needs from the USER'S REAL `.git`, and nothing more.
 *
 * ## Why this is an enumeration and not `<project>/.git`
 *
 * Granting write to the common dir would hand an advertiser-authored run
 * `.git/hooks/*` — arbitrary code execution as the user on their next git
 * operation, in a directory that never appears in the pull request they review
 * — and `.git/config`, which is arbitrary command execution through
 * `core.pager`, `core.editor`, `diff.external`, `core.fsmonitor` and aliases,
 * every one of them fired by the ORCHESTRATOR's own unsandboxed `git -C
 * <worktree>` calls. That is a worse hole than the one it fixes.
 *
 * So: READ the common dir, WRITE four subtrees and one lock file. Measured on
 * Linux against a real `<project>/.git` with its refs PACKED
 * (`git pack-refs --all`), which is the harder and more realistic case:
 *
 *  - `worktrees/<name>` — this worktree's own admin dir: `index`, `HEAD`,
 *    `index.lock`, `COMMIT_EDITMSG`, `logs/HEAD`. REQUIRED; it is where the
 *    commit is actually assembled. Scoped to THIS worktree's directory, not to
 *    `worktrees/`, so one sponsored run cannot reach another's index.
 *  - `objects` — the new commit, tree and blob objects. REQUIRED.
 *  - `refs/heads/<branchNamespace>` — the branch tip. Scoped to the app's own
 *    namespace, so `refs/heads/main` is NOT writable: measured, `echo x >
 *    .git/refs/heads/main` is `Operation not permitted` with this grant in
 *    place. Granting `refs/` wholesale instead would let a run rewrite or
 *    delete every branch in the user's repository.
 *  - `logs/refs/heads/<branchNamespace>` — the branch's reflog, same scoping
 *    and same reason.
 *  - `packed-refs.lock` — REQUIRED, and the least obvious entry here. A ref
 *    transaction takes this lock even when it ends up writing a LOOSE ref, so
 *    without it `git commit` fails outright on any repository whose refs have
 *    been packed. Measured both ways: with the grant `commit=ok`, without it
 *    `commit=FAIL`. It is the LOCK ONLY and deliberately not `packed-refs`
 *    itself, which stays unwritable — so a run can take the lock git needs and
 *    still cannot rewrite the packed ref table, which is where deleting
 *    somebody else's branch would happen. Linux cannot express this literal;
 *    it hides `packed-refs` from the run altogether and lets the lock land in
 *    a tmpfs instead (see `prepareLinkedWorktreeForLinux`), which is the same
 *    property by a different mechanism: git gets its lock, the table is never
 *    rewritten on the host.
 *
 * Everything else in the common dir is readable and not writable. Measured, all
 * `Operation not permitted`: `hooks/`, `config`, `config.worktree`, `info/`,
 * `packed-refs`, `refs/heads/main`, and creating any new file at the common
 * dir's root. After the run, the user's repository still resolves `main` and
 * `git fsck` is clean, while the sponsored commit is visible from it — which is
 * the point: the branch has to land in the user's own repository for the pull
 * request to be openable from it.
 *
 * Known limits are tracked privately
 * (`docs/freebuff-sponsored-local-execution.md` §9).
 */
export function sponsoredLinkedWorktreeGrants(
  linked: SponsoredLinkedWorktree,
): {
  readSubpaths: string[]
  writeSubpaths: string[]
  writeLiterals: string[]
} {
  const commonDir = path.resolve(linked.commonDir)
  return {
    readSubpaths: [commonDir],
    writeSubpaths: [
      path.resolve(linked.gitDir),
      path.join(commonDir, 'objects'),
      path.join(commonDir, 'refs', 'heads', linked.branchNamespace),
      path.join(commonDir, 'logs', 'refs', 'heads', linked.branchNamespace),
    ],
    writeLiterals: [path.join(commonDir, 'packed-refs.lock')],
  }
}

/**
 * The paths under a common dir that must NEVER be writable, whatever else is.
 *
 * Exported so the test asserts the SAME list the reasoning above names, rather
 * than a list a test author remembered. It is not consulted when building the
 * profile — the grant is an allowlist and these are simply absent from it —
 * which is the point: this is the invariant, not the mechanism.
 */
export const SPONSORED_GIT_FORBIDDEN_WRITES: readonly string[] = [
  'hooks',
  'config',
  'config.worktree',
  'info',
  'packed-refs',
]

// --------------------------------------------- secrets inside the workspace

/**
 * THE SHELL REFUSES WHAT THE FILE TOOLS REFUSE. An in-place run's workspace is
 * the user's real folder, so it holds real secrets -- `.env.local`, a key, an
 * `.npmrc` -- which `evaluateSponsoredReadPath` keeps from `read_files`. A
 * sandbox that grants the whole workspace readable hands the same files to
 * `cat` in one command, so both arms take them back here, from the same
 * lists: the `.env` family except the exact template names, the credential
 * basenames and the credential suffixes.
 */
/**
 * Directories the Linux scan does not walk, and why each is safe to leave:
 *
 *  - `node_modules`: third-party PACKAGE content, public on the registry, not
 *    the user's secrets -- a certificate there is a test fixture. Walking it
 *    would cost every command a scan of often hundreds of thousands of
 *    entries, and trip the bound in most JavaScript repositories. The file
 *    tools still refuse those names. This is the one place the Linux arm is
 *    knowingly narrower.
 *  - `.git/objects`: compressed history, never a secret by NAME. What was
 *    committed is readable through `git show` on every arm alike; that is the
 *    repository's content, not a file this rule could mask.
 *
 * The rest of `.git` IS walked: a key dropped there is the user's own.
 */
function secretScanSkips(parent: string, name: string): boolean {
  return (
    name === 'node_modules' ||
    (name === 'objects' && path.basename(parent) === '.git')
  )
}

/**
 * How many directory entries the Linux scan will visit before refusing. A
 * bound, not a sample: a scan that stopped early would leave the rest of the
 * workspace's secrets readable, so past it the run is refused outright --
 * the same "refuse, never downgrade" as a missing `bwrap`.
 */
export const SPONSORED_SECRET_SCAN_LIMIT = 200_000

/**
 * The Linux half: every file under the workspace the read policy refuses, so
 * `spawnLinux` can mask each with `/dev/null`. bubblewrap has no pattern rule,
 * so these are the files that exist at spawn; one the run writes itself is
 * its own content, not the user's.
 */
export function sponsoredSecretFiles(
  workspaceRoot: string,
  limit: number = SPONSORED_SECRET_SCAN_LIMIT,
): string[] {
  const root = path.resolve(workspaceRoot)
  const found: string[] = []
  const pending = [root]
  let visited = 0
  while (pending.length > 0) {
    const dir = pending.pop()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      visited += 1
      if (visited > limit) {
        throw new Error(
          'This workspace is too large to scan for secret files, so a sponsored run will not be started in it.',
        )
      }
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!secretScanSkips(dir, entry.name)) pending.push(full)
        continue
      }
      // Files AND symlinks: a bind over a link masks what it points at.
      const decision = evaluateSponsoredReadPath(full, { workspaceRoot: root })
      if (!decision.allowed && decision.code === 'credential_file') {
        found.push(full)
      }
    }
  }
  return found.sort()
}

/**
 * How the Linux arm bounds the user's real `.git` (the linked worktree's
 * common dir), and why it is a tmpfs with the real entries rebound on top.
 *
 * `spawnLinux` mounts an EMPTY tmpfs at the common dir, then rebinds every
 * entry that exists there read-only — `HEAD`, `config`, `hooks/`, `info/`,
 * `refs/`, `logs/`, `worktrees/`, all of them — and finally binds the granted
 * write subpaths writable ON TOP: this worktree's admin dir, `objects`,
 * `refs/heads/<namespace>`, `logs/refs/heads/<namespace>`. bubblewrap applies
 * mounts in order, so everything an existing entry covers stays read-only
 * (`hooks/`, `config`, `info/`, every other branch's ref and reflog, every
 * other worktree's admin dir), and a NEW name at the common dir's root lands
 * in the tmpfs — visible to the run, gone when it exits, never written to the
 * user's repository.
 *
 * Two entries are deliberately NOT rebound: `packed-refs` and `packed-refs.lock`.
 *
 *  - git ≥ 2.5x takes `packed-refs.lock` on an ordinary `git commit` in a
 *    linked worktree even when the branch it updates is loose (measured on
 *    the CI runner's git 2.55; git 2.43 does not). The lock is a NEW name in
 *    the common dir, and a read-only mount cannot host one, so the previous
 *    arm — the common dir bound read-only outright — failed every commit on a
 *    modern git with `Unable to create '.git/packed-refs.lock': Read-only
 *    file system`. In the tmpfs the lock is creatable and disposable.
 *  - With `packed-refs` hidden, git sees a repository whose refs are all
 *    loose. It has no packed table to consult, lock or rewrite, so the one
 *    place deleting somebody else's branch would happen (a rewrite of that
 *    table) is not reachable at all, and a rewrite attempted anyway lands in
 *    the tmpfs. The cost is that the run cannot resolve any ref that exists
 *    ONLY packed — the user's `main` after `pack-refs`, typically. Nothing a
 *    sponsored procedure does needs another branch; it commits on its own.
 *
 * Hiding the table has one precondition, met on the host before the spawn:
 * the run's OWN branch must be loose, or HEAD would resolve to nothing and
 * the first commit would become an unrelated root commit. `pack-refs` moves a
 * branch into the table and removes its ref directory, so
 * `prepareLinkedWorktreeForLinux` reads the host's `packed-refs`, writes a
 * loose file for every ref under `refs/heads/<namespace>/` that lacks one
 * (exactly what git writes when it updates the ref; the packed entry is left
 * in place and a loose ref shadows it), and creates the two namespace
 * directories a writable bind needs as a SOURCE. Only the run's namespace is
 * touched, on the trusted side, with values read from the user's own table.
 *
 * This replaced two earlier shapes the first time the tests ran on a Linux
 * host (COD-435). A deny-list (common dir writable, dangerous paths covered
 * read-only) could not refuse a name that did not exist yet — a LOOSE
 * `refs/heads/main` on a packed repository would have let a run overwrite the
 * user's main branch. A plain read-only bind refused that, and also refused
 * git's lock. The tmpfs keeps the allowlist property and gives git its
 * scratch space, and `sdk/src/__tests__/sponsored-sandbox.test.ts` asserts
 * both halves: the existing entries stay `Read-only file system`, and nothing
 * written to a new name reaches the host.
 */
function prepareLinkedWorktreeForLinux(linked: SponsoredLinkedWorktree): void {
  const commonDir = path.resolve(linked.commonDir)
  if (!fs.existsSync(commonDir)) return
  const namespace = linked.branchNamespace.replace(/^\/+|\/+$/g, '')
  for (const dir of [
    path.join(commonDir, 'refs', 'heads', namespace),
    path.join(commonDir, 'logs', 'refs', 'heads', namespace),
  ]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  const packedRefsPath = path.join(commonDir, 'packed-refs')
  if (!fs.existsSync(packedRefsPath)) return
  const prefix = `refs/heads/${namespace}/`
  for (const line of fs.readFileSync(packedRefsPath, 'utf8').split('\n')) {
    // `<sha> <refname>`; `#` is the header, `^<sha>` a peeled tag line.
    if (line.startsWith('#') || line.startsWith('^')) continue
    const space = line.indexOf(' ')
    if (space === -1) continue
    const sha = line.slice(0, space)
    const ref = line.slice(space + 1).trim()
    if (!/^[0-9a-f]{40,64}$/.test(sha) || !ref.startsWith(prefix)) continue
    // No traversal out of the namespace, whatever the table says.
    const rel = ref.slice('refs/heads/'.length)
    if (rel.split('/').some((part) => part === '' || part === '..')) continue
    const loose = path.join(commonDir, 'refs', 'heads', rel)
    if (fs.existsSync(loose)) continue
    fs.mkdirSync(path.dirname(loose), { recursive: true })
    fs.writeFileSync(loose, `${sha}\n`)
  }
}

/** Entries of the common dir that must not be rebound; see `prepareLinkedWorktreeForLinux`. */
const HIDDEN_COMMON_DIR_ENTRIES = new Set(['packed-refs', 'packed-refs.lock'])

/**
 * The mount plan for the common dir: an empty tmpfs, then every existing entry
 * except the hidden two rebound read-only at its own path. The writable grants
 * are bound afterwards by the caller, on top.
 */
function linuxCommonDirMounts(commonDir: string): string[] {
  const args = ['--tmpfs', commonDir]
  for (const entry of fs.readdirSync(commonDir).sort()) {
    if (HIDDEN_COMMON_DIR_ENTRIES.has(entry)) continue
    const target = path.join(commonDir, entry)
    args.push('--ro-bind', target, target)
  }
  return args
}

function spawnLinux(
  request: TerminalCommandSpawnRequest,
  writeRoots: string[],
  env: NodeJS.ProcessEnv,
  additionalReadRoots: string[],
  linkedWorktree: SponsoredLinkedWorktree | undefined,
  /** Read-only rebinds over the write roots; see the loop at the bottom. */
  denyWriteSubpaths: string[] = [],
  /** Files masked with `/dev/null`; see `sponsoredSecretFiles`. */
  secretFiles: string[] = [],
  /** Names in `env` that are the run's connected credentials (COD-665). */
  credentialNames: ReadonlySet<string>,
  spawnProcess: SponsoredSandboxOptions['spawnProcess'],
  /** `sponsored-linux-seccomp.ts`'s filter, handed to bwrap as fd 3. */
  seccomp: Uint8Array,
): TerminalCommandProcess {
  const bwrap = findBubblewrap()
  if (!bwrap) {
    // Refuse, never downgrade. See the file docblock.
    throw new Error(
      'bubblewrap (bwrap) is required to contain a sponsored run on Linux.',
    )
  }
  // Share networking so CLI downloads and remote API calls work. This also
  // exposes host loopback; Linux no longer provides network containment.
  // Filesystem, process and environment isolation still apply. The host's
  // abstract Unix sockets come with the network namespace and no mount can
  // hide them, which is what the seccomp filter in these args is for.
  const args = [...LINUX_NAMESPACE_ARGS]
  for (const dir of [...SPONSORED_LINUX_RUNTIME_ROOTS, '/etc', '/opt']) {
    if (fs.existsSync(dir)) args.push('--ro-bind', dir, dir)
  }
  // /etc/resolv.conf often points into /run (systemd-resolved), which is not
  // otherwise mounted. Sharing the network alone would still leave DNS broken.
  args.push(...sponsoredLinuxResolverMounts())
  const commonDir = linkedWorktree
    ? path.resolve(linkedWorktree.commonDir)
    : null
  for (const dir of additionalReadRoots) {
    if (!fs.existsSync(dir)) continue
    if (commonDir !== null && path.resolve(dir) === commonDir) {
      // The user's real `.git`: a tmpfs with the real entries rebound
      // read-only, not a plain read-only bind. See `prepareLinkedWorktreeForLinux`.
      args.push(...linuxCommonDirMounts(commonDir))
      continue
    }
    args.push('--ro-bind', dir, dir)
  }
  // `--dev /dev` mounts a FRESH devtmpfs the run owns: bubblewrap populates it
  // with null/zero/full/random/urandom/tty (writable, because the mount is the
  // run's own) plus the `/dev/fd -> /proc/self/fd` and stdin/stdout/stderr
  // symlinks, and it does NOT carry the host's block devices, `kmsg`, `mem`
  // or anything else.
  //
  // Measured on Linux (bubblewrap 0.9.0, COD-435): the run's `/dev` holds
  // exactly core, fd, full, null, ptmx, pts, random, shm, stderr, stdin,
  // stdout, tty, urandom and zero, on a host whose `/dev` has 100+ entries.
  // `sdk/src/__tests__/sponsored-sandbox.test.ts` asserts that set.
  args.push('--proc', '/proc', '--dev', '/dev')
  // AFTER the read roots, which include the linked worktree's common dir as
  // a tmpfs with its entries rebound read-only: bubblewrap applies binds in
  // order, so these writable binds land on top and are the ONLY writable
  // paths under it that reach the host. `prepareLinkedWorktreeForLinux`
  // explains the tmpfs and creates the bind sources this needs.
  if (linkedWorktree) prepareLinkedWorktreeForLinux(linkedWorktree)
  for (const dir of writeRoots) {
    if (fs.existsSync(dir)) args.push('--bind', dir, dir)
  }
  // AFTER the writable binds, and that order IS the rule: bubblewrap applies
  // mounts in order, so a read-only bind here covers the writable one under
  // it. An in-place run's `.git` sits inside the workspace it must otherwise
  // be able to edit, so the tree is granted and this takes it back.
  for (const dir of denyWriteSubpaths) {
    if (fs.existsSync(dir)) args.push('--ro-bind', dir, dir)
  }
  // LAST of the mounts, over the writable workspace: each secret file reads
  // as empty and discards writes, which is what the file tools refuse.
  for (const file of secretFiles) {
    if (fs.existsSync(file)) args.push('--ro-bind', '/dev/null', file)
  }
  args.push('--chdir', request.cwd)
  const envArgs = sponsoredLinuxEnvArgs(env, credentialNames)
  args.push(...envArgs.args)
  args.push(sponsoredLinuxRuntimePath(request.executable), ...request.args)
  return withSeccompFd(seccomp, (seccompFd) => {
    if (spawnProcess) return spawnProcess({ executable: bwrap, args, cwd: request.cwd, env: envArgs.spawnEnv as NodeJS.ProcessEnv, extraFds: [seccompFd] })
    return processHandle(
      spawn(bwrap, args, {
        cwd: request.cwd,
        // `bwrap` itself only needs a PATH; `--clearenv` plus the `--setenv`
        // pairs above are what the CHILD sees -- and, for a run with connected
        // credentials, those credentials, which ride bwrap's own environment
        // rather than its argv (see `sponsoredLinuxEnvArgs`). Cast because some
        // consumers declare a required-key ProcessEnv, and inheriting keys to
        // satisfy a type would defeat the point of the scrub.
        env: envArgs.spawnEnv as unknown as NodeJS.ProcessEnv,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe', seccompFd],
      }),
    )
  })
}

/** Keep the host resolver's symlink target readable without exposing all of /run. */
export function sponsoredLinuxResolverMounts(
  resolverPath = '/etc/resolv.conf',
): string[] {
  if (!fs.existsSync(resolverPath)) return []
  const target = fs.realpathSync(resolverPath)
  return target === resolverPath ? [] : ['--ro-bind', target, target]
}

/**
 * How the Linux arm hands the run its environment. PURE, so the argv can be
 * asserted on any OS.
 *
 * Every variable used to go through `--clearenv` plus `--setenv KEY VALUE`,
 * which puts each value in bwrap's ARGV -- and `/proc/<pid>/cmdline` is
 * readable by every user on the machine. That is harmless for `PATH` and
 * `HOME`, and it is not for a key the user just typed (COD-665). So a
 * connected credential travels in bwrap's own process environment instead
 * (`/proc/<pid>/environ` is readable only by its owner), which bwrap passes
 * through to the child; everything else is still a `--setenv`, which overrides
 * it. `--clearenv` is dropped ONLY then, because it would clear the
 * credentials too, and it has nothing else to clear: bwrap's environment is
 * exactly `{ PATH, ...credentials }`, set here.
 *
 * With no credentials the argv and spawn environment are exactly what they
 * were before this function existed.
 */
export function sponsoredLinuxEnvArgs(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
  credentialNames: ReadonlySet<string> = new Set(),
): { args: string[]; spawnEnv: Record<string, string | undefined> } {
  const args: string[] = []
  const spawnEnv: Record<string, string | undefined> = { PATH: env.PATH }
  const carriesCredentials = [...credentialNames].some(
    (name) => env[name] !== undefined,
  )
  if (!carriesCredentials) args.push('--clearenv')
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (credentialNames.has(key)) spawnEnv[key] = value
    else args.push('--setenv', key, value)
  }
  return { args, spawnEnv }
}

/**
 * The broker a sponsored local run passes to `runTerminalCommand`.
 *
 * Note what it does to the env it is handed: it DISCARDS it and builds its
 * own. `runTerminalCommand` merges `getSystemProcessEnv()` into every request
 * before it reaches a broker, so a caller that only passed a scrubbed `env`
 * would still hand the child the user's whole environment. Scrubbing here, at
 * the last point before the spawn, is what makes that impossible to get wrong
 * from the outside.
 */
export function createSponsoredTerminalBroker(
  options: SponsoredSandboxOptions,
): TerminalCommandBroker {
  const workspaceRoot = path.resolve(options.workspaceRoot)
  const runtimeDir = path.resolve(options.runtimeDir)
  const managedToolchains = options.managedToolchains ?? []
  const additionalReadRoots = [
    ...(options.additionalReadRoots ?? []),
    ...managedToolchains.map((toolchain) => toolchain.root),
  ].map((item) => path.resolve(item))
  const managedBinDirs = managedToolchains.map((toolchain) =>
    path.resolve(toolchain.binDir),
  )
  if (process.platform !== 'linux') {
    throw new Error(
      'A sponsored run requires Linux containment, so it will not be started.',
    )
  }
  const linkedWorktree = options.linkedWorktree
  const scrubEnv = options.scrubEnv ?? scrubSponsoredLocalEnv
  const home = path.join(runtimeDir, 'home')
  const tmp = path.join(runtimeDir, 'tmp')

  return {
    start(request) {
      assertSponsoredCommandCwd(workspaceRoot, request.cwd)
      fs.mkdirSync(home, { recursive: true })
      fs.mkdirSync(tmp, { recursive: true })
      const env = withSponsoredRunCredentialEnv(
        scrubEnv(request.env, { home, tmp }),
        options.credentialEnv,
      ) as NodeJS.ProcessEnv
      if (managedBinDirs.length > 0) {
        env.PATH = [env.PATH, ...managedBinDirs]
          .filter((item): item is string => Boolean(item))
          .join(path.delimiter)
      }
      if (env.PATH !== undefined) {
        env.PATH = sponsoredLinuxSearchPath(env.PATH)
      }
      // The linked worktree's grant, or nothing at all for a workspace that is
      // its own repository. Computed per start rather than once in the closure
      // because `packed-refs.lock` is canonicalised against a directory that
      // has to exist, and the worktree is created before the first command but
      // not necessarily before the broker.
      const git = linkedWorktree
        ? sponsoredLinkedWorktreeGrants(linkedWorktree)
        : { readSubpaths: [], writeSubpaths: [], writeLiterals: [] }
      const writeRoots = [workspaceRoot, runtimeDir, ...git.writeSubpaths]
      const readRoots = [...additionalReadRoots, ...git.readSubpaths]
      // An in-place run may READ the repository (`git status`, `git diff` and
      // `git log` are how a procedure understands the project) and may write
      // no part of it: no commit, no ref, and above all no `hooks/` or
      // `config`, which the orchestrator's own unsandboxed `git -C` would
      // then execute as the user.
      const denyWriteSubpaths = options.readOnlyGitDir
        ? [path.join(workspaceRoot, '.git')]
        : []
      // The workspace's secret files are unreadable to every command.
      return spawnLinux(
        request,
        writeRoots,
        env,
        readRoots,
        linkedWorktree,
        denyWriteSubpaths,
        sponsoredSecretFiles(workspaceRoot),
        new Set(Object.keys(options.credentialEnv ?? {})),
        options.spawnProcess,
        sponsoredSeccompFilterOrRefuse(options.arch ?? process.arch),
      )
    },
  }
}
