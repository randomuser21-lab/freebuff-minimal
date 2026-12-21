import { describe, expect, test } from 'bun:test'

import { getSlashCommandsWithSkills } from './slash-commands'

describe('getSlashCommandsWithSkills', () => {
  test('keeps user-only skills in the composer for additional context', () => {
    const commands = getSlashCommandsWithSkills({
      deploy: {
        name: 'deploy',
        description: 'Deploy the project',
        content: 'Deploy instructions',
        disableModelInvocation: true,
        filePath: '/skills/deploy/SKILL.md',
      },
    })

    expect(
      commands.find((command) => command.id === 'skill:deploy'),
    ).toMatchObject({
      label: 'skill:deploy',
      insertText: '/skill:deploy ',
    })
  })
})
