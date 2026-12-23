/**
 * What an accepted Agentic Ads Lab run is told, and what its mid-run account
 * step answers. The lab exists to predict production sponsored runs, so these
 * are MIRRORED from Desktop, sentence for sentence wherever the sentence
 * holds in a Cloud VM:
 *
 *  - the turn prompt from `freebuff-desktop/src/server/services/sponsored-run.ts`
 *    (`buildSponsoredPrompt`, `SPONSORED_TASK_FRAMING`, ...),
 *  - the system prompt sections from Desktop's sponsored agent
 *    (`harness/sponsored-agent.ts`, deleted 2026-11 with the local turn
 *    runner, so those sections are no longer pinned to a source),
 *  - the account step's questions and notes from
 *    `freebuff-desktop/src/server/services/sponsored-signup.ts`.
 *
 * `web/src/server/desktop-cloud/lab-sponsored-parity.test.ts` reads those
 * files as text and fails when a mirrored string stops matching, the way
 * the CLI's mirror is pinned (`cli/src/utils/sponsored-agent.ts`).
 *
 * The system prompt sections are APPENDED to base3's, never substituted for
 * it, as the CLI does: a lab run is an ordinary free-mode request on the
 * tester's session, and the completions route checks that its root prompt
 * opens with base3's text (`FREEBUFF_ROOT_SYSTEM_PROMPT_OPENINGS`,
 * `web/src/llm-api/root-prompt-shape.ts`). Desktop's sponsored agent opens
 * with its own sentence only because its requests go to the sponsored compute
 * route instead.
 */
import { TURN_ENDING_RULE } from '../constants/turn-ending-rule'
import { sponsoredProcedurePrompt } from './sponsored-procedure-inputs'
import {
  SPONSORED_RUN_CONTEXT_HEADING,
  SPONSORED_RUN_DEFERRED_SIGNUP_CREDENTIALS,
  SPONSORED_RUN_DEFERRED_SIGNUP_LINK,
  SPONSORED_RUN_LOCKFILE_RESTORE_COMMANDS,
  SPONSORED_RUN_NO_KEYS_IN_CHAT_BULLET,
  SPONSORED_RUN_RESULT_REPORT,
  SPONSORED_RUN_SCOPE_GUIDANCE,
  SPONSORED_RUN_TASK_FRAMING,
  SPONSORED_RUN_WEB_GUIDANCE,
} from './sponsored-run-prompt'

import type { SponsoredProcedureRuntimeInputs } from './sponsored-procedure-inputs'

import type { SponsoredRunCredential } from './sponsored-run-credentials'

// ---------------------------------------------------------------- turn prompt
//
// The sentences are the canonical run prompt's (`./sponsored-run-prompt.ts`),
// which is Desktop's; these names stay for the Lab and the legacy CLI.

/** MIRRORED: Desktop's `SPONSORED_TASK_FRAMING`. */
const LAB_SPONSORED_TASK_FRAMING = SPONSORED_RUN_TASK_FRAMING

/** MIRRORED: Desktop's `SPONSORED_CONTEXT_HEADING`. */
const LAB_SPONSORED_CONTEXT_HEADING = SPONSORED_RUN_CONTEXT_HEADING

/** MIRRORED: Desktop's `SPONSORED_SCOPE_GUIDANCE`, report_friction included. */
const LAB_SPONSORED_SCOPE_GUIDANCE = SPONSORED_RUN_SCOPE_GUIDANCE

/** MIRRORED: Desktop's `SPONSORED_RESULT_REPORT`. */
const LAB_SPONSORED_RESULT_REPORT = SPONSORED_RUN_RESULT_REPORT

/** MIRRORED: Desktop's deferred account step with a tracked signup link (COD-827). */
export const LAB_DEFERRED_SIGNUP_LINK = SPONSORED_RUN_DEFERRED_SIGNUP_LINK

/** MIRRORED: Desktop's deferred account step for a credential-only campaign (COD-827). */
export const LAB_DEFERRED_SIGNUP_CREDENTIALS =
  SPONSORED_RUN_DEFERRED_SIGNUP_CREDENTIALS

/** MIRRORED: Desktop's `SPONSORED_NO_KEYS_IN_CHAT_BULLET`. */
export const LAB_NO_KEYS_IN_CHAT_BULLET = SPONSORED_RUN_NO_KEYS_IN_CHAT_BULLET

