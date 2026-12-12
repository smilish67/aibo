// Normal builds read the reviewed notices and the *target* npm binding's SBOM.
// Only the explicit --verify-sources / --collect CLI paths access source servers.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const script = fileURLToPath(import.meta.url)
const root = dirname(dirname(script))
const noticeFile = join(root, 'notices/native/NOTICE.txt')
const version = '1.2.1'
const canvas = '040880ce4d72e7353319657d816536878fd478f8'
const skia = '37e919d8669ebe4a8912dcef03db14b9b55f70c7'
const cargoLockHash = 'f2dab797ace364d9aa2a17fdba29f9118853d45b924c21ba3660402f0956c557'
const depsHash = 'e48a292bc28ced7161f07611df92596d75b999bed3d6d57879a80152187df854'
// Sorted 143 library objects, including package URLs, licenses, checksums and Git pins.
// Do not update these hashes to accommodate a different release without a source review.
const inventoryHash = '63a2d755c3e521c0d1972a1af6fe71117161db9bd0aa021136a5a0b4708009be'
const noticeHash = '618a0a620ad3654239d1b8e7edac0d4a4967b3f992aec77f79eb9c758fb95993'
const sha = (data) => createHash('sha256').update(data).digest('hex')
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const canonical = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]])
        )
      : v
  )
const ref = (c) => c['bom-ref']

async function regularFile(path, maxBytes) {
  const stat = await lstat(path)
  assert(
    stat.isFile() && stat.size > 0 && stat.size <= maxBytes,
    'Expected a bounded regular file: ' + basename(path)
  )
}

// A matching hash in a replacement SBOM alone is not proof of npm provenance.
// scripts/package.mjs separately verifies the locked tarball before this check.
async function checkedInventory(sbomPath, bindingPath) {
  await regularFile(sbomPath, 2 * 1024 * 1024)
  const sbom = JSON.parse(await readFile(sbomPath, 'utf8'))
  assert(sbom.bomFormat === 'CycloneDX' && sbom.specVersion === '1.6', 'Unsupported canvas SBOM')
  const name = basename(bindingPath)
  const target =
    /^skia\.((?:win32-(?:x64|arm64)-msvc|linux-(?:x64|arm64)-gnu|darwin-(?:x64|arm64)))\.node$/.exec(
      name
    )?.[1]
  assert(target, 'Unsupported native canvas target')
  const purl = 'pkg:npm/%40napi-rs/canvas-' + target + '@' + version
  assert.deepEqual(
    sbom.metadata.component,
    {
      type: 'application',
      'bom-ref': purl,
      name: '@napi-rs/canvas-' + target,
      version,
      purl,
      licenses: [{ license: { id: 'MIT' } }]
    },
    'Unexpected canvas root or target'
  )
  assert.equal(sbom.components.length, 144, 'Unreviewed canvas component count')
  const libs = sbom.components
    .filter((c) => c.type === 'library')
    .sort((a, b) => compare(ref(a), ref(b)))
  assert.equal(libs.length, 143, 'Unreviewed native libraries')
  assert.equal(
    sha(canonical(libs)),
    inventoryHash,
    'Canvas library inventory changed. Review source and notices.'
  )
  const links = sbom.dependencies
  assert(links.length === 1 && links[0].ref === purl, 'Unexpected canvas dependency graph')
  assert.deepEqual(
    links[0].dependsOn.slice().sort(),
    [name, ...libs.map(ref)].sort(),
    'Incomplete canvas dependency graph'
  )
  await regularFile(bindingPath, 256 * 1024 * 1024)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(bindingPath)) hash.update(chunk)
  assert.deepEqual(
    sbom.components.find((c) => c.type === 'file'),
    {
      type: 'file',
      'bom-ref': name,
      name,
      hashes: [{ alg: 'SHA-256', content: hash.digest('hex') }],
      purl: purl + '#' + name
    },
    'The native binary does not match its canvas SBOM'
  )
  return libs
}

