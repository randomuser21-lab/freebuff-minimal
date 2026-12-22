/**
 * Builds the language model every request runs on: the Codebuff backend,
 * which forwards to OpenRouter.
 */

import path from 'path'

import {
  FREEBUFF_TURN_SPEND_LIMIT_ERROR_CODE,
  FREEBUFF_TURN_SPEND_LIMIT_MESSAGE,
} from '@codebuff/common/constants/freebuff-errors'
import { FREEBUFF_ACTING_USER_HEADER } from '@codebuff/common/constants/freebuff-models'
import {
  FREEBUFF_SSE_GZIP_RECOVERY_HEADER,
  FREEBUFF_SSE_GZIP_RECOVERY_VALUE,
} from '@codebuff/common/constants/sse-compression'
import { FREEBUFF_GATE_CODES } from '@codebuff/common/types/freebuff-session'
import { isTransientNetworkError } from '@codebuff/common/util/error'
import { gzipOnePass } from '@codebuff/common/util/zlib-one-pass'
import {
  OpenAICompatibleChatLanguageModel,
  VERSION,
} from '@codebuff/llm-providers/openai-compatible'
import { APICallError } from 'ai'

import { getWebsiteUrl } from '../constants'

import type { LanguageModel } from 'ai'

/**
 * Parameters for requesting a model.
 */
export interface ModelRequestParams {
  /** Codebuff API key for backend authentication */
  apiKey: string
  /** Model ID (OpenRouter format, e.g., "anthropic/claude-sonnet-4") */
  model: string
  /** Freebuff requests use platform credentials, never an inherited provider key. */
  costMode?: string
  /** End user represented by a trusted service-account request. */
  userId?: string
  /** Host-supplied headers per backend request; see CodebuffRequestHeadersProvider. */
  requestHeaders?: CodebuffRequestHeadersProvider
  /** Gzip backend request bodies; see `CodebuffClientOptions.compressRequestBodies`. */
  compressRequestBodies?: boolean
}

/**
 * Extra headers for one request to the Codebuff backend's completions
 * endpoint, computed as the request is about to go out. `body` is the exact
 * string the AI SDK serialized (what goes on the wire), so a host can sign it;
 * the provider is asked again for every retry. Never consulted for a BYOK run,
 * whose requests go to the user's own provider.
 *
 * Returning nothing (or throwing) adds no headers. Freebuff's catalog clients
 * use it for their catalog headers (docs/freebuff-model-catalog.md).
 */
export type CodebuffRequestHeadersProvider = (request: {
  method: string
  url: string
  body: string | Uint8Array | undefined
}) =>
  | Record<string, string>
  | undefined
  | Promise<Record<string, string> | undefined>

// Usage accounting type for OpenRouter/Codebuff backend responses
type OpenRouterUsageAccounting = {
  cost: number | null
  costDetails: {
    upstreamInferenceCost: number | null
  }
}

/**
 * Notification hook for free-mode capacity deferrals. When the backend sheds
 * a free-mode completion under saturation (HTTP 429 with
 * `error: 'free_mode_capacity_deferred'` — see the server's
 * free-mode-priority.ts), the AI SDK's retry loop absorbs the wait silently.
 * Hosts (the CLI) can register here to surface a "high demand" indicator
 * instead of an unexplained pause.
 */
export type FreeModeCapacityDeferral = { retryAfterSeconds: number }

let freeModeCapacityDeferralListener:
  | ((deferral: FreeModeCapacityDeferral) => void)
  | null = null

export function setFreeModeCapacityDeferralListener(
  listener: ((deferral: FreeModeCapacityDeferral) => void) | null,
): void {
  freeModeCapacityDeferralListener = listener
}

function notifyCapacityDeferralFromResponse(response: Response): void {
  if (response.status !== 429 || !freeModeCapacityDeferralListener) return
  // Clone so the AI SDK still reads the original body for its own error
  // handling/retry. Both the parse and the listener are best-effort: a
  // malformed body or throwing listener must never break the request path.
  void response
    .clone()
    .json()
    .then((body: unknown) => {
      const error =
        body && typeof body === 'object' ? (body as any).error : undefined
      if (error !== 'free_mode_capacity_deferred') return
      const retryAfterHeader = Number(response.headers.get('retry-after'))
      freeModeCapacityDeferralListener?.({
        retryAfterSeconds:
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? retryAfterHeader
            : 10,
      })
    })
    .catch(() => {})
}

function requestUrlOf(input: Parameters<typeof globalThis.fetch>[0]): string {
  return typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url
}

