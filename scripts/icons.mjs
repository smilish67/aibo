import { createCanvas, loadImage } from '@napi-rs/canvas'
import { readFile, writeFile } from 'node:fs/promises'

const image = await loadImage(await readFile('brand/aibo.svg'))
const png = (width) => {
  const canvas = createCanvas(width, width)
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, width, width)
  return canvas.toBuffer('image/png')
}
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let position = header.length
const parts = sizes.map((size, index) => {
  const image = png(size)
  const offset = 6 + index * 16
  header[offset] = header[offset + 1] = size % 256
  header.writeUInt16LE(1, offset + 4)
  header.writeUInt16LE(32, offset + 6)
  header.writeUInt32LE(image.length, offset + 8)
  header.writeUInt32LE(position, offset + 12)
  position += image.length
  return image
})
await writeFile('brand/aibo.png', png(512))
await writeFile('brand/aibo.ico', Buffer.concat([header, ...parts]))
