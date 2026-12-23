import { getStubProjectFileContext } from '@codebuff/common/util/file'
import { describe, expect, test } from 'bun:test'

import { getSystemInfoPrompt } from '../system-prompt/prompts'

const promptFor = (systemInfo: { platform: string; shell: string }) =>
  getSystemInfoPrompt({
    ...getStubProjectFileContext(),
    systemInfo: {
      ...getStubProjectFileContext().systemInfo,
      ...systemInfo,
    },
  })

describe('the system info shell note', () => {
  test('Linux gets no platform-specific shell note', () => {
    const prompt = promptFor({ platform: 'linux', shell: 'bash' })
    expect(prompt).toContain('Operating System: linux')
    expect(prompt).toContain('Shell: bash')
  })
})
