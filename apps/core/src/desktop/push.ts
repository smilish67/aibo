import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject
} from 'node:crypto'
import { z } from 'zod'

// Notifications for a phone that has the app on its home screen. The phone's maker only carries
// them: what they say is encrypted for that one phone (RFC 8291), and signed by this PC (RFC 8292).
const services =
  /^(?:web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/
const key = (bytes: number) =>
  z
    .string()
    .max(120)
    .refine((text) => /^[\w-]+=*$/.test(text) && Buffer.from(text, 'base64url').length === bytes)
export const Subscription = z.object({
  endpoint: z
    .url()
    .max(2000)
    .refine((text) => {
      const url = new URL(text)
      return url.protocol === 'https:' && !url.port && !url.username && services.test(url.hostname)
    }),
  keys: z.object({ p256dh: key(65), auth: key(16) })
})
export type Subscription = z.infer<typeof Subscription>
export const Signer = z.object({ publicKey: key(65), privateKey: z.string().max(400) })
export type Signer = z.infer<typeof Signer>

export function newSigner(): Signer {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x, y } = publicKey.export({ format: 'jwk' })
  const point = Buffer.concat([Buffer.of(4), Buffer.from(x!, 'base64url'), Buffer.from(y!, 'base64url')])
  return {
    publicKey: point.toString('base64url'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url')
  }
}
const mac = (secret: Buffer, ...parts: Array<Buffer | string>) => {
  const hmac = createHmac('sha256', secret)
  for (const part of parts) hmac.update(part)
  return hmac.digest()
}
/** One record of RFC 8188, for the phone's key alone. */
export function encrypt(
  text: Buffer,
  { p256dh, auth }: Subscription['keys'],
  { salt = randomBytes(16), secret }: { salt?: Buffer; secret?: Buffer } = {}
) {
  const theirs = Buffer.from(p256dh, 'base64url')
  const ours = createECDH('prime256v1')
  if (secret) ours.setPrivateKey(secret)
  else ours.generateKeys()
  const point = ours.getPublicKey()
  const shared = mac(Buffer.from(auth, 'base64url'), ours.computeSecret(theirs))
  const material = mac(shared, 'WebPush: info\0', theirs, point, Buffer.of(1))
  const pseudo = mac(salt, material)
  const cek = mac(pseudo, 'Content-Encoding: aes128gcm\0', Buffer.of(1)).subarray(0, 16)
  const nonce = mac(pseudo, 'Content-Encoding: nonce\0', Buffer.of(1)).subarray(0, 12)
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const size = Buffer.alloc(4)
  size.writeUInt32BE(4096)
  return Buffer.concat([
    salt,
    size,
    Buffer.of(point.length),
    point,
    // The byte behind the text says that no further record follows.
    cipher.update(Buffer.concat([text, Buffer.of(2)])),
    cipher.final(),
    cipher.getAuthTag()
  ])
}
export function ticket(audience: string, signer: Signer, until: number) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  // Push services want an address for questions about abuse. This one names nobody.
  const body =
    part({ typ: 'JWT', alg: 'ES256' }) +
    '.' +
    part({ aud: audience, exp: Math.floor(until / 1000), sub: 'mailto:aibo@example.com' })
  const secret: KeyObject = createPrivateKey({
    key: Buffer.from(signer.privateKey, 'base64url'),
    format: 'der',
    type: 'pkcs8'
  })
  return (
    body +
    '.' +
    sign('sha256', Buffer.from(body), { key: secret, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  )
}
/** For the tests: the public half of a signer as a key. */
export const verifier = (signer: Signer) => {
  const point = Buffer.from(signer.publicKey, 'base64url')
  return createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url')
    }
  })
}

export type Letter = { title: string; body: string; tag: string; to: string; badge: number }
/** Says whether the phone can still be reached at this address. */
export async function post(to: Subscription, letter: Letter, signer: Signer, send = fetch) {
  const { origin } = new URL(to.endpoint)
  const response = await send(to.endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      TTL: String(12 * 3600),
      Urgency: 'high',
      // A newer word about the same thing takes the place of one that was not delivered yet.
      Topic: createHmac('sha256', signer.privateKey).update(letter.tag).digest('base64url').slice(0, 32),
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      Authorization: `vapid t=${ticket(origin, signer, Date.now() + 12 * 3600000)}, k=${signer.publicKey}`
    },
    body: encrypt(Buffer.from(JSON.stringify(letter)), to.keys)
  })
  await response.body?.cancel().catch(() => {})
  if (response.status === 404 || response.status === 410) return 'gone' as const
  return response.ok ? ('sent' as const) : ('failed' as const)
}