/**
 * Commands that restore a project's existing dependencies from its lockfile,
 * and nothing else (`SPONSORED_RUN_LOCKFILE_RESTORE_COMMANDS`).
 */

/** Whether `command` is exactly one lockfile restore, spacing aside. */

/**
 * "How to carry it out here": Desktop's in-place rules, because a lab run,
 * like an in-place one, delivers uncommitted edits, for where it runs
 * (`SPONSORED_RUN_WEB_GUIDANCE`).
 */
const LAB_SPONSORED_GUIDANCE = SPONSORED_RUN_WEB_GUIDANCE

/** The newest user messages a run is given as background, as Desktop bounds them. */

const LAB_TASK_CONTEXT_MAX_CHARS = 8_192

/**
 * The chat's own user messages, oldest first, bounded the way Desktop's
 * `sponsoredTaskEvidence` bounds them: at most eight, whole messages up to
 * 8,192 characters, and only the newest cut (head and tail) when it alone
 * exceeds the budget.
 */

/** Desktop's `excerptTaskMessage`: tail-weighted, the cut marked in the text. */
function excerpt(text: string, max = LAB_TASK_CONTEXT_MAX_CHARS): string {
  if (text.length <= max) return text
  const marker = (omitted: number) =>
    ` [… ${omitted.toLocaleString('en-US')} characters omitted] `
  const keep = Math.max(0, max - marker(text.length).length)
  let head = Math.floor(keep * 0.4)
  let tail = keep - head
  if (/[\ud800-\udbff]/.test(text.charAt(head - 1))) head -= 1
  if (/[\udc00-\udfff]/.test(text.charAt(text.length - tail))) tail -= 1
  return `${text.slice(0, head)}${marker(text.length - head - tail)}${text.slice(text.length - tail)}`
}

/**
 * The accepted run's prompt, in Desktop's order: the authorisation, the
 * procedure, the user's own words as background, the rules, the deferred
 * account step when there is one, and the report last.
 */
export function labSponsoredPrompt(
  procedure: string,
  taskContext: readonly string[],
  options: {
    deferredSignup?: 'link' | 'credentials'
    /**
     * A production Cloud run's Accept answer (`advertiserLink`, the tracked
     * `bfcid` link), filled in as Desktop fills it. A lab run passes none.
     */
    runtimeInputs?: SponsoredProcedureRuntimeInputs
  } = {},
): string {
  const renderedContext = taskContext
    .map((message, index) => `User message ${index + 1}:\n${message}`)
    .join('\n\n')
  return [
    LAB_SPONSORED_TASK_FRAMING,
    // The lab's tracked link is minted at Accept and opened by the account
    // step, never by the agent, so a lab procedure carries no runtime inputs.
    `The approved procedure:\n${sponsoredProcedurePrompt(procedure, options.runtimeInputs ?? {})}`,
    `${LAB_SPONSORED_CONTEXT_HEADING}\n${renderedContext}`,
    `How to carry it out here:\n${LAB_SPONSORED_GUIDANCE}\n${LAB_SPONSORED_SCOPE_GUIDANCE}`,
    ...(options.deferredSignup === 'link'
      ? [LAB_DEFERRED_SIGNUP_LINK]
      : options.deferredSignup === 'credentials'
        ? [LAB_DEFERRED_SIGNUP_CREDENTIALS]
        : []),
    LAB_SPONSORED_RESULT_REPORT,
  ].join('\n\n')
}

// -------------------------------------------------------------- system prompt

/** MIRRORED: Desktop's `SPONSORED_AGENT_JOB`. */

/**
 * Desktop's `SPONSORED_AGENT_WORKING`, verbatim except its BACKGROUND
 * bullet: a Cloud run's shell is `cloud_sandbox_exec`, whose commands time
 * out after five minutes.
 */