/**
 * Refusals the server makes on purpose and repeats IDENTICALLY on a retry,
 * each identified by its status AND its `error` code — never the status alone,
 * since 409 and 429 are also ordinary, retryable answers.
 *
 * Left to the AI SDK, which treats every 409 and 429 as retryable, each of
 * these was asked four times with backoff (~14s) and then failed as "Failed
 * after 4 attempts. Last error: …". Throwing a NON-retryable APICallError
 * stops the retry loop on the first refusal, and carrying the body lets the
 * runtime's error parser hand the server's own copy and code to the client
 * unchanged.
 *
 * - `turn_spend_limit` (429): the per-turn spend breaker is final for THIS
 *   turn — its spend only grows, so the same run id is refused every time.
 *   Clients read the retried failure as an ordinary rate limit and answered
 *   it with "wait a moment or switch models", neither of which helps.
 * - `session_superseded` (409): the start was refunded (the Desktop purchase
 *   claim, or a refund that closed admission) or the session was taken over
 *   by another instance. The row is gone, so every retry gets the same 409;
 *   the user waited ~14s for the card that tells them to start a new session
 *   (5,392 runs / 2,230 users in the 72h to 2026-10-05).
 * - `model_at_capacity` (503): a queued free model had no slot within the
 *   request's wait budget (web/.../model-queue.ts). Each retry re-enters the
 *   queue and waits that budget again before the same refusal, so it is
 *   surfaced at once — as its in-band form after the grace flush already is.
 * - `free_mode_rate_limited` (429), only when its Retry-After is a minute or
 *   more: a request window (5 hours, a day, the prompt windows) that no retry
 *   outlasts, since the AI SDK waits out a Retry-After only under 60 s and
 *   otherwise retries after 2-8 s. On a Desktop or Cloud model start the first
 *   refusal also refunds the purchase, so the retry met `session_superseded`
 *   instead and the user read "This model purchase was refunded … Start a new
 *   session", which only bought another session into the same cap (Discord
 *   #787: 29 Cloud runs in 2 hours on the daily window). A shorter wait is
 *   still retried: the AI SDK sits it out first.
 * - `session_limit_reached` (409): the account is over its tab ceiling. The
 *   same shape as the daily window: on a model start the refusal refunds the
 *   purchase and ends its row, so every retry met `session_superseded` and the
 *   user read "This model purchase was refunded … Start a new session" instead
 *   of "close another tab", and each new chat bought and refunded another hour
 *   (11-14..17: ~85% of those Cloud failures).
 */
const FINAL_REFUSALS: readonly {
  status: number
  error: string
  /** Used only when the body carries no `message` of its own. */
  fallbackMessage: string
  /** Final only when this holds; always final without it. */
  when?: (response: Response) => boolean
}[] = [
  {
    status: 429,
    error: FREEBUFF_TURN_SPEND_LIMIT_ERROR_CODE,
    fallbackMessage: FREEBUFF_TURN_SPEND_LIMIT_MESSAGE,
  },
  {
    status: FREEBUFF_GATE_CODES.session_superseded.status,
    error: 'session_superseded',
    fallbackMessage:
      'This Freebuff session has ended. Start a new session to try again.',
  },
  {
    status: 503,
    error: 'model_at_capacity',
    fallbackMessage:
      'This model is at capacity right now. Please try again in a few minutes or pick another model.',
  },
  {
    status: 429,
    error: 'free_mode_rate_limited',
    fallbackMessage:
      'You have reached a free-model request limit. Try again later.',
    when: (response) =>
      retryAfterMsOf(response) >= AI_SDK_MAX_HONOURED_RETRY_AFTER_MS,
  },
  {
    status: FREEBUFF_GATE_CODES.session_limit_reached.status,
    error: 'session_limit_reached',
    fallbackMessage:
      'Too many Freebuff tabs are running at once. Close another tab and try again.',
  },
]

/** The AI SDK waits out a Retry-After shorter than this before retrying; a
 *  longer one it ignores and retries on its own 2-8 s backoff. */
const AI_SDK_MAX_HONOURED_RETRY_AFTER_MS = 60_000

/** The server's Retry-After (whole seconds), or 0 when it sent none. */
function retryAfterMsOf(response: Response): number {
  const seconds = Number(response.headers.get('retry-after') ?? Number.NaN)
  return Number.isFinite(seconds) ? seconds * 1000 : 0
}

