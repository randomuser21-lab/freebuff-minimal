import type { ChatMessage } from '../types/chat'

// A flat transcript has no children at all. Returning the same empty map lets
// callers that put messageTree in context stay referentially stable across
// streaming flushes instead of re-rendering every visible message at 10Hz.
const EMPTY_MESSAGE_TREE = new Map<string, ChatMessage[]>()

export function buildMessageTree(messages: ChatMessage[]): {
  tree: Map<string, ChatMessage[]>
  topLevelMessages: ChatMessage[]
} {
  let messageTree: Map<string, ChatMessage[]> | null = null
  const topLevelMessages: ChatMessage[] = []

  for (const message of messages) {
    if (message.parentId) {
      messageTree ??= new Map<string, ChatMessage[]>()
      const siblings = messageTree.get(message.parentId) ?? []
      siblings.push(message)
      messageTree.set(message.parentId, siblings)
    } else {
      topLevelMessages.push(message)
    }
  }

  return {
    tree: messageTree ?? EMPTY_MESSAGE_TREE,
    topLevelMessages,
  }
}
