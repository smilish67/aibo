import { verifyNativeNotices } from './native-notices.mjs'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { extract } from '@electron-internal/extract-zip'
import { downloadArtifact } from '@electron/get'
import * as ResEdit from 'resedit'
import { x as unpack } from 'tar'
import yazl from 'yazl'

const root = fileURLToPath(new URL('../', import.meta.url))
const { values: args } = parseArgs({
  options: {
    platform: { type: 'string', default: process.platform },
    arch: { type: 'string', default: process.arch },
    from: { type: 'string', default: join(root, 'out') },
    artifacts: { type: 'string', default: join(root, 'artifacts') },
    cache: { type: 'string' },
    offline: { type: 'boolean', default: false }
  }
})
const { platform, arch } = args
const source = resolve(args.from)
const output = resolve(args.artifacts)
const electronCache = args.cache ? resolve(args.cache) : undefined
const npmCache =
  process.env.npm_config_cache ||
  (process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA, 'npm-cache')
    : join(homedir(), '.npm'))
const packageCache = join(electronCache || npmCache, 'aibo-npm')
const target = platform + '-' + arch
const run = promisify(execFile)
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const writeJSON = (file, data) => writeFile(file, JSON.stringify(data, null, 2) + '\n')
const pkg = await json(join(root, 'package.json'))
const lock = (await json(join(root, 'package-lock.json'))).packages
const { name, version, description, license, productName, main, type } = pkg
const release = 'Aibo-' + version + '-' + target
const manifestName = 'aibo-package.json'

function check(ok, message) {
  if (!ok) throw new Error(message)
}

check(
  ['win32', 'linux', 'darwin'].includes(platform) && ['x64', 'arm64'].includes(arch),
  'Unsupported desktop target: ' + target
)
check(platform !== 'darwin' || process.platform === 'darwin', 'Build the macOS bundle on macOS.')
check(
  productName === 'Aibo' && main === 'out/main/index.cjs' && /^\d+\.\d+\.\d+$/.test(version),
  'Unexpected app identity or version.'
)
const canvasTarget = target + { win32: '-msvc', linux: '-gnu', darwin: '' }[platform]
const nativeName = '@napi-rs/canvas-' + canvasTarget

