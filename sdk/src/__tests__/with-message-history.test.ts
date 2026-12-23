import { describe, expect, it } from 'bun:test'

import { withAdditionalMessage, withMessageHistory } from '../run-state'

import { getInitialSessionState } from '@codebuff/common/types/session-state'
import { getStubProjectFileContext } from '@codebuff/common/util/file'

import type { RunState } from '../run-state'

function makeRunState(): RunState {
  const fileContext = getStubProjectFileContext()
  // A marker nested in the (large, read-only) file context, so we can assert
  // the helpers share it by reference instead of deep-cloning it.
  ;(fileContext as any).customToolDefinitions = {
    marker: { inputSchema: { type: 'object' } },
  }
  const sessionState = getInitialSessionState(fileContext)
  sessionState.mainAgentState.messageHistory = [
    { role: 'user', content: [{ type: 'text', text: 'hello' }] } as any,
  ]
  return {
    sessionState,
    output: { type: 'error', message: 'ok' },
    traceSessionId: 'trace',
  }
}

describe('history-edit helpers share fileContext (no deep clone)', () => {
  it('withMessageHistory shares fileContext by reference', () => {
    const runState = makeRunState()
    const next = withMessageHistory({
      runState,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'new' }] } as any,
      ],
    })

    expect(next.sessionState!.fileContext).toBe(
      runState.sessionState!.fileContext,
    )
    expect(next.sessionState!.mainAgentState).not.toBe(
      runState.sessionState!.mainAgentState,
    )
    expect(next.sessionState!.mainAgentState.messageHistory).toHaveLength(1)
    // The source history is not replaced.
    expect(
      (runState.sessionState!.mainAgentState.messageHistory[0] as any)
        .content[0].text,
    ).toBe('hello')
  })

  it('withAdditionalMessage shares fileContext and does not mutate the source', () => {
    const runState = makeRunState()
    const next = withAdditionalMessage({
      runState,
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'x' }],
      } as any,
    })

    expect(next.sessionState!.fileContext).toBe(
      runState.sessionState!.fileContext,
    )
    expect(next.sessionState!.mainAgentState).not.toBe(
      runState.sessionState!.mainAgentState,
    )
    expect(next.sessionState!.mainAgentState.messageHistory).toHaveLength(2)
    expect(runState.sessionState!.mainAgentState.messageHistory).toHaveLength(1)
  })
})
