// Assemble the source offer at build time only. The web server never reads
// the checkout, credentials, environment variables, Git history or user data.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { join, resolve, posix, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)))
const manifest = 'deploy/source-files.txt'
const approvedRoot = new Set([
  '.dockerignore',
  '.gitattributes',
  '.gitignore',
  '.prettierrc.json',
  'AGENTS.md',
  'CLAUDE.md',
  '.agents/skills/apple-design/LICENSE',
  '.agents/skills/apple-design/SKILL.md',
  '.agents/skills/apple-design/assets/apple-style.css.md',
  '.agents/skills/apple-design/assets/exemplo.html.md',
  '.agents/skills/apple-design/references/code-audit.md',
  '.agents/skills/apple-design/references/cross-platform.md',
  '.agents/skills/apple-design/references/heritage.md',
  '.agents/skills/apple-design/references/hig/liquid-glass.md',
  '.agents/skills/apple-design/references/pt-br-copy.md',
  '.agents/skills/apple-design/references/tokens.md',
  '.agents/skills/apple-design/references/web-build.md',
  'LICENSE',
  'NOTICE.md',
  'README.md',
  'README.ko.md',
  'README.ja.md',
  'README.zh.md',
  'compose.yaml',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'deploy/.env.example',
  'apps/voice-worker/.dockerignore'
])
/** The icons, drawn by scripts/draw-icons.mjs, and the typeface of the interface with its licence. */
const pictures =
  /^apps\/(?:mobile\/public\/icon-\d+\.png|desktop\/native\/icon\.ico|desktop\/public\/PretendardVariable\.woff2)$/