async function digest(file, algorithm = 'sha256') {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function* files(folder, sub = '') {
  for (const item of (await readdir(join(folder, sub))).sort()) {
    const path = sub ? sub + '/' + item : item
    const stats = await lstat(join(folder, path))
    if (stats.isDirectory()) yield* files(folder, path)
    else yield { path, stats }
  }
}

const required = [
  'main/index.cjs',
  'main/workroom-office.cjs',
  'main/connector-schema.cjs',
  'preload/index.cjs',
  'renderer/app.js',
  'renderer/app.css',
  'renderer/index.html',
  'renderer/capture.worklet.js',
  'renderer/aibo.png',
  'renderer/aibo.ico',
  'modules.json',
  'THIRD-PARTY.txt'
]

// Package only known production outputs, even if an earlier build left extra files.
async function copyBuild(app) {
  const pending = new Set(required)
  check((await lstat(source)).isDirectory(), 'Expected a build directory.')
  const child = relative(source, output)
  check(
    isAbsolute(child) || /^\.\.(?:[\\/]|$)/.test(child),
    'Place artifacts outside the build directory.'
  )
  for await (const { path, stats } of files(source)) {
    const asset =
      /^renderer\/(?:chunks\/[\w-][\w.-]*\.(?:js|css)|media\/[\w-][\w.-]*\.(?:woff2?|svg))$/.test(
        path
      )
    check(
      stats.isFile() && stats.nlink === 1 && stats.size && (pending.delete(path) || asset),
      'Unexpected build output: ' + path
    )
    const dest = join(app, 'out', path)
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(join(source, path), dest)
    if (/\.(?:c?js|css)$/.test(path)) {
      check(
        !/sourceMappingURL\s*=\s*data:/.test(await readFile(dest, 'utf8')),
        'Dev source map in ' + path
      )
    }
  }
  check(pending.size === 0, 'Missing production files: ' + [...pending].join(', '))
  const modules = await json(join(app, 'out/modules.json'))
  check(
    Array.isArray(modules) &&
      modules.every(
        (p) => typeof p === 'string' && !/^(?:[A-Za-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(p)
      ),
    'Invalid module paths.'
  )
  await copyFile(join(root, 'LICENSE'), join(app, 'LICENSE'))
  await copyFile(join(root, 'NOTICE.md'), join(app, 'NOTICE.md'))
  await writeJSON(join(app, 'package.json'), {
    name,
    productName,
    version,
    description,
    license,
    main,
    type
  })
}

// Use integrity-pinned npm archives, never a copy of the developer's node_modules.
// This also selects the target binary when building Windows on a Linux machine.
async function archiveFor(moduleName) {
  const record = lock['node_modules/' + moduleName]
  const expected =
    moduleName === nativeName
      ? lock['node_modules/@napi-rs/canvas'].optionalDependencies[nativeName]
      : pkg.dependencies[moduleName] || pkg.devDependencies[moduleName]
  check(
    record?.version === expected && /^\d+\.\d+\.\d+$/.test(expected),
    'Unpinned module: ' + moduleName
  )
  const url =
    'https://registry.npmjs.org/' +
    moduleName +
    '/-/' +
    basename(moduleName) +
    '-' +
    expected +
    '.tgz'
  check(
    record.resolved === url && /^sha512-[A-Za-z0-9+/]{86}==$/.test(record.integrity),
    'Unexpected npm source: ' + moduleName
  )
  const hash = Buffer.from(record.integrity.slice(7), 'base64').toString('hex')
  const local = join(
    npmCache,
    '_cacache',
    'content-v2',
    'sha512',
    hash.slice(0, 2),
    hash.slice(2, 4),
    hash.slice(4)
  )
  const cached = join(packageCache, hash + '.tgz')
  const candidate = existsSync(cached)
    ? cached
    : !electronCache && existsSync(local)
      ? local
      : undefined
  if (candidate) {
    check(
      (await lstat(candidate)).isFile() && (await digest(candidate, 'sha512')) === hash,
      'Cached npm integrity mismatch: ' + moduleName
    )
    return candidate
  }
  await mkdir(packageCache, { recursive: true })
  const dir = await mkdtemp(join(packageCache, '.fetch-'))
  try {
    const file = join(dir, 'package.tgz')
    if (existsSync(local)) {
      check((await lstat(local)).isFile(), 'Invalid npm cache entry: ' + moduleName)
      await copyFile(local, file)
    } else {
      check(!args.offline, 'Offline cache miss: ' + moduleName)
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120000) })
      check(
        response.ok && response.body,
        'npm download failed: ' + moduleName + ' (' + response.status + ')'
      )
      await pipeline(response.body, createWriteStream(file, { flags: 'wx' }))
    }
    check((await digest(file, 'sha512')) === hash, 'npm integrity mismatch: ' + moduleName)
    await rename(file, cached)
    return cached
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function moduleFiles(moduleName, destination, accept) {
  const file = await archiveFor(moduleName)
  await mkdir(destination, { recursive: true })
  await unpack({
    file,
    cwd: destination,
    strip: 1,
    strict: true,
    noChmod: true,
    preserveOwner: false,
    filter(path, entry) {
      return (
        entry.type === 'File' &&
        path.startsWith('package/') &&
        !path.includes('..') &&
        !path.includes('\\') &&
        (path === 'package/package.json' || path === 'package/LICENSE' || accept(path.slice(8)))
      )
    }
  })
  const metadata = await json(join(destination, 'package.json'))
  check(
    metadata.name === moduleName && metadata.version === lock['node_modules/' + moduleName].version,
    'Bad package metadata: ' + moduleName
  )
  return metadata
}

async function electronFiles(directory, temp) {
  const metadata = await moduleFiles(
    'electron',
    join(temp, 'engine'),
    (p) => p === 'checksums.json'
  )
  const checksums = await json(join(temp, 'engine/checksums.json'))
  const filename = 'electron-v' + metadata.version + '-' + target + '.zip'
  const hash = checksums[filename]
  check(/^[a-f0-9]{64}$/.test(hash), 'Missing Electron checksum: ' + filename)
  const archive = await downloadArtifact({
    artifactName: 'electron',
    platform,
    arch,
    version: metadata.version,
    checksums,
    cacheRoot: electronCache,
    mirrorOptions: {
      async resolveAssetURL(details) {
        check(
          details.version === 'v' + metadata.version,
          'Electron version override is not allowed.'
        )
        return (
          'https://github.com/electron/electron/releases/download/v' +
          metadata.version +
          '/' +
          filename
        )
      }
    },
    downloader: args.offline
      ? {
          async download() {
            throw new Error('Missing or corrupt Electron cache: ' + filename)
          }
        }
      : undefined
  })
  check((await digest(archive)) === hash, 'Electron checksum mismatch.')
  await extract(archive, { dir: directory })
  await rm(join(directory, 'electron.d.ts'), { force: true })
}

async function addRuntime(app) {
  const folder = join(app, 'node_modules')
  const pdf = join(folder, 'pdfjs-dist')
  await moduleFiles(
    'pdfjs-dist',
    pdf,
    (p) =>
      !p.startsWith('standard_fonts/LiberationSans-') &&
      p !== 'standard_fonts/LICENSE_LIBERATION' &&
      /^(?:(?:legacy\/)?(?:build|image_decoders)\/[\w.-]+\.mjs|(?:standard_fonts|cmaps|iccs|wasm)\/[\w.-]+)$/.test(
        p
      )
  )
  for (const file of [
    'legacy/build/pdf.mjs',
    'legacy/build/pdf.worker.mjs',
    'standard_fonts',
    'cmaps',
    'LICENSE'
  ])
    await lstat(join(pdf, file))
  // Use the unmodified SIL OFL 1.1 release instead of PDF.js's older font build.
  const fonts = {
    Regular: '4659bc0c58c5028dd488ec928d41d9265db43d9b669fc14ca8b0832daca7b144',
    Bold: '3973aa5054fb467dd5627245d3dc82e37bf16fe075756156a570455871351582',
    Italic: '830c5fa600505fb4c1a271b4271c53c44bae43f492b2a240d0e98a3a7a380121',
    BoldItalic: 'c80fa7f2ffa0e01d4d8dcd6a6d1e43eda665222d1b4db597dde1174c456006cf'
  }
  for (const [variant, sha256] of Object.entries(fonts)) {
    const file = 'LiberationSans-' + variant + '.ttf'
    const src = join(root, 'notices', 'liberation', file)
    check((await digest(src)) === sha256, 'Mismatched Liberation Sans 2.1.5 font: ' + file)
    await copyFile(src, join(pdf, 'standard_fonts', file))
  }
  await copyFile(
    join(root, 'notices', 'liberation', 'LICENSE.txt'),
    join(pdf, 'standard_fonts', 'LICENSE_LIBERATION')
  )
  const canvas = await moduleFiles('@napi-rs/canvas', join(folder, '@napi-rs/canvas'), (p) =>
    /^[\w.-]+\.js$/.test(p)
  )
  const binding = 'skia.' + canvasTarget + '.node'
  const native = await moduleFiles(
    nativeName,
    join(folder, nativeName),
    (p) => p === binding || p === 'sbom.cdx.json'
  )
  check(
    canvas.version === native.version &&
      native.main === binding &&
      native.os.includes(platform) &&
      native.cpu.includes(arch),
    'Wrong native canvas target.'
  )
  await verifyNativeNotices(
    join(folder, nativeName, 'sbom.cdx.json'),
    join(folder, nativeName, binding)
  )
  const bytes = await readFile(join(folder, nativeName, binding))
  const x64 = arch === 'x64'
  if (platform === 'win32') {
    const pe = bytes.readUInt32LE(60)
    check(
      bytes.readUInt32LE(pe) === 0x4550 && bytes.readUInt16LE(pe + 4) === (x64 ? 0x8664 : 0xaa64),
      'Invalid PE machine.'
    )
  } else if (platform === 'linux') {
    check(
      bytes.readUInt32BE(0) === 0x7f454c46 && bytes.readUInt16LE(18) === (x64 ? 62 : 183),
      'Invalid ELF machine.'
    )
  } else {
    check(
      bytes.readUInt32LE(0) === 0xfeedfacf &&
        bytes.readUInt32LE(4) === (x64 ? 0x01000007 : 0x0100000c),
      'Invalid Mach-O machine.'
    )
  }
}

async function brandWindows(dir, app) {
  const original = join(dir, 'electron.exe')
  const image = ResEdit.NtExecutable.from(await readFile(original), { ignoreCert: true })
  const resources = ResEdit.NtExecutableResource.from(image)
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries)
  const versions = ResEdit.Resource.VersionInfo.fromEntries(resources.entries)
  const icons = ResEdit.Data.IconFile.from(
    await readFile(join(app, 'out/renderer/aibo.ico'))
  ).icons.map((e) => e.data)
  check(
    groups.length && versions.length && icons.length,
    'Windows PE icon or version resources missing.'
  )
  for (const group of groups) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      group.id,
      group.lang,
      icons
    )
  }
  for (const info of versions) {
    info.setFileVersion(version)
    info.setProductVersion(version)
    for (const lang of info.getAllLanguagesForStringValues()) {
      info.setStringValues(lang, {
        FileDescription: productName,
        ProductName: productName,
        InternalName: productName,
        OriginalFilename: 'Aibo.exe',
        CompanyName: 'Aibo contributors',
        FileVersion: version,
        ProductVersion: version,
        LegalCopyright: 'Aibo contributors. Includes Electron and Chromium. See licenses.'
      })
    }
    info.outputToResourceEntries(resources.entries)
  }
  resources.outputResource(image)
  await writeFile(join(dir, 'Aibo.exe'), Buffer.from(image.generate()))
  await rm(original)
  await copyFile(join(root, 'scripts/install-windows.ps1'), join(dir, 'install-windows.ps1'))
}