async function throwIfFinalRefusal(
  response: Response,
  url: string,
): Promise<void> {
  // Only a status some refusal uses is worth reading the body for.
  if (!FINAL_REFUSALS.some((r) => r.status === response.status)) return
  const text = await response
    .clone()
    .text()
    .catch(() => '')
  let body: { error?: unknown; message?: unknown } | null = null
  try {
    body = JSON.parse(text)
  } catch {
    return
  }
  const refusal = FINAL_REFUSALS.find(
    (r) =>
      r.status === response.status &&
      r.error === body?.error &&
      (r.when?.(response) ?? true),
  )
  if (!refusal) return
  throw new APICallError({
    message:
      typeof body?.message === 'string' && body.message
        ? body.message
        : refusal.fallbackMessage,
    url,
    requestBodyValues: {},
    statusCode: response.status,
    responseBody: text,
    isRetryable: false,
  })
}

/**
 * Wrap global fetch so transient connection failures (socket closed/reset,
 * connection refused) are rethrown as retryable APICallErrors, and the
 * server's final refusals as non-retryable ones (see FINAL_REFUSALS).
 *
 * Bun's fetch throws these as plain Errors ("The socket connection was closed
 * unexpectedly...", code ECONNRESET/ConnectionClosed), which the AI SDK does
 * not recognize as retryable — it only auto-retries APICallError with
 * isRetryable=true. Marking them retryable lets streamText's built-in
 * exponential backoff (default 2 retries) absorb brief server/network blips
 * instead of failing the whole agent run.
 */
function fetchWithRetryableNetworkErrors(
  ...args: Parameters<typeof globalThis.fetch>
): ReturnType<typeof globalThis.fetch> {
  const url = requestUrlOf(args[0])
  return globalThis.fetch(...args).then(
    async (response) => {
      notifyCapacityDeferralFromResponse(response)
      await throwIfFinalRefusal(response, url)
      return response
    },
    (error: unknown) => {
      if (isTransientNetworkError(error)) {
        throw new APICallError({
          message: error instanceof Error ? error.message : String(error),
          cause: error,
          url,
          requestBodyValues: {},
          isRetryable: true,
        })
      }
      throw error
    },
  )
}

function plainHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {}
  if (headers instanceof Headers) {
    const out: Record<string, string> = {}
    headers.forEach((value, key) => {
      out[key] = value
    })
    return out
  }
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  return { ...(headers as Record<string, string>) }
}