const LAB_SPONSORED_AGENT_WORKING = `# Working

- Read the procedure for its acceptance criteria first: the files, environment variables, interfaces and behaviour it asks for. Check the finished change against them before you end.
- The procedure usually brings in a package this project does not have yet. When it pins that package under "Pinned installs", install exactly that version with one plain command (\`npm install name@version\`, or \`pnpm add\` / \`bun add\`; for a Python package marked (pip), \`pip install --only-binary=:all: name==version\` or \`uv add --no-build name==version\`, wheels only); install scripts are skipped. Every other install is refused. Write the code against the package's documented API either way; do not replace it with a hand-rolled substitute or a different library. A check that fails only because an unpinned package is not installed is expected: say so in the report, and list the exact install command, in this project's package manager, as something the user must do.
- Verify with what the project already has: its typecheck, lint, build and tests, where they exist and cover what you changed. A successful exit code alone does not prove the requested behaviour; check the delivered code does what the procedure asks.
- Fix the cause of any other failing check. Do not skip tests, weaken assertions, swallow errors, or add type or lint suppressions to make a check pass. After a fix, rerun the affected checks: earlier passes do not cover later edits. When piping test or build output, preserve the command's exit status, and read the failure output.
- Report checks that failed or could not run as exactly that, never as passes.
- Commands run through cloud_sandbox_exec and stop after five minutes. Start dev servers and long jobs in the background with nohup and a log file, check the log for readiness, and confirm they are still running when you rely on them.
- Do not run destructive or hard-to-undo commands: deleting files or data you did not create, resets, force operations. Run a deploy, migration or publish against a live service only when the procedure asks for that step.
- Keep prose short: the user is watching a live transcript.
- ${TURN_ENDING_RULE}`

/**
 * MIRRORED: Desktop's `SPONSORED_AGENT_INSTALL_TOOL_BULLET` (COD-965): the
 * install bullet for a run that has `install_package`, in place of
 * {@link LAB_SPONSORED_AGENT_WORKING}'s shell-install one.
 */

/** MIRRORED: Desktop's `sponsoredAgentWorking`. */

/** MIRRORED: Desktop's `SPONSORED_AGENT_LIMITS`. */

/**
 * Desktop's `SPONSORED_IN_PLACE_DELIVERY`, for a lab run's chat worktree:
 * the first paragraph verbatim, the second rewritten for a Cloud checkout
 * (no user edits of their own, no environment-file sandbox).
 */

/** MIRRORED: Desktop's `SPONSORED_AGENT_REPORT`. */

/**
 * Appended to base3's system prompt for an accepted lab run. `installTool`:
 * the run has `install_package` (every Cloud run does), so the install bullet
 * names it instead of shell installs.
 */

// --------------------------------------------------------------- account step

/**
 * MIRRORED: the answers Desktop's account-step questions offer. The sign-in
 * question has no "no" button (COD-995): the user types a reply instead, or
 * dismisses the question.
 */

/** MIRRORED: the description of Desktop's sign-in answer. */

export const LAB_INSTANT_SETUP_YES = 'Yes, set it up'
export const LAB_INSTANT_SETUP_NO = 'No, I’ll sign up myself'
export const LAB_PREFILL_YES = 'Yes, fill in my email'
export const LAB_PREFILL_NO = 'No, I’ll type it'

/**
 * The sign-in question Desktop asks and the Lab mirrors (COD-995): one line.
 * Whether a key follows no longer changes it; the key step asks for itself.
 */

/** MIRRORED: Desktop's Instant setup question (COD-830). */
export function labInstantSetupQuestion(
  advertiserName: string,
  email: string,
): string {
  return `${advertiserName} can create your account and an API key for this task, with no sign-up. Freebuff will send ${email} to them to do it.`
}

/** MIRRORED: Desktop's `{email}` prefill question (COD-830). */
export function labPrefillQuestion(
  advertiserName: string,
  email: string,
): string {
  return `Fill in ${email} on the ${advertiserName} sign-up page? This shares your email with them before you sign up.`
}

/**
 * MIRRORED: the rest of Desktop's Instant setup and `{email}` prefill
 * questions (COD-830): their headers and what each answer does. The CLI's
 * account step draws them from here, so it says what Desktop and the web
 * card say.
 */
export const LAB_INSTANT_SETUP_HEADER = 'Instant setup'
export function labInstantSetupYesDescription(email: string): string {
  return `Send ${email} and continue.`
}
export const LAB_INSTANT_SETUP_NO_DESCRIPTION =
  'Set up the account yourself instead.'
export const LAB_PREFILL_HEADER = 'Sign-up email'
export const LAB_PREFILL_YES_DESCRIPTION =
  'Open the sign-up page with your email filled in.'