async function brandMac(dir, temp) {
  const bundle = join(dir, 'Aibo.app')
  const contents = join(bundle, 'Contents')
  const framework = join(contents, 'Frameworks')
  const id = 'io.github.smilish67.aibo'
  async function renameBundle(base, suffix, identifier) {
    const newName = 'Aibo' + suffix
    await rename(join(base, 'MacOS', 'Electron' + suffix), join(base, 'MacOS', newName))
    for (const [key, val] of Object.entries({
      CFBundleExecutable: newName,
      CFBundleName: newName,
      CFBundleDisplayName: newName,
      CFBundleIdentifier: identifier,
      CFBundleVersion: version,
      CFBundleShortVersionString: version,
      ...(suffix ? {} : { CFBundleIconFile: 'aibo.icns' })
    })) {
      const plist = join(base, 'Info.plist')
      const exists = await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist]).then(
        () => true,
        () => false
      )
      await run('/usr/bin/plutil', [exists ? '-replace' : '-insert', key, '-string', val, plist])
    }
  }
  await renameBundle(contents, '', id)
  for (const file of await readdir(framework)) {
    if (!/^Electron Helper(?: \(\w+\))?\.app$/.test(file)) continue
    const suffix = file.slice('Electron'.length, -4)
    const helper = join(framework, 'Aibo' + suffix + '.app')
    await rename(join(framework, file), helper)
    await renameBundle(
      join(helper, 'Contents'),
      suffix,
      id + '.' + suffix.replace(/[ ()]/g, '').toLowerCase()
    )
  }
  const iconSet = join(temp, 'Aibo.iconset')
  await mkdir(iconSet)
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale)
      const name = 'icon_' + size + 'x' + size + (scale === 1 ? '' : '@2x') + '.png'
      await run('/usr/bin/sips', [
        '-z',
        pixels,
        pixels,
        join(contents, 'Resources/app/out/renderer/aibo.png'),
        '--out',
        join(iconSet, name)
      ])
    }
  }
  await run('/usr/bin/iconutil', [
    '-c',
    'icns',
    iconSet,
    '-o',
    join(contents, 'Resources/aibo.icns')
  ])
  await run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', bundle])
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
}

