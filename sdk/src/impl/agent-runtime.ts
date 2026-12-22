import { trackEvent as trackCommonEvent } from '@codebuff/common/analytics'
import { env as clientEnvDefault } from '@codebuff/common/env'
import { getCiEnv } from '@codebuff/common/env-ci'
import { shouldTrackAnalyticsEvent } from '@codebuff/common/util/analytics-sampling'

import { getWebsiteUrl } from '../constants'
import type { CodebuffRequestHeadersProvider } from './model-provider'

import {
  addAgentStep,
  fetchAgentFromDatabase,
  finishAgentRun,
  getUserInfoFromApiKey,
  startAgentRun,
} from './database'
import { promptAiSdk, promptAiSdkStream, promptAiSdkStructured } from './llm'

import type {
  AgentRuntimeDeps,
  AgentRuntimeScopedDeps,
} from '@codebuff/common/types/contracts/agent-runtime'
import type { AgentTemplate } from '@codebuff/common/types/agent-template'
import type { DatabaseAgentCache } from '@codebuff/common/types/contracts/database'
import type { ClientEnv } from '@codebuff/common/types/contracts/env'
import type { Logger } from '@codebuff/common/types/contracts/logger'
import type { TraceWriter } from '@codebuff/common/types/contracts/trace'
import type { TrackEventFn } from '@codebuff/common/types/contracts/analytics'

const DATABASE_AGENT_CACHE_MAX_ENTRIES = 200

/** Insertion-order (FIFO) eviction so the cache can't grow without bound in
 *  long-lived processes (e.g. the freebuff chat server, which runs the agent
 *  runtime in-process). Templates are large — prompts plus handleSteps source. */
class BoundedAgentCache extends Map<string, AgentTemplate | null> {
  override set(key: string, value: AgentTemplate | null): this {
    if (!this.has(key)) {
      while (this.size >= DATABASE_AGENT_CACHE_MAX_ENTRIES) {
        const oldestKey = this.keys().next().value
        if (oldestKey === undefined) break
        this.delete(oldestKey)
      }
    }
    return super.set(key, value)
  }
}

const databaseAgentCache: DatabaseAgentCache = new BoundedAgentCache()

export function getAgentRuntimeImpl(
  params: {
    logger?: Logger
    traceWriter?: TraceWriter
    apiKey: string
    clientEnv?: ClientEnv
    /** Registry publishers whose executable agents may load; see ../agent-publisher-trust.ts. */
    trustedAgentPublishers?: readonly string[]
    /** Never fetch from the agent registry; see `CodebuffClientOptions.disableAgentRegistry`. */
    disableAgentRegistry?: boolean
    /** Extra headers per backend completions request; see `CodebuffClientOptions.requestHeaders`. */
    requestHeaders?: CodebuffRequestHeadersProvider
    /** Gzip backend completions request bodies; see `CodebuffClientOptions.compressRequestBodies`. */
    compressRequestBodies?: boolean
  } & Pick<
    AgentRuntimeScopedDeps,
    | 'handleStepsLogChunk'
    | 'requestToolCall'
    | 'requestMcpToolData'
    | 'requestFiles'
    | 'requestImageFile'
    | 'requestOptionalFile'
    | 'sendAction'
    | 'sendSubagentChunk'
  >,
): AgentRuntimeDeps & AgentRuntimeScopedDeps {
  const {
    logger,
    traceWriter,
    apiKey,
    trustedAgentPublishers,
    disableAgentRegistry,
    requestHeaders,
    compressRequestBodies,
    clientEnv: clientEnvInput,
    handleStepsLogChunk,
    requestToolCall,
    requestMcpToolData,
    requestFiles,
    requestImageFile,
    requestOptionalFile,
    sendAction,
    sendSubagentChunk,
  } = params

  const clientEnv: ClientEnv = {
    ...(clientEnvInput ?? clientEnvDefault),
    NEXT_PUBLIC_CODEBUFF_APP_URL: getWebsiteUrl(),
  }

  // How this host's requests to the Codebuff backend differ from the default.
  const backendRequest =
    requestHeaders || compressRequestBodies
      ? { requestHeaders, compressRequestBodies }
      : undefined

  const trackSdkRuntimeEvent: TrackEventFn = (eventParams) => {
    if (
      clientEnv.NEXT_PUBLIC_CB_ENVIRONMENT === 'prod' &&
      !shouldTrackAnalyticsEvent({
        event: eventParams.event,
        distinctId: eventParams.userId,
        properties: eventParams.properties,
      })
    ) {
      return
    }

    trackCommonEvent(eventParams)
  }

  return {
    // Environment
    clientEnv,
    ciEnv: getCiEnv(),

    // Database
    getUserInfoFromApiKey,
    // A registry template is fetched through the publisher-trust gate: its
    // handleSteps is code this process would eval.
    fetchAgentFromDatabase: disableAgentRegistry
      ? async () => null
      : (fetchParams) =>
          fetchAgentFromDatabase({ ...fetchParams, trustedAgentPublishers }),
    startAgentRun,
    finishAgentRun,
    addAgentStep,

    // LLM
    promptAiSdkStream: backendRequest
      ? ((params) => promptAiSdkStream({ ...params, ...backendRequest }))
      : promptAiSdkStream,
    promptAiSdk: backendRequest
      ? ((params) => promptAiSdk({ ...params, ...backendRequest }))
      : promptAiSdk,
    promptAiSdkStructured: backendRequest
      ? ((params) => promptAiSdkStructured({ ...params, ...backendRequest }) as any)
      : promptAiSdkStructured,

    // Mutable State
    databaseAgentCache,

    // Analytics
    trackEvent: trackSdkRuntimeEvent,

    // Other
    logger: logger ?? noopLogger,
    traceWriter,
    fetch: globalThis.fetch,

    // Client (WebSocket)
    handleStepsLogChunk,
    requestToolCall,
    requestMcpToolData,
    requestFiles,
    requestImageFile,
    requestOptionalFile,
    sendAction,
    sendSubagentChunk,

    apiKey,
  }
}

const noopLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
}