export async function nativeNotices() {
  const text = (await readFile(noticeFile, 'utf8')).replace(/\r\n/g, '\n')
  assert.equal(sha(text), noticeHash, 'Native notice digest mismatch. Run the native source audit.')
  const pkg = JSON.parse(
    await readFile(join(root, 'node_modules/@napi-rs/canvas/package.json'), 'utf8')
  )
  assert(
    pkg.name === '@napi-rs/canvas' && pkg.version === version,
    'Review new @napi-rs/canvas version before packaging'
  )
  return text
}

export async function verifyNativeNotices(sbomPath, bindingPath) {
  const libs = await checkedInventory(sbomPath, bindingPath)
  const notices = await nativeNotices()
  const listed = notices
    .split('\n')
    .filter((line) => line.startsWith('SBOM  '))
    .map((line) => line.slice(6))
  assert.deepEqual(listed, libs.map(ref), 'Incomplete native license coverage')
}

// For maintainers only. Never run any code or extract any file from source archives.
const raw = 'https://raw.githubusercontent.com/'
const canvasSource = raw + 'Brooooooklyn/canvas/' + canvas + '/'
const skiaSource = raw + 'google/skia/' + skia + '/'
const origins = new Set([
  'https://raw.githubusercontent.com',
  'https://static.crates.io',
  'https://chromium.googlesource.com',
  'https://skia.googlesource.com',
  'https://www.mozilla.org'
])
const decoder = new TextDecoder('utf-8', { fatal: true })
async function download(url, digest) {
  const parsed = new URL(url)
  assert(
    origins.has(parsed.origin) && !parsed.username && !parsed.password,
    'Unexpected source repository'
  )
  const res = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(30000) })
  assert(res.ok, 'Source returned ' + res.status + ' for ' + url)
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.length
    assert(size <= 32 * 1024 * 1024, 'Source exceeds download budget')
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  if (digest) assert.equal(sha(bytes), digest, 'Source checksum mismatch: ' + url)
  return bytes
}
const sourceText = async (url, digest) => decoder.decode(await download(url, digest))
const fileText = (path, text) => {
  const body = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trimEnd()
  assert(
    body.length > 24 && !body.includes('\u0000') && !body.includes('\ufffd'),
    'Check source notice: ' + path
  )
  return { path, body }
}

const skiaLicenses = {
  expat: ['COPYING'],
  freetype: ['LICENSE.TXT', 'docs/FTL.TXT'],
  brotli: ['LICENSE'],
  harfbuzz: ['COPYING', 'AUTHORS'],
  icu: ['LICENSE'],
  libjxl: ['LICENSE', 'PATENTS', 'AUTHORS'],
  highway: ['LICENSE', 'LICENSE-BSD3'],
  'libjpeg-turbo': ['LICENSE.md', 'README.ijg', 'simd/nasm/jsimdext.inc'],
  libpng: ['LICENSE'],
  libwebp: ['COPYING', 'PATENTS', 'AUTHORS'],
  wuffs: ['LICENSE'],
  zlib: ['LICENSE']
}
async function external(c, deps) {
  const [path, repo] = c.properties.map((p) => p.value)
  const source = repo + '/+/' + c.version + '/'
  assert(
    deps
      .split('\n')
      .some((l) => l.includes('"' + path + '"') && l.includes('"' + repo + '@' + c.version + '"')),
    'Skia DEPS mismatch for ' + c.name
  )
  const read = async (file) =>
    decoder.decode(Buffer.from(await sourceText(source + file + '?format=TEXT'), 'base64'))
  const files = []
  for (const file of skiaLicenses[c.name]) {
    const content = await read(file)
    // The zlib license is a header in an assembly source. Include only that header.
    if (file.endsWith('.inc')) {
      const header = content.split(/\r?\n\r?\n/)[0]
      assert(header.includes('This notice may not be removed or altered'))
      files.push(fileText(file + ' (license header)', header))
    } else files.push(fileText(file, content))
  }
  if (c.name === 'freetype')
    assert(
      (await read('README')).includes('Copyright (C) 2006-2026'),
      'Review FreeType attribution year'
    )
  const license = c.licenses[0].expression || c.licenses[0].license.id
  return { source, license, files }
}

