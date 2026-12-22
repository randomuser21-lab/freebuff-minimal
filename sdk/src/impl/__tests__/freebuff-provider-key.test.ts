import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { z } from 'zod'

import { promptAiSdk, promptAiSdkStream, promptAiSdkStructured } from '../llm'

const content = '{"answer":"ok"}'
const logger = { debug() {}, info() {}, warn() {}, error() {} }
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('Freebuff completions requests', () => {
  for (const kind of ['stream', 'text', 'structured'] as const) {
    test.each(['free', 'normal'])(
      `${kind}: request shape for %s mode`,
      async (costMode) => {
        const requests: Array<{ url: string; headers: Headers; body: string }> =
          []
        const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
          (async (input, init) => {
            const body = String(init?.body)
            requests.push({
              url: String(input),
              headers: new Headers(init?.headers),
              body,
            })
            if (JSON.parse(body).stream) {
              return new Response(
                `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
                { headers: { 'content-type': 'text/event-stream' } },
              )
            }
            return Response.json({
              id: 'completion',
              model: 'openai/gpt-6.1-sol',
              choices: [
                {
                  message: { role: 'assistant', content },
                  finish_reason: 'stop',
                },
              ],
              usage: {
                prompt_tokens: 1,
                completion_tokens: 1,
                total_tokens: 2,
              },
            })
          }) as typeof fetch,
        )
        try {
          const params = {
            apiKey: 'freebuff-login-token',
            model: 'openai/gpt-6.1-sol',
            costMode,
            runId: 'run',
            clientSessionId: 'session',
            fingerprintId: 'fingerprint',
            userInputId: 'input',
            userId: 'user',
            messages: [
              {
                role: 'user' as const,
                content: [{ type: 'text' as const, text: 'hello' }],
              },
            ],
            includeCacheControl: false,
            sendAction() {},
            trackEvent() {},
            logger,
            signal: new AbortController().signal,
          }
          if (kind === 'stream') {
            for await (const _chunk of promptAiSdkStream(params)) {
              // Drain the real SDK stream so its request reaches the fetch boundary.
            }
          } else if (kind === 'structured') {
            await promptAiSdkStructured({
              ...params,
              schema: z.object({ answer: z.string() }),
            })
          } else {
            await promptAiSdk(params)
          }
          expect(requests).toHaveLength(1)
          const request = requests[0]!
          expect(new URL(request.url).pathname).toBe('/api/v1/chat/completions')
          expect(request.headers.get('authorization')).toBe(
            'Bearer freebuff-login-token',
          )
          expect(JSON.parse(request.body).codebuff_metadata.cost_mode).toBe(
            costMode,
          )
        } finally {
          fetchSpy.mockRestore()
        }
      },
    )
  }
})