async function writeManifest(dir) {
  const entries = []
  for await (const { path, stats } of files(dir)) {
    if (platform === 'darwin' && stats.isSymbolicLink()) {
      const link = await readlink(join(dir, path))
      check(
        !isAbsolute(link) && !relative(dir, resolve(dir, dirname(path), link)).startsWith('..'),
        'Unexpected link: ' + path
      )
      entries.push({ path, link })
    } else {
      check(stats.isFile(), 'Unexpected package entry: ' + path)
      entries.push({ path, size: stats.size, sha256: await digest(join(dir, path)) })
    }
  }
  await writeJSON(join(dir, manifestName), {
    product: productName,
    version,
    platform,
    arch,
    electron: pkg.devDependencies.electron,
    files: entries
  })
}

async function writeArchive(dir) {
  const archive = dir + '.zip'
  if (platform === 'darwin') {
    await run('/usr/bin/ditto', ['-c', '-k', '--keepParent', '--norsrc', dir, archive])
  } else {
    const zip = new yazl.ZipFile()
    const stream = pipeline(zip.outputStream, createWriteStream(archive, { flags: 'wx' }))
    zip.on('error', (e) => zip.outputStream.destroy(e))
    try {
      for await (const { path, stats } of files(dir)) {
        const mode =
          platform === 'linux' &&
          ['Aibo', 'chrome-sandbox', 'chrome_crashpad_handler'].includes(path)
            ? 0o100755
            : stats.mode
        zip.addFile(join(dir, path), release + '/' + path, {
          mode,
          mtime: new Date('2000-01-01T00:00:00Z'),
          compressionLevel: 6
        })
      }
      zip.end()
    } catch (error) {
      zip.outputStream.destroy(error)
    }
    await stream
  }
  const hash = await digest(archive)
  await writeFile(archive + '.sha256', hash + '  ' + basename(archive) + '\n')
}