/** `send`, with the host's extra headers merged in per request. */
export function withCodebuffRequestHeaders(
  provider: CodebuffRequestHeadersProvider,
  send: (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch>,
): (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch> {
  return async (input, init) => {
    const raw = init?.body
    // Only a body whose exact bytes can be handed over; anything else (a
    // stream) goes out without extra headers rather than with wrong ones.
    if (raw != null && typeof raw !== 'string' && !(raw instanceof Uint8Array))
      return send(input, init)
    let extra: Record<string, string> | undefined
    try {
      extra = await provider({
        method: (init?.method ?? 'GET').toUpperCase(),
        url: requestUrlOf(input),
        body: raw ?? undefined,
      })
    } catch {
      extra = undefined
    }
    if (!extra || Object.keys(extra).length === 0) return send(input, init)
    return send(input, {
      ...init,
      headers: { ...plainHeaders(init?.headers), ...extra },
    })
  }
}

/** Smaller bodies go plain: gzip's frame and the CPU would buy nothing. */
const MIN_GZIP_REQUEST_BODY_BYTES = 1024
/** zlib's default: ~3.8x on a text-only history at ~7-9 ms CPU per MB (Bun). */
const GZIP_REQUEST_LEVEL = 6
/** After a backend refuses a gzip body, bodies go plain for this long. */
const GZIP_REFUSED_COOLDOWN_MS = 10 * 60_000

let gzipRefusedUntil = 0

/** Test-only: forget a refusal. */
export function resetGzipRequestBodyRefusalForTests(): void {
  gzipRefusedUntil = 0
}

async function gzipAsync(input: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const result = await gzipOnePass(input, { level: GZIP_REQUEST_LEVEL })
  return new Uint8Array(result.buffer, result.byteOffset, result.byteLength)
}

/**
 * A backend without gzip support (before web's request-body-encoding.ts)
 * parses the compressed bytes as JSON and answers exactly this. Nothing else
 * has run by then: parsing is the handler's first step.
 */
async function isGzipUnsupportedRefusal(response: Response): Promise<boolean> {
  if (response.status !== 400) return false
  const text = await response.clone().text().catch(() => '')
  try {
    return JSON.parse(text)?.message === 'Invalid JSON in request body'
  } catch {
    return false
  }
}

/**
 * `send`, with each request body gzipped and marked `Content-Encoding: gzip`.
 * Only for the Codebuff backend, which decodes it before anything reads the
 * body (web/src/server/request-body-encoding.ts); never for a third party.
 *
 * Compressed off the event loop (zlib's thread pool), once per attempt: the
 * AI SDK hands every retry the same string. A body that is not a string or
 * bytes, is under {@link MIN_GZIP_REQUEST_BODY_BYTES}, or already names a
 * coding goes out unchanged. A host's signing headers
 * (`withCodebuffRequestHeaders`) wrap this, so they see the plain body, as
 * the backend does after decoding.
 *
 * A backend that cannot decode it (a rollback past gzip support, or a
 * deploy order gone wrong) gets that request again plain, and every body for
 * {@link GZIP_REFUSED_COOLDOWN_MS} after, instead of failing the turn.
 */
export function withGzipRequestBody(
  send: (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch>,
  now: () => number = Date.now,
): (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch> {
  return async (input, init) => {
    const raw = init?.body
    if (typeof raw !== 'string' && !(raw instanceof Uint8Array)) return send(input, init)
    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw
    if (bytes.byteLength < MIN_GZIP_REQUEST_BODY_BYTES || now() < gzipRefusedUntil)
      return send(input, init)
    const headers = plainHeaders(init?.headers)
    if (Object.keys(headers).some((name) => name.toLowerCase() === 'content-encoding'))
      return send(input, init)
    // No Content-Length: fetch sets it from the compressed body.
    const response = await send(input, {
      ...init,
      body: await gzipAsync(bytes),
      headers: { ...headers, 'content-encoding': 'gzip' },
    })
    if (!(await isGzipUnsupportedRefusal(response))) return response
    gzipRefusedUntil = now() + GZIP_REFUSED_COOLDOWN_MS
    await response.body?.cancel().catch(() => {})
    return send(input, init)
  }
}

/**
 * Get the model for a request: one that routes through the Codebuff backend,
 * which forwards to OpenRouter.
 */
export function getModelForRequest({
  apiKey,
  model,
  costMode,
  userId,
  requestHeaders,
  compressRequestBodies,
}: ModelRequestParams): LanguageModel {
  const openrouterUsage: OpenRouterUsageAccounting = {
    cost: null,
    costDetails: {
      upstreamInferenceCost: null,
    },
  }

  const send = compressRequestBodies
    ? withGzipRequestBody(fetchWithRetryableNetworkErrors)
    : fetchWithRetryableNetworkErrors

  return new OpenAICompatibleChatLanguageModel(model, {
    provider: 'codebuff',
    url: ({ path: endpoint }) =>
      new URL(path.join('/api/v1', endpoint), getWebsiteUrl()).toString(),
    headers: () => ({
      Authorization: `Bearer ${apiKey}`,
      'user-agent': `ai-sdk/openai-compatible/${VERSION}/codebuff`,
      // This build continues a turn whose gzip stream is cut mid-body, so the
      // backend may gzip it (common/src/constants/sse-compression.ts).
      [FREEBUFF_SSE_GZIP_RECOVERY_HEADER]: FREEBUFF_SSE_GZIP_RECOVERY_VALUE,
      ...(userId ? { [FREEBUFF_ACTING_USER_HEADER]: userId } : {}),
    }),
    metadataExtractor: {
      extractMetadata: async ({ parsedBody }: { parsedBody: any }) => {
        if (typeof parsedBody?.usage?.cost === 'number') {
          openrouterUsage.cost = parsedBody.usage.cost
        }
        if (
          typeof parsedBody?.usage?.cost_details?.upstream_inference_cost ===
          'number'
        ) {
          openrouterUsage.costDetails.upstreamInferenceCost =
            parsedBody.usage.cost_details.upstream_inference_cost
        }
        return { codebuff: { usage: openrouterUsage } }
      },
      createStreamExtractor: () => ({
        processChunk: (parsedChunk: any) => {
          if (typeof parsedChunk?.usage?.cost === 'number') {
            openrouterUsage.cost = parsedChunk.usage.cost
          }
          if (
            typeof parsedChunk?.usage?.cost_details?.upstream_inference_cost ===
            'number'
          ) {
            openrouterUsage.costDetails.upstreamInferenceCost =
              parsedChunk.usage.cost_details.upstream_inference_cost
          }
        },
        buildMetadata: () => {
          return { codebuff: { usage: openrouterUsage } }
        },
      }),
    },
    // Cast: Bun's fetch type also declares a `preconnect` helper, but the AI
    // SDK only ever invokes fetch as a plain function.
    fetch: (requestHeaders
      ? withCodebuffRequestHeaders(requestHeaders, send)
      : send) as typeof globalThis.fetch,
    includeUsage: undefined,
    supportsStructuredOutputs: true,
  })
}
