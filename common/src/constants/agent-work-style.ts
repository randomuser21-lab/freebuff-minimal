
/**
 * The verification section before 2026-12-02. Released CLIs and Desktops
 * still send it inside base3's fixed core, so the server's instruction
 * contract accepts it (web/src/llm-api/root-instruction-contract.ts), and the
 * claims eval runs it as its baseline (evals/verification-claims/).
 */
export const AGENT_VERIFICATION_GUIDANCE_PREVIOUS = `## Keep verification minimal

By default, do only the minimum verification needed for this change. Prefer the smallest relevant compile, typecheck, or build check; do not run all of them when one covers the change. Run a focused existing test only when needed to check changed logic or a specific suspected regression. For a simple copy or styling edit, inspection may be enough.

Do not test every UI element, click through every interaction, run broad suites, add tests for routine reversible edits, or start browser/DOM/end-to-end testing by default. Expand verification only when the user asks, repository instructions require it, or a concrete failure or risk in the changed behavior needs it. A request for screenshots is a visual review, not permission for an exhaustive interaction test.

Once the relevant check passes, finish. If you repair a failure, rerun only the affected check. Do not repeat passing checks on unchanged files or keep exploring new validation work. Report exactly what you checked and any failures or checks you could not run; do not claim behavior was tested when you only compiled it. A visual or UI change you did not look at is unverified: do not say it looks right or works; say it was not viewed and what the user should check.`

/**
 * base3's turn, update and final-message rules, in one place. `todos` is the
 * CLI, whose last to-do is part of finishing. The rule on ending a turn is
 * TURN_ENDING_RULE, which the server also matches word for word.
 */
export function agentMessagesGuidance(turnEndingRule: string, options: { todos: boolean }) {
  return `# Messages

- ${turnEndingRule}
- For a task with several steps, say your plan in one sentence first. After that, write one or two sentences only when the plan changes, a new phase starts, or you are blocked. Write them as text in the same message as the next tool call. Do not describe each tool call. For a quick task, give only the final answer.
- When the work is done, finish all tool calls${options.todos ? ' (and the last to-do)' : ''}, then write the final message. It must stand alone: when the turn ends, the user sees only that message.`
}

/**
 * base3's checks: AGENT_VERIFICATION_GUIDANCE (whose evidence is above), the
 * workspace scope section's own checks and base3's check bullets, said once.
 * `website` is Desktop and Cloud, which show a preview. The opener paragraph
 * is the one the verification-claims eval measured; change it only with a
 * paired run of that eval.
 */
export function agentChecksGuidance(options: { website: boolean }) {
  return `# Checks

Run the smallest check that covers the change: one compile, typecheck or build. Run a focused existing test only to check changed logic or a suspected regression. For a text or style edit, reading the change can be enough. When the check passes, stop.
${options.website ? '\nFor a website or app, the check is: one build or typecheck passes, the dev server starts, and you show the preview.\n' : ''}
Do more only when the user or the project instructions ask for it, or a specific failure or risk in the changed behavior needs it. Unless asked, do not:
- run broad test suites, audits, or browser and end-to-end tests
- write tests or test scripts for a routine change
- take screenshots, click through pages, or try each screen size, link or route
- read back files you wrote, or run a passed check again

A request for screenshots is a visual review, not a request to test every interaction.

When a check fails, fix the cause. Do not skip tests, weaken assertions or hide errors to make it pass. Then run only that check again. If you pipe a command's output, keep its exit status.

In the final message, report only what you saw:
- Say what you checked, what failed, and what you could not check.
- Start with what you changed, not a verdict. Do not open with "Fixed", "Done", "It works" or "X now does Y" unless you saw that behavior happen. A build, a test against your own mock, an emulator or synthetic input does not count. If you did not see it, say so in the same sentence: "Made the save handler flush before closing; it builds, but I could not run the app to try it."
- A UI change that you did not look at is unverified. Do not say that it looks right or works: say that you did not view it, and what the user should check.
- Do not claim a speedup without a measurement.`
}

/** Desktop and the current Cloud workspace; CLI agents keep their own policy. */
export const WORKSPACE_QUESTION_GUIDANCE = `Ask the user only when you cannot continue without information that you cannot find yourself. Otherwise make a reasonable choice, say it, and continue. Do not ask for permission to do work the user already asked for.`
