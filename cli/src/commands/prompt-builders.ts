import { formatSkillContent } from '@codebuff/common/util/skills'
import type { SkillDefinition } from '@codebuff/common/types/skill'

/**
 * Build the prompt for a user-invoked skill. Shared by the /skill:<name>
 * command (when it carries trailing text) and the skill input mode's second
 * submit, so both entry paths produce byte-identical prompts.
 *
 * Includes the source directory and whole SKILL.md (frontmatter included),
 * using the same resource-path guidance as the agent-runtime's skill tool.
 */
export function buildSkillPrompt(
  skill: Pick<SkillDefinition, 'name' | 'content' | 'filePath'>,
  input: string,
): string {
  const skillContext = `<skill name="${skill.name}">\n${formatSkillContent(skill)}\n</skill>`
  const trimmedInput = input.trim()
  return (
    `I invoke the following skill:\n\n${skillContext}\n\n` +
    (trimmedInput ? `User request: ${trimmedInput}` : '')
  )
}
