import { saveNativeChatAttachment } from '@/components/native-chat/media/files/native-chat-attachment-save'
import { encodeMotion, parseMotion, type Motion } from './motion'

export const motionExtension = '.aibo-motion.json'

export async function readMotion(file: File): Promise<Motion | undefined> {
  if (!file.name.toLowerCase().endsWith(motionExtension) || file.size < 1 || file.size > 8192) {
    return
  }
  const bytes = await file.arrayBuffer()
  return bytes.byteLength === file.size ? parseMotion(new Uint8Array(bytes)) : undefined
}

export async function writeMotion(motion: Motion, check: () => void) {
  const encoded = encodeMotion(motion)
  const title = motion.name.replace(/[^\p{L}\p{N} _-]/gu, '_').trim() || 'motion'
  let started = false
  function* chunks() {
    check()
    started = true
    yield encoded
  }
  check()
  await saveNativeChatAttachment(`Aibo-${title}${motionExtension}`, chunks(), check)
  return started
}