const missingLicenseRepos = {
  'base64-simd': 'Nugine/simd',
  vsimd: 'Nugine/simd',
  napi: 'napi-rs/napi-rs',
  'napi-build': 'napi-rs/napi-rs',
  'napi-derive': 'napi-rs/napi-rs',
  'napi-derive-backend': 'napi-rs/napi-rs',
  'napi-sys': 'napi-rs/napi-rs',
  'libavif-sys': 'njaard/libavif-rs',
  'libaom-sys': 'njaard/libavif-rs'
}
const projectBSD = 'fe490679de7d4c113698ef4a4f130b10c2b561f6b847db87efbaefa64b9ac057'
const mplLicense = 'fab3dd6bdab226f1c08630b1dd917e11fcb4ec5e1e020e2c16f83a0a13863e85'
async function supplement(c, info, manifest, sourceHeader) {
  if (c.name === 'selectors') {
    assert(
      manifest.includes('license = "MPL-2.0"') &&
        sourceHeader.includes('https://mozilla.org/MPL/2.0/')
    )
    const url = 'https://www.mozilla.org/media/MPL/2.0/index.815ca599c9df.txt'
    return fileText(url, await sourceText(url, mplLicense))
  }
  const repo = missingLicenseRepos[c.name]
  assert(
    repo && manifest.includes('repository = "https://github.com/' + repo + '"'),
    'Unreviewed missing license in ' + c.name
  )
  let commit = JSON.parse(info).git.sha1
  assert(/^[0-9a-f]{40}$/.test(commit))
  const bsd = repo === 'njaard/libavif-rs'
  if (bsd) {
    assert(
      manifest.includes('license = "BSD-2-Clause"') &&
        manifest.includes('Charles Samuels') &&
        manifest.includes('Paolo Barbolini')
    )
  } else assert(manifest.includes('license = "MIT"'))
  if (c.name === 'libaom-sys') {
    // The published crate's VCS SHA is unavailable in the declared repository.
    // Use its project's BSD text at the companion libavif-sys revision. The same
    // bytes are present in the locked libavif crate. Keep vendor notices separate.
    assert.equal(commit, 'fa13ba0b5c9fad521ac2164ce4a24a97cef0dba5')
    commit = '5ecd9ad247e1cbfdfda48b3fa0ffdbbc1d0ee5d1'
  }
  const url = raw + repo + '/' + commit + '/LICENSE'
  return fileText(url, await sourceText(url, bsd ? projectBSD : undefined))
}

const noticeName =
  /(?:^|\/)(?:copyright|licen[cs]es?|copying|unlicense|notice|patents?)(?:[._-].*)?$/i
async function registry(c, lock) {
  const { entries } = await import('tar')
  const pkg = c.name + '-' + c.version
  const digest = c.hashes[0].content
  assert(
    c.hashes[0].alg === 'SHA-256' && lock.includes('checksum = "' + digest + '"'),
    'Cargo checksum mismatch: ' + pkg
  )
  const source = 'https://static.crates.io/crates/' + c.name + '/' + pkg + '.crate'
  const archive = gunzipSync(await download(source, digest), { maxOutputLength: 128 * 1024 * 1024 })
  const files = []
  let manifest = '',
    info = '',
    header = ''
  for await (const entry of entries(archive, { strict: true })) {
    assert(entry.path.startsWith(pkg + '/'), 'Unexpected crate path')
    const path = entry.path.slice(pkg.length + 1)
    const notice = noticeName.test(path)
    if (
      !notice &&
      path !== 'Cargo.toml' &&
      path !== '.cargo_vcs_info.json' &&
      !(path === 'lib.rs' && c.name === 'selectors')
    )
      continue
    assert(
      entry.type === 'File' && entry.size < 1024 * 1024,
      'Check source notice file ' + pkg + '/' + path
    )
    const body = await entry.text()
    if (path === 'Cargo.toml') manifest = body
    else if (path === '.cargo_vcs_info.json') info = body
    else if (path === 'lib.rs') header = body
    else {
      if (c.name === 'libavif' && path === 'LICENSE') assert.equal(sha(body), projectBSD)
      if (c.name === 'cssparser' && path === 'LICENSE') assert.equal(sha(body), mplLicense)
      files.push(fileText(path, body))
    }
  }
  assert(
    manifest.includes('name = "' + c.name + '"') &&
      manifest.includes('version = "' + c.version + '"'),
    'Unexpected crate manifest'
  )
  const license = /^license = "([^"]+)"/m.exec(manifest)?.[1]
  assert(license, 'No declared license in ' + pkg)
  if (c.licenses)
    assert.equal(
      license,
      c.licenses[0].expression || c.licenses[0].license.id,
      'License mismatch: ' + pkg
    )
  if (!files.some((f) => !f.path.includes('/')))
    files.push(await supplement(c, info, manifest, header))
  return { source, license, digest, files: files.sort((a, b) => compare(a.path, b.path)) }
}

