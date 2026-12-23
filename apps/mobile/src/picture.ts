import { tr } from '@aibo/words'
const side = 2200
/** A photo of the phone is far larger than looking at it needs, often in a format only phones read,
 * and says where it was taken. What goes to the PC is a plain picture of a sensible size. */
export async function plainPicture(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || /gif|svg/.test(file.type)) return file
  if (/png|webp/.test(file.type) && file.size < 2_000_000) return file
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: w, naturalHeight: h } = image
    const scale = Math.min(1, side / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
    const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.88))
    // The memory of a phone is short, and a canvas keeps its share until it is empty.
    canvas.width = canvas.height = 0
    if (!small) return file
    const name = file.name.replace(/\.[^.]*$/, '') || tr('Photo')
    return new File([small], name + (type === 'image/png' ? '.png' : '.jpg'), { type })
  } catch {
    return file
  } finally {
    URL.revokeObjectURL(url)
  }
}
