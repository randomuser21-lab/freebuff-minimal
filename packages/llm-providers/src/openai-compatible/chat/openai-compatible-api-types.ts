import type { JSONValue } from '@ai-sdk/provider'

export type OpenAICompatibleChatPrompt = Array<OpenAICompatibleMessage>

type OpenAICompatibleMessage =
  | OpenAICompatibleSystemMessage
  | OpenAICompatibleUserMessage
  | OpenAICompatibleAssistantMessage
  | OpenAICompatibleToolMessage

// Allow for arbitrary additional properties for general purpose
// provider-metadata-specific extensibility.
type JsonRecord<T = never> = Record<
  string,
  JSONValue | JSONValue[] | T | T[] | undefined
>

interface OpenAICompatibleSystemMessage extends JsonRecord {
  role: 'system'
  content: string
}

interface OpenAICompatibleUserMessage extends JsonRecord<OpenAICompatibleContentPart> {
  role: 'user'
  content: string | Array<OpenAICompatibleContentPart>
}

type OpenAICompatibleContentPart =
  | OpenAICompatibleContentPartText
  | OpenAICompatibleContentPartImage

interface OpenAICompatibleContentPartImage extends JsonRecord {
  type: 'image_url'
  image_url: { url: string }
}

interface OpenAICompatibleContentPartText extends JsonRecord {
  type: 'text'
  text: string
}

interface OpenAICompatibleAssistantMessage extends JsonRecord<OpenAICompatibleMessageToolCall> {
  role: 'assistant'
  content?: string | null
  reasoning_details?: JSONValue[]
  tool_calls?: Array<OpenAICompatibleMessageToolCall>
}

interface OpenAICompatibleMessageToolCall extends JsonRecord {
  type: 'function'
  id: string
  function: {
    arguments: string
    name: string
  }
}

interface OpenAICompatibleToolMessage extends JsonRecord {
  role: 'tool'
  content: string
  tool_call_id: string
}