async function workspace(c) {
  const wrapper = c.name === 'canvas'
  assert(wrapper || c.name === 'skia-fontations', 'Unknown local crate')
  const manifest = await sourceText(
    canvasSource + (wrapper ? '' : 'crates/skia-fontations/') + 'Cargo.toml'
  )
  assert.equal(/^name\s*=\s*"([^"]+)"/m.exec(manifest)?.[1], c.name)
  assert.equal(/^version\s*=\s*"([^"]+)"/m.exec(manifest)?.[1], c.version)
  if (!wrapper)
    assert(
      manifest.includes('../../skia/src/ports/fontations/src/ffi.rs'),
      'Review Skia bridge source'
    )
  const source = wrapper ? canvasSource : skiaSource
  const names = wrapper
    ? ['LICENSE', 'third_party/emoji-segmenter/LICENSE']
    : [
        'LICENSE',
        'modules/skcms/LICENSE',
        'third_party/etc1/LICENSE',
        'third_party/expat/LICENSE',
        'third_party/harfbuzz/LICENSE',
        'third_party/wuffs/LICENSE',
        'include/third_party/vulkan/LICENSE'
      ]
  const files = []
  for (const file of names) files.push(fileText(file, await sourceText(source + file)))
  if (!wrapper) {
    const header = await sourceText(skiaSource + 'src/ports/fontations/src/ffi.rs')
    assert(header.includes('BSD-style license') && header.includes('Copyright 2023 Google LLC'))
    files.push(
      fileText('src/ports/fontations/src/ffi.rs (license header)', header.split('\n\n')[0])
    )
  }
  return {
    source: wrapper
      ? 'https://github.com/Brooooooklyn/canvas/tree/' + canvas
      : 'https://github.com/google/skia/tree/' + skia,
    license: wrapper
      ? 'MIT (canvas) + supplemental notices'
      : 'BSD-3-Clause (Skia) + supplemental notices',
    files
  }
}