export function eligible(path) {
  if (approvedRoot.has(path) || pictures.test(path)) return true
  if (!/^(apps|deploy|docs|LICENSES|packages|scripts|tests)\/[A-Za-z0-9_@+./-]+$/.test(path))
    return false
  if (
    path
      .split('/')
      .some(
        (v) =>
          !v ||
          v[0] === '.' ||
          /^(data|out|dist|coverage|node_modules|characters-runtime|__pycache__|secrets?)$/i.test(v)
      )
  )
    return false
  if (/cubism|\.model3\.|\.motion3\.|\.exp3\.|\.moc3|\.local\.|\.env\b/i.test(path)) return false
  return /(?:^|\/)LICENSE$|(?:^|[./])Dockerfile(?:\.gpu)?$|\.(?:cjs|mjs|js|css|tsx?|cs|ps1|md|txt|sql|py|sh|json|ya?ml|html|webmanifest|svg)$/.test(
    path
  )
}
/** Screenshots for the front page of the repository. Nothing is built from them. */
const shown = /^docs\/brand\/[A-Za-z0-9.-]+\.(?:png|webp)$/
function checkedFile(name) {
  const file = resolve(root, name)
  const stat = lstatSync(file)
  assert(
    file.startsWith(root + sep) &&
      stat.isFile() &&
      realpathSync(file) === file &&
      stat.size <= 8 * 1024 * 1024,
    'Invalid source input ' + name
  )
  return readFileSync(file)
}
function sourceList(useGit) {
  const files = useGit
    ? execFileSync('git', ['ls-files', '--cached', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
    : checkedFile(manifest).toString().split(/\r?\n/)
  const list = [...new Set([...files.filter((name) => name && !shown.test(name)), manifest])].sort()
  for (const name of list) assert(eligible(name), 'Review this source file before distribution: ' + name)
  for (const name of [
    'LICENSE',
    'NOTICE.md',
    'package-lock.json',
    'deploy/Core.Dockerfile',
    'apps/core/src/main.ts',
    'apps/desktop/src/main.tsx',
    'scripts/source-release.mjs'
  ])
    assert(list.includes(name), 'Missing source ' + name)
  return list
}
const sha = (data) => createHash('sha256').update(data).digest('hex')
const serialized = (files) => files.join('\n') + '\n'

function dependencies(add) {
  const licenses = new Map()
  const index = []
  const lock = JSON.parse(checkedFile('package-lock.json'))
  for (const [path, item] of Object.entries(lock.packages)) {
    if (!path.includes('node_modules/') || item.link || !existsSync(join(root, path, 'package.json')))
      continue
    assert(/^(?:[A-Za-z0-9@_+.-]+\/)*node_modules\/(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+$/.test(path))
    const info = JSON.parse(checkedFile(path + '/package.json'))
    assert.equal(info.version, item.version, 'Run npm ci for ' + path)
    const label = [
      info.name + '@' + item.version,
      item.license || (info.name === '@toeverything/theme' ? 'MPL-2.0' : 'See package'),
      item.resolved
    ]
    for (const file of readdirSync(join(root, path), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      if (
        !file.isFile() ||
        !/^(?:copying|license|licence|notice|copyright|third[-_]?party[-_]?notices)(?:[._-][a-z0-9._-]+)?$/i.test(
          file.name
        )
      )
        continue
      const text = checkedFile(path + '/' + file.name).toString('utf8')
      const key = sha(text).slice(0, 20)
      licenses.set(key, text)
      label.push(key)
    }
    if (info.name.startsWith('@blocksuite/') && label.length === 3) label.push('LICENSES/AFFiNE-MIT.txt')
    index.push(label.join('  '))
  }
  assert(index.length > 50, 'Install locked build dependencies first')
  // The published package omits some TypeScript files from src/. Its source
  // maps contain all five original sources behind the two used entry points.
  const theme = 'node_modules/@toeverything/theme/'
  const paths = []
  for (const mapPath of ['dist/index.js.map', 'dist/v2/index.js.map']) {
    const map = JSON.parse(checkedFile(theme + mapPath))
    map.sources.forEach((file, i) => {
      const clean = posix.join(posix.dirname(mapPath), file)
      assert(
        /^src\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.ts$/.test(clean) &&
          typeof map.sourcesContent[i] === 'string'
      )
      add('THIRD_PARTY/toeverything-theme/' + clean, map.sourcesContent[i])
      paths.push(clean)
    })
  }
  assert.deepEqual(paths.sort(), [
    'src/cursors.ts',
    'src/index.ts',
    'src/utils/object-keys.ts',
    'src/v2/index.ts',
    'src/v2/variables.ts'
  ])
  add('THIRD_PARTY/toeverything-theme/LICENSE', checkedFile(theme + 'LICENSE'))
  add('THIRD_PARTY/toeverything-theme/package.json', checkedFile(theme + 'package.json'))
  return [
    'Build dependencies and included license texts. Some packages are used only at build or test time.',
    ...index,
    ...[...licenses].map(([k, v]) => '\n---------- ' + k + ' ----------\n' + v)
  ].join('\n')
}
// The page about the source, once for every language of the app. The server says which one is shown.
const offers = [
  {
    lang: 'en',
    title: 'Source code and licences',
    content:
      'Here is the complete source of this build, with how to install it, examples of how to deploy it, the list of what it depends on and the copyright notices. You can download it without an account.',
    get: 'Download the source of this version (ZIP)',
    terms:
      'You may change and pass on the whole under the GNU Affero General Public License, version 3. This program comes without any warranty. The copyright and licence of the original apply to each part.',
    notes: 'Copyright and open source notices'
  },
  {
    lang: 'ko',
    title: '소스 코드와 라이선스',
    content:
      '이 빌드의 전체 소스와 설치 방법, 배포 설정 예시, 의존성 목록과 저작권 고지를 담았어요. 회원 가입 없이 내려받을 수 있어요.',
    get: '이 버전의 소스 코드 받기 (ZIP)',
    terms:
      '통합판은 GNU Affero General Public License 버전 3에 따라 수정하거나 재배포할 수 있어요. 이 프로그램은 보증 없이 제공돼요. 각 구성 요소에는 원본의 저작권과 라이선스가 적용돼요.',
    notes: '저작권 및 오픈소스 고지'
  },
  {
    lang: 'ja',
    title: 'ソースコードとライセンス',
    content:
      'このビルドの全ソースと、インストール方法、デプロイ設定の例、依存関係の一覧、著作権表示が入っています。登録なしでダウンロードできます。',
    get: 'このバージョンのソースコードをダウンロード (ZIP)',
    terms:
      '全体は、GNU Affero General Public License バージョン3に従って変更や再配布ができます。このプログラムに保証はありません。各部分には、元の著作権とライセンスが適用されます。',
    notes: '著作権とオープンソースの告知'
  },
  {
    lang: 'zh',
    title: '源代码与许可证',
    content:
      '这里包含此版本的全部源代码、安装方法、部署配置示例、依赖列表和版权声明。无需注册即可下载。',
    get: '下载此版本的源代码 (ZIP)',
    terms:
      '你可以按照 GNU Affero General Public License 第 3 版修改和再分发整个程序。本程序不提供任何担保。各组成部分适用其原有的版权和许可证。',
    notes: '版权与开源声明'
  }
]

async function build() {
  const files = sourceList(existsSync(join(root, '.git')))
  assert.equal(
    sha(checkedFile('deploy/.env.example')),
    'b4b3bc13f4ddbdbdd8d9c0e6050ccb0f9d1fbc98a376c692fd04bb004205126e',
    'Only ship the reviewed example configuration. Put real settings in a private .env file.'
  )
  const paths = serialized(files)
  if (process.argv.includes('--index')) {
    assert(existsSync(join(root, '.git')), 'Generate the manifest in a Git checkout')
    writeFileSync(join(root, manifest), paths)
    return
  }
  if (process.argv.includes('--check')) {
    assert.equal(
      checkedFile(manifest).toString(),
      paths,
      'Review files and regenerate with npm run source:index'
    )
    return
  }
  const dist = join(root, process.argv.includes('--mobile') ? 'apps/mobile/dist' : 'apps/desktop/dist')
  mkdirSync(dist, { recursive: true })
  const { ZipFile } = await import('yazl')
  const zip = new ZipFile()
  const zipPath = join(dist, 'aibo-source.zip')
  const done = pipeline(zip.outputStream, createWriteStream(zipPath))
  function add(name, data) {
    zip.addBuffer(Buffer.from(data), 'aibo/' + name, {
      mtime: new Date('2026-01-01T00:00:00Z'),
      forceDosTimestamp: true,
      mode: name.endsWith('.sh') ? 0o100755 : 0o100644
    })
  }
  for (const f of files) add(f, f === manifest ? paths : checkedFile(f))
  const thirdParty = dependencies(add)
  add('THIRD_PARTY/NOTICES.txt', thirdParty)
  zip.end()
  await done
  const fingerprint = sha(readFileSync(zipPath))
  const text = (file) => checkedFile(file).toString()
  const notices = [
    text('NOTICE.md'),
    ...files.filter((name) => name.startsWith('LICENSES/')).map(text),
    thirdParty
  ].join('\n\n')
  writeFileSync(join(dist, 'notices.txt'), notices)
  writeFileSync(join(dist, 'license.txt'), text('LICENSE'))
  writeFileSync(
    join(dist, 'source.html'),
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Source code and licences · Aibo</title>
<style>
:root{color-scheme:dark;font:16px/1.7 system-ui,sans-serif;background:#0f0f14;color:#f2f2f5}
main{display:none;max-width:45rem;margin:12vh auto;padding:0 24px}
${offers.map(({ lang }) => `html:lang(${lang}) main:lang(${lang})`).join()}{display:block}
main:lang(ko){word-break:keep-all}
h1{font-size:1.6rem} a{color:#8ec5ec;text-underline-offset:4px}p{margin:1.5em 0}
strong{letter-spacing:.02em}code{overflow-wrap:anywhere;color:#9c9ca5;font-size:13px}
</style>
${offers
  .map(
    ({
      lang,
      title,
      content,
      get,
      terms,
      notes
    }) => `<main lang="${lang}"><strong>Aibo</strong><h1>${title}</h1>
<p>${content}</p>
<p><a href="./aibo-source.zip" download><b>${get}</b></a><br><code>SHA-256 ${fingerprint}</code></p>
<p>${terms}</p>
<p><a href="./license.txt" lang="en">GNU AGPL-3.0-only</a>　<a href="./notices.txt">${notes}</a></p>
<p>© 2026 Aibo contributors</p></main>`
  )
  .join('\n')}</html>`
  )
  console.log('Source release', files.length, 'tracked files, SHA-256', fingerprint)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build()
