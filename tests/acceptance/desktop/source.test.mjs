import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fromBuffer } from 'yauzl'
import { eligible } from '../../../scripts/source-release.mjs'
import { desktop } from './fixture.mjs'

test('source offer includes every reviewed file from this build, no account or private runtime inputs', async (t) => {
  const { page } = await desktop(t)
  const base = new URL(page.url()).origin
  const link = page.getByRole('link', { name: '소스 코드와 라이선스', exact: true })
  assert.equal(await link.isVisible(), true)
  assert.equal(await link.getAttribute('href'), './source.html')
  const doc = await fetch(base + '/source.html')
  assert.equal(doc.status, 200)
  const text = await doc.text()
  const res = await fetch(base + '/aibo-source.zip')
  assert.equal(res.status, 200)
  const archive = Buffer.from(await res.arrayBuffer())
  assert(text.includes(createHash('sha256').update(archive).digest('hex')))
  assert(text.includes('AGPL-3.0-only'))
  for (const suffix of ['notices.txt', 'license.txt']) {
    const r = await fetch(base + '/' + suffix)
    assert.equal(r.status, 200)
    const body = await r.text()
    if (suffix === 'notices.txt')
      for (const pattern of [
        'Plane Software',
        'Buzz',
        'Lovecast Inc.',
        'TOEVERYTHING',
        '@blocksuite/affine@0.22.4'
      ])
        assert(body.includes(pattern), pattern)
    else assert.equal(body, readFileSync('LICENSE', 'utf8'))
  }
  const entries = new Map()
  await new Promise((ok, fail) =>
    fromBuffer(archive, { lazyEntries: true }, (error, zip) => {
      if (error) return fail(error)
      zip
        .on('error', fail)
        .on('end', ok)
        .on('entry', (entry) => {
          zip.openReadStream(entry, (e, stream) => {
            if (e) return fail(e)
            const parts = []
            stream
              .on('error', fail)
              .on('data', (chunk) => parts.push(chunk))
              .on('end', () => {
                entries.set(entry.fileName, Buffer.concat(parts))
                zip.readEntry()
              })
          })
        })
      zip.readEntry()
    })
  )
  const list = entries.get('aibo/deploy/source-files.txt').toString().trim().split('\n')
  for (const name of list) {
    assert(eligible(name), name)
    if (name !== 'deploy/source-files.txt')
      assert.deepEqual(entries.get('aibo/' + name), readFileSync(name), name)
  }
  for (const name of [
    'apps/core/src/main.ts',
    'apps/desktop/src/main.tsx',
    'apps/voice-worker/main.py',
    'packages/protocol/src/wire.ts',
    'scripts/source-release.mjs',
    'deploy/Core.Dockerfile',
    'LICENSES/Plane-COPYRIGHT.txt'
  ])
    assert(list.includes(name))
  for (const name of [
    'THIRD_PARTY/toeverything-theme/src/index.ts',
    'THIRD_PARTY/toeverything-theme/src/v2/variables.ts',
    'THIRD_PARTY/NOTICES.txt'
  ])
    assert(entries.get('aibo/' + name)?.length > 100)
  for (const name of entries.keys())
    assert(name.startsWith('aibo/THIRD_PARTY/') || list.includes(name.slice(5)), name)
  for (const name of [
    'apps/../local.ts',
    'apps/core/.env',
    'deploy/.env.local',
    'packages/node_modules/a/index.ts',
    'docs/secret.key',
    'tests/thing.sqlite',
    'apps/core/data/personal.md',
    'apps/core/mdl.moc3',
    'apps/desktop/public/cubismcore.js',
    'apps/core/private.motion3.json'
  ])
    assert.equal(eligible(name), false, name)
})
