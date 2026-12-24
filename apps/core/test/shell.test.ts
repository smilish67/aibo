import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { live } from './live.ts'
import { serveShell } from '../src/shell.ts'

test('ships isolated shells with CSP, compressed immutable assets and no data routes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aibo-static-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bundle = '/* Aibo */'.repeat(800)
  for (const name of ['desktop', 'mobile']) {
    const dist = join(root, name, 'dist')
    await mkdir(join(dist, 'assets'), { recursive: true })
    await writeFile(join(dist, 'index.html'), '<title>' + name + '</title>')
    await writeFile(join(dist, 'assets', 'index-v1.js'), bundle)
    await writeFile(join(dist, 'source.html'), '<a href="aibo-source.zip">source</a>')
    await writeFile(join(dist, 'aibo-source.zip'), 'source-only')
    await writeFile(join(dist, 'private.zip'), 'private')
    await writeFile(join(dist, 'letters.woff2'), 'letters')
    await writeFile(join(dist, '.env'), 'private')
    await symlink(join(dist, '.env'), join(dist, 'escape.js'))
  }
  const { origin } = await live(t, [serveShell(root)])
  for (const [path, name] of [
    ['/', 'desktop'],
    ['/mobile', 'mobile']
  ]) {
    const doc = await fetch(origin + path)
    assert.equal(doc.status, 200)
    assert.equal(await doc.text(), '<title>' + name + '</title>')
    assert.equal(doc.headers.get('cache-control'), 'no-cache')
    assert.equal((await fetch(doc.url + 'source.html')).status, 200)
    const release = await fetch(doc.url + 'aibo-source.zip')
    assert.equal(release.headers.get('content-type'), 'application/zip')
    assert.match(release.headers.get('content-disposition')!, /^attachment;/)
    assert.equal(await release.text(), 'source-only')
    assert.equal((await fetch(doc.url + 'private.zip')).status, 404)
    const policy = doc.headers.get('content-security-policy')!
    assert.match(policy, /script-src 'self' 'wasm-unsafe-eval';/)
    assert.doesNotMatch(policy, /'unsafe-eval'/)
    // A view has no origin, so the letters are the one file that anybody may use.
    const open = async (file: string) => {
      const { headers } = await fetch(doc.url + file)
      return ['cross-origin-resource-policy', 'access-control-allow-origin'].map((h) => headers.get(h))
    }
    assert.deepEqual(await open('letters.woff2'), ['cross-origin', '*'])
    assert.deepEqual(await open('source.html'), ['same-origin', null])
    const asset = doc.url + 'assets/index-v1.js'
    const res = await fetch(asset, { headers: { 'Accept-Encoding': 'br, gzip' } })
    assert.equal(res.headers.get('content-encoding'), 'br')
    assert.equal(await res.text(), bundle)
    assert.match(res.headers.get('cache-control')!, /immutable/)
    assert.equal(
      (await fetch(asset, { headers: { 'If-None-Match': res.headers.get('etag')! } })).status,
      304
    )
    assert.equal(
      (await fetch(asset, { headers: { 'Accept-Encoding': 'br;q=0, gzip' } })).headers.get(
        'content-encoding'
      ),
      'gzip'
    )
    for (const forbidden of ['.env', 'escape.js', 'assets/index-v1.js.map', 'private/secret.txt']) {
      assert.equal((await fetch(doc.url + forbidden)).status, 404)
    }
  }
})
