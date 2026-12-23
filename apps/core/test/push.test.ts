import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createHmac, verify } from 'node:crypto'
import { test } from 'node:test'
import { encrypt, newSigner, post, Subscription, ticket, verifier } from '../src/desktop/push.ts'

const bytes = (text: string) => Buffer.from(text, 'base64url')
// The example of RFC 8291, section 5 and appendix A.
const phone = {
  secret: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  keys: {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg'
  }
}
test('encrypts exactly like the example of the standard', () => {
  const sealed = encrypt(Buffer.from('When I grow up, I want to be a watermelon'), phone.keys, {
    salt: bytes('DGv6ra1nlYgDCS1FRnbzlw'),
    secret: bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw')
  })
  assert.equal(
    sealed.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A' +
      '_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
  )
})
/** What the phone does with what it gets. */
export function read(sealed: Buffer, { secret, keys }: typeof phone) {
  const mac = (key: Buffer, ...parts: Array<Buffer | string>) => {
    const h = createHmac('sha256', key)
    for (const part of parts) h.update(part)
    return h.digest()
  }
  const theirs = sealed.subarray(21, 86)
  const own = createECDH('prime256v1')
  own.setPrivateKey(bytes(secret))
  const material = mac(
    mac(bytes(keys.auth), own.computeSecret(theirs)),
    'WebPush: info\0',
    bytes(keys.p256dh),
    theirs,
    Buffer.of(1)
  )
  const pseudo = mac(sealed.subarray(0, 16), material)
  const key = mac(pseudo, 'Content-Encoding: aes128gcm\0', Buffer.of(1)).subarray(0, 16)
  const nonce = mac(pseudo, 'Content-Encoding: nonce\0', Buffer.of(1)).subarray(0, 12)
  const cipher = createDecipheriv('aes-128-gcm', key, nonce)
  cipher.setAuthTag(sealed.subarray(-16))
  const text = Buffer.concat([cipher.update(sealed.subarray(86, -16)), cipher.final()])
  assert.equal(text.at(-1), 2)
  return JSON.parse(text.subarray(0, -1).toString())
}
test('a letter reaches one phone, signed, and readable by nobody else', async () => {
  const signer = newSigner()
  const to = Subscription.parse({ endpoint: 'https://web.push.apple.com/abc', keys: phone.keys })
  const letter = { title: '아마데우스', body: '배포할까요?', tag: 'ask-1', to: 'aibo/p', badge: 2 }
  let seen: { url: string; init: RequestInit } | undefined
  const answer = (status: number) =>
    (async (url: string, init: RequestInit) => {
      seen = { url, init }
      return new Response(null, { status })
    }) as typeof fetch
  assert.equal(await post(to, letter, signer, answer(201)), 'sent')
  const headers = seen!.init.headers as Record<string, string>
  assert.deepEqual(read(seen!.init.body as Buffer, phone), letter)
  assert.doesNotMatch(JSON.stringify(headers), /ask-1|아마데우스/)
  assert.match(headers.Topic, /^[\w-]{32}$/)
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(headers.Authorization)!
  assert.equal(key, signer.publicKey)
  const [head, body, signature] = token.split('.')
  assert(
    verify(
      'sha256',
      Buffer.from(head + '.' + body),
      { key: verifier(signer), dsaEncoding: 'ieee-p1363' },
      bytes(signature)
    )
  )
  const claims = JSON.parse(bytes(body).toString())
  assert.equal(claims.aud, 'https://web.push.apple.com')
  assert(claims.exp * 1000 < Date.now() + 24 * 3600000)
  assert.equal(await post(to, letter, signer, answer(410)), 'gone')
  assert.equal(await post(to, letter, signer, answer(500)), 'failed')
  assert.equal(ticket('https://a.example', signer, 0).split('.').length, 3)
})
test('letters go only to the services of phone makers and browsers', () => {
  const at = (endpoint: string) => Subscription.safeParse({ endpoint, keys: phone.keys }).success
  assert(at('https://web.push.apple.com/QGk'))
  assert(at('https://fcm.googleapis.com/fcm/send/x'))
  for (const url of [
    'http://web.push.apple.com/a',
    'https://web.push.apple.com:8443/a',
    'https://web.push.apple.com.evil.example/a',
    'https://127.0.0.1/a',
    'https://user@web.push.apple.com/a'
  ])
    assert(!at(url), url)
})
