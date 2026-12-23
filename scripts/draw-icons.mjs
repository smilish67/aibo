// Draws every icon of the app from its one sign, packages/client/src/mark.tsx:
//   node scripts/draw-icons.mjs
import { chromium } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'

const root = new URL('../', import.meta.url)
const source = await readFile(new URL('packages/client/src/mark.tsx', root), 'utf8')
const [person, aibo] = [...source.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1])

/** A dark room, her light in its corner, and the sign in front. `sign` is its share of the width. */
function picture(sign, corner) {
  const at = (100 - sign) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<defs><radialGradient id="light" cx="72%" cy="104%" r="104%">
<stop offset="0" stop-color="#f29a80"/><stop offset=".3" stop-color="#b3617f"/><stop offset=".66" stop-color="#352639"/><stop offset="1" stop-color="#1b1a21"/>
</radialGradient></defs>
<rect width="100" height="100" rx="${corner}" fill="url(#light)"/>
<g transform="translate(${at - 0.5} ${at - 1}) scale(${sign / 24})">
<path fill="#fff" d="${person}"/>
<path fill="#ffc4ae" d="${aibo}"/>
</g></svg>
`
}
const table = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
const sum = (bytes) =>
  (bytes.reduce((c, b) => table[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
function part(name, data) {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const check = Buffer.alloc(4)
  check.writeUInt32BE(sum(body))
  return Buffer.concat([length, body, check])
}
/** Each line keeps whatever is left after the guess that leaves least. */
function png(pixels, size, colours = 4) {
  const width = size * colours
  const lines = []
  for (let y = 0; y < size; y++) {
    const from = (row, x) =>
      row < 0 || x < 0 ? 0 : pixels[(row * size + Math.floor(x / colours)) * 4 + (x % colours)]
    const guesses = [0, 1, 2, 3, 4].map((kind) => {
      const line = Buffer.alloc(width + 1)
      line[0] = kind
      for (let x = 0; x < width; x++) {
        const [a, b, c] = [from(y, x - colours), from(y - 1, x), from(y - 1, x - colours)]
        const near = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)]
        const paeth = near[0] <= near[1] && near[0] <= near[2] ? a : near[1] <= near[2] ? b : c
        line[x + 1] = (from(y, x) - [0, a, b, (a + b) >> 1, paeth][kind]) & 255
      }
      return line
    })
    const cost = (line) => line.subarray(1).reduce((n, v) => n + Math.min(v, 256 - v), 0)
    lines.push(guesses.reduce((best, line) => (cost(line) < cost(best) ? line : best)))
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, colours === 4 ? 6 : 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    part('IHDR', head),
    part('IDAT', deflateSync(Buffer.concat(lines), { level: 9 })),
    part('IEND', Buffer.alloc(0))
  ])
}
/** The older form that every part of Windows can read at small sizes. */
function bitmap(pixels, size) {
  const head = Buffer.alloc(40)
  head.writeUInt32LE(40, 0)
  head.writeInt32LE(size, 4)
  head.writeInt32LE(size * 2, 8)
  head.writeUInt16LE(1, 12)
  head.writeUInt16LE(32, 14)
  const body = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixels.subarray((y * size + x) * 4)
      body.set([b, g, r, a], ((size - 1 - y) * size + x) * 4)
    }
  return Buffer.concat([head, body, Buffer.alloc((((size + 31) >> 5) << 2) * size)])
}

const browser = await chromium.launch()
const page = await browser.newPage()
async function pixels(svg, size) {
  const data = await page.evaluate(
    async ([svg, size]) => {
      const image = new Image()
      // Drawn at its real size, so that edges stay sharp.
      image.src =
        'data:image/svg+xml,' +
        encodeURIComponent(svg.replace('<svg ', `<svg width="${size}" height="${size}" `))
      await image.decode()
      const canvas = new OffscreenCanvas(size, size)
      const pen = canvas.getContext('2d')
      pen.drawImage(image, 0, 0, size, size)
      let text = ''
      for (const byte of pen.getImageData(0, 0, size, size).data) text += String.fromCharCode(byte)
      return btoa(text)
    },
    [svg, size]
  )
  return Buffer.from(data, 'base64')
}

// A phone cuts the corners itself, and may cut a circle out of the middle.
for (const size of [180, 192, 512])
  await writeFile(
    new URL(`apps/mobile/public/icon-${size}.png`, root),
    png(await pixels(picture(72, 0), size), size, 3)
  )
await writeFile(new URL('apps/mobile/public/aibo.svg', root), picture(80, 22.5))
await writeFile(new URL('apps/desktop/public/aibo.svg', root), picture(80, 22.5))

const sizes = [16, 20, 24, 32, 40, 48, 64, 256]
const pictures = []
for (const size of sizes) {
  // The smallest ones need every dot for the sign.
  const drawn = await pixels(picture(size < 32 ? 92 : size < 64 ? 86 : 80, size < 32 ? 18 : 22.5), size)
  if (size < 256) pictures.push(bitmap(drawn, size))
  else {
    // It has to fit in the place of the picture that Electron's program comes with (make-win.py).
    // Leaving out the finest steps of the light, which nobody can see, makes it small enough.
    const rounded = (step) =>
      png(
        drawn.map((v, i) => (i % 4 === 3 ? v : Math.min(255, Math.round(v / step) * step))),
        size
      )
    let step = 1
    while (rounded(step).length > 18_900) step++
    pictures.push(rounded(step))
  }
}
const list = Buffer.alloc(6 + 16 * sizes.length)
list.writeUInt16LE(1, 2)
list.writeUInt16LE(sizes.length, 4)
let at = list.length
sizes.forEach((size, i) => {
  const entry = 6 + 16 * i
  list.set([size & 255, size & 255, 0, 0, 1, 0, 32, 0], entry)
  list.writeUInt32LE(pictures[i].length, entry + 8)
  list.writeUInt32LE(at, entry + 12)
  at += pictures[i].length
})
await writeFile(new URL('apps/desktop/native/icon.ico', root), Buffer.concat([list, ...pictures]))
await browser.close()