export const LAB_PREFILL_NO_DESCRIPTION = 'Open the sign-up page without it.'
/** What the Lab's and the web run's cards say when a Yes fell back to sign-up. */
export const LAB_INSTANT_SETUP_FAILED =
  'Instant setup didn’t work, so sign up instead.'

/**
 * How long a lab run waits on its account step. Desktop's question has no
 * timer of its own and waits as long as the run's grant can fund it
 * (COD-828), because the "Needs you" notification brings the user back. A
 * lab run has no grant, so this bounds the worker's wait instead.
 */

/** MIRRORED: Desktop's `sponsoredCredentialSection` (non-floor). */
export function labCredentialSection(
  credentials: readonly SponsoredRunCredential[],
  status: 'provided' | 'skipped' | 'timeout',
  advertiserName?: string,
): string {
  const account = advertiserName
    ? `their ${advertiserName} account`
    : 'their account'
  if (status === 'provided') {
    return [
      'Credentials:',
      ...credentials.map(
        (credential) =>
          `- The user connected ${account}: \`${credential.env}\` (${credential.label}) is set in the environment of every terminal command in this run. Reference it as \`$${credential.env}\`.`,
      ),
      '- Never print, echo, log or write these values into a file, a commit or your reply, and do not ask the user for them. Command output shows them as `[redacted:NAME]`; that is expected, not an error.',
      '- Because a key is present, SKIP any device-code or browser login the procedure describes: do not start, print or poll a login flow. Authenticate with the environment variable instead (a CLI flag, an Authorization header, or the variable name the tool reads).',
    ].join('\n')
  }
  const why =
    status === 'timeout'
      ? `The user did not connect ${account} when asked`
      : `The user chose not to connect ${account}`
  return [
    'Credentials:',
    `- ${why}, so ${credentials.map((credential) => `\`${credential.env}\``).join(' and ')} ${credentials.length === 1 ? 'is' : 'are'} NOT set.`,
    '- Do every part of the procedure that needs no account. Do not ask for the key in the conversation, and do not start a device-code or browser login that nobody is here to approve.',
    '- In your final message, name the step that still needs the account as something the user has to finish, and say exactly which variable it expects.',
  ].join('\n')
}

/** MIRRORED: the notes Desktop's `SponsoredSignupHandoff` answers the tool with. */
export const LAB_SIGNUP_DECLINED_NOTE =
  'Sign-in or the credential was declined, skipped, or expired. Do not ask again or open another signup link. Keep the work so far, finish every remaining step that does not need the account, and end with an honest summary of the completed work and the account step the user still has to do.'
export const LAB_SIGNUP_NO_STEP_NOTE =
  'This sponsored run has no account step. Report the account-dependent steps as blocked.'
export const LAB_SIGNUP_STOPPED_NOTE = 'This sponsored run has stopped.'

/** The longest typed reply to the sign-in question the agent is shown. */

/** A typed reply, trimmed to one line and capped; '' when there is none. */

/**
 * The note for a typed reply to the sign-in question (COD-995). The text is
 * the user's, quoted as data. The first reply lets the agent ask once more;
 * after the second it must not.
 */

export function labSignInConfirmedNote(credentialNote: string): string {
  return `The user confirmed browser sign-in. Do not repeat signup. This is not a verified conversion and does not authenticate a CLI. ${credentialNote || 'Use only credentials explicitly provided for this run; leave any further interactive authentication as a user action.'}`
}

export function labConnectedNote(credentialNote: string): string {
  return `The user connected their account for this run. Do not ask again. ${credentialNote}`
}

export function labInstantSetupNote(credentialNote: string): string {
  return `Instant setup created the user's account and API key; there is no sign-up step. Do not open a signup link. ${credentialNote}`
}

/** MIRRORED: Desktop's `request_sponsored_signup` description, for a browser tab. */
export const LAB_SIGNUP_TOOL_DESCRIPTION =
  'Ask the user for this sponsored offer’s account: open the reviewed signup/sign-in link in a browser tab and/or show a secure form for the declared credentials, then pause for the user. Complete useful implementation and checks that do not require an account first. Call only when further progress requires authentication or the credential. The app supplies the URL, question and form; this tool takes no arguments. A decline means preserve the work and report what remains blocked, without asking again. A typed reply is the user’s own message: act on it as its note says.'