async function collect(libs) {
  const cargo = await sourceText(canvasSource + 'Cargo.lock', cargoLockHash)
  const deps = await sourceText(skiaSource + 'DEPS', depsHash)
  const locks = cargo.split('[[package]]').slice(1)
  assert.equal(locks.length, 131, 'Unexpected number of locked Cargo packages')
  const results = []
  let next = 0
  async function worker() {
    while (next < libs.length) {
      const i = next++
      const c = libs[i]
      try {
        if (ref(c).startsWith('skia-vendored:')) results[i] = await external(c, deps)
        else {
          const block = locks.find((entry) =>
            entry.trimStart().startsWith('name = "' + c.name + '"\nversion = "' + c.version + '"\n')
          )
          assert(block, 'Missing package in Cargo.lock')
          results[i] = c.hashes ? await registry(c, block) : await workspace(c)
        }
      } catch (error) {
        throw new Error('Source verification failed for ' + ref(c), { cause: error })
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker))
  return render(libs, results)
}

function render(libs, results) {
  const texts = new Map()
  const lines = [
    'Native canvas notices and corresponding sources',
    '@napi-rs/canvas ' + version + ' and its platform binding',
    '',
    'This inventory covers every library listed in the binding’s CycloneDX SBOM.',
    'It includes optional and build-time dependencies. A listing does not imply',
    'that every project is linked or in use on every platform.',
    'Cargo.lock  ' + canvasSource + 'Cargo.lock',
    'SHA-256     ' + cargoLockHash,
    'Skia DEPS   ' + skiaSource + 'DEPS',
    'SHA-256     ' + depsHash,
    '',
    'Portions of this software are copyright © 2026 The FreeType Project (https://freetype.org). All rights reserved.',
    'This software is based in part on the work of the Independent JPEG Group.',
    '',
    'MPL-2.0 source availability',
    '',
    'The Source Code Form of the following components is available under the',
    'Mozilla Public License, version 2.0. Download the corresponding source',
    'archives free of charge using these exact URLs. Aibo uses the prebuilt',
    'canvas binding and makes no modifications to those components.',
    'The full license is reproduced below and at https://www.mozilla.org/MPL/2.0/.',
    ''
  ]
  const mpl = results.filter((r) => r.license === 'MPL-2.0')
  assert.equal(mpl.length, 4)
  for (const r of mpl) lines.push('  ' + r.source)
  lines.push(
    '',
    'Source inventory and notice index',
    '',
    'The declarations below come from Cargo manifests or the binding SBOM.',
    'Supplemental licenses, copyright and patent notices follow the index.',
    'Repeated texts share one reference. Local paths are relative to the listed source.',
    'For Skia’s font drawing bridge, canvas supplies the local Cargo manifest and',
    'Skia supplies the Rust source. See the canvas tree under crates/skia-fontations.',
    'The libaom-sys wrapper uses its project’s BSD terms at the companion libavif-sys',
    'revision. The libaom vendor notices and patent terms are identified separately.'
  )
  for (const [i, c] of libs.entries()) {
    const r = results[i]
    assert(r.files.length > 0)
    lines.push(
      '',
      c.name + ' ' + c.version + '  ·  ' + r.license,
      'SBOM  ' + ref(c),
      'Source  ' + r.source
    )
    if (r.digest) lines.push('SHA-256  ' + r.digest)
    for (const file of r.files) {
      const hash = sha(file.body)
      if (!texts.has(hash))
        texts.set(hash, { id: 'N' + String(texts.size + 1).padStart(3, '0'), ...file })
      lines.push('  [' + texts.get(hash).id + '] ' + file.path)
    }
  }
  lines.push('', 'License texts and notices')
  for (const { id, body } of texts.values())
    lines.push('', '='.repeat(72), '[' + id + ']', '='.repeat(72), '', body)
  return lines.join('\n') + '\n'
}

function hostFiles() {
  const suffix = { win32: '-msvc', linux: '-gnu', darwin: '' }[process.platform]
  assert(
    suffix !== undefined && ['x64', 'arm64'].includes(process.arch),
    'Specify an installed target SBOM and binary'
  )
  const target = process.platform + '-' + process.arch + suffix
  const folder = join(root, 'node_modules/@napi-rs/canvas-' + target)
  return [join(folder, 'sbom.cdx.json'), join(folder, 'skia.' + target + '.node')]
}

async function main([mode = '--verify', ...args]) {
  assert(
    ['--verify', '--verify-sources', '--collect'].includes(mode) && [0, 2].includes(args.length),
    'Usage: node scripts/native-notices.mjs [--verify|--verify-sources|--collect] [sbom.cdx.json skia.TARGET.node]'
  )
  const paths = args.length ? args : hostFiles()
  if (mode !== '--verify') {
    const libs = await checkedInventory(...paths)
    const body = await collect(libs)
    assert.equal(
      sha(body),
      noticeHash,
      'Review generated native notices before changing the pinned digest'
    )
    if (mode === '--collect') await writeFile(noticeFile, body, 'utf8')
    else assert.equal(body, await nativeNotices(), 'Published notices differ from reviewed sources')
    console.log(
      'Source check passed · 129 registry crates, 2 workspace crates, 12 Skia dependencies · ' +
        sha(body)
    )
  }
  await verifyNativeNotices(...paths)
  console.log('Native notice coverage passed · ' + basename(paths[1]) + ' · 143/143 libraries')
}

if (process.argv[1] && resolve(process.argv[1]) === script) await main(process.argv.slice(2))
