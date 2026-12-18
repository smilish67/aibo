import { z } from 'zod'
import { Id, VoiceFrame } from '@aibo/protocol'
import { fail } from '../contract.ts'

const AudioChunk = z.strictObject({
  type: z.literal('voice:audio'),
  sessionId: Id,
  seq: z.int().nonnegative(),
  format: z.literal('wav'),
  data: z.base64().max(8 * 1024 * 1024)
})
export const voiceRecord = z.discriminatedUnion('type', [AudioChunk, VoiceFrame])
export async function* voiceStream(response: Response, sessionId: string) {
  if (!response.ok || !response.body) fail(503, 'voice_unavailable')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let last = -1
  try {
    for (;;) {
      const { done, value } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      if (pending.length > 10 * 1024 * 1024) fail(502, 'voice_chunk_too_large')
      const lines = pending.split('\n')
      pending = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        const record = voiceRecord.parse(JSON.parse(line))
        if (record.sessionId !== sessionId) fail(502, 'invalid_voice_session')
        if (record.type === 'voice:frame') {
          if (record.seq <= last) fail(502, 'out_of_order_frame')
          last = record.seq
        }
        yield Buffer.from(JSON.stringify(record) + '\n')
      }
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
