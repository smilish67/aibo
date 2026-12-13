import { aborted } from 'node:util'
import { maxReplyLength } from '../../shared/aibo/companion'
import { jsonProperty } from '../../shared/json-stream/json-value-property'
import {
  NewSessionResponseSchema,
  PromptResponseSchema,
  SessionNotificationSchema
} from '../acp/generated/acp-protocol.generated'
import type { BrainExecutable } from './brain-executable'
import { withBrainProcess } from './brain-process'

const maxPromptBytes = 512 * 1024

export class BrainDeliveryUncertain extends Error {
  constructor() {
    super('brain_delivery_uncertain')
    this.name = 'BrainDeliveryUncertain'
  }
}

function readSessionId(response: unknown): string {
  const { sessionId } = NewSessionResponseSchema.parse(response)
  if (!sessionId || Buffer.byteLength(sessionId) > 512 || /[\s\p{C}]/u.test(sessionId)) {
    throw new Error('brain_invalid_session')
  }
  return sessionId
}

function messageText(method: string, params: unknown, sessionId: string): string {
  const update = jsonProperty(params, 'update')
  if (
    method !== 'session/update' ||
    jsonProperty(params, 'sessionId') !== sessionId ||
    jsonProperty(update, 'sessionUpdate') !== 'agent_message_chunk' ||
    jsonProperty(jsonProperty(update, 'content'), 'type') !== 'text' ||
    jsonProperty(jsonProperty(params, '_meta'), 'isReplay') === true
  ) {
    return ''
  }
  const message = SessionNotificationSchema.parse(params).update
  return message.sessionUpdate === 'agent_message_chunk' && message.content.type === 'text'
    ? message.content.text
    : ''
}

export async function promptBrain(
  executable: BrainExecutable,
  prompt: string,
  signal: AbortSignal,
  beforeSend: () => Promise<boolean>
): Promise<string> {
  let sent = false
  let receiving: string | undefined
  const chunks: string[] = []
  let bytes = 0
  try {
    if (
      typeof prompt !== 'string' ||
      Buffer.byteLength(prompt) > maxPromptBytes ||
      !prompt.trim()
    ) {
      throw new Error('brain_invalid_prompt')
    }
    return await withBrainProcess(executable, signal, {
      kind: 'prompt',
      onNotification(method, params) {
        const text = receiving && messageText(method, params, receiving)
        if (!text) {
          return
        }
        bytes += Buffer.byteLength(text)
        if (bytes > maxReplyLength) {
          throw new Error('brain_reply_too_large')
        }
        chunks.push(text)
      },
      async run(peer, cwd, active) {
        const authorize = async (): Promise<void> => {
          active.throwIfAborted()
          if ((await Promise.race([beforeSend(), aborted(active, peer)])) !== true) {
            throw new Error('brain_not_authorized')
          }
          active.throwIfAborted()
        }
        await authorize()
        const sessionId = readSessionId(await peer.request('session/new', { cwd, mcpServers: [] }))
        await authorize()
        return peer.request<string>(
          'session/prompt',
          { sessionId, prompt: [{ type: 'text', text: prompt }] },
          {
            timeoutMs: 120_000,
            // From enqueue onward, a broken pipe cannot prove that the agent missed the prompt.
            onId() {
              sent = true
              receiving = sessionId
            },
            settle(response) {
              // Stop accepting chunks before the transport dispatches the next buffered frame.
              receiving = undefined
              if (
                'error' in response ||
                PromptResponseSchema.parse(response.value).stopReason !== 'end_turn'
              ) {
                throw new Error('brain_incomplete')
              }
              const text = chunks.join('')
              if (!text.trim()) {
                throw new Error('brain_empty_reply')
              }
              return text
            }
          }
        )
      }
    })
  } catch {
    throw sent ? new BrainDeliveryUncertain() : new Error('brain_not_sent')
  }
}