// A failed rebuild must not leave a half-written ZIP next to a previous release.
async function publishFiles(temp) {
  const names = [release, release + '.zip', release + '.zip.sha256']
  const previous = names.filter((file) => existsSync(join(output, file)))
  const moved = []
  const installed = []
  let backup
  try {
    if (previous.length) {
      const old = join(output, release)
      check(
        (await lstat(old)).isDirectory() &&
          (await json(join(old, manifestName))).product === 'Aibo',
        'Unknown existing release folder. Choose a fresh --artifacts directory.'
      )
      backup = await mkdtemp(join(output, '.previous-' + release + '-'))
      for (const file of previous) {
        await rename(join(output, file), join(backup, file))
        moved.push(file)
      }
    }
    for (const file of names) {
      await rename(join(temp, file), join(output, file))
      installed.push(file)
    }
  } catch (error) {
    for (const file of installed.reverse()) await rename(join(output, file), join(temp, file))
    for (const file of moved.reverse()) await rename(join(backup, file), join(output, file))
    throw error
  }
  if (backup) console.log('Previous build preserved in ' + backup)
  for (const file of names) console.log(join(output, file))
}

async function build() {
  await mkdir(output, { recursive: true })
  const temp = await mkdtemp(join(output, '.aibo-'))
  const dir = join(temp, release)
  const mac = platform === 'darwin'
  const resources = join(dir, mac ? 'Aibo.app/Contents/Resources' : 'resources')
  const app = join(resources, 'app')
  try {
    console.log('Checking Aibo ' + version + ' for ' + target)
    await copyBuild(join(temp, 'app'))
    await electronFiles(dir, temp)
    if (mac) await rename(join(dir, 'Electron.app'), join(dir, 'Aibo.app'))
    await rm(join(resources, 'default_app.asar'))
    await rename(join(temp, 'app'), app)
    await addRuntime(app)
    if (platform === 'win32') await brandWindows(dir, app)
    else if (mac) await brandMac(dir, temp)
    else await rename(join(dir, 'electron'), join(dir, 'Aibo'))
    await writeManifest(dir)
    await writeArchive(dir)
    await publishFiles(temp)
  } finally {
    await rm(temp, { force: true, recursive: true })
  }
}

await build()
