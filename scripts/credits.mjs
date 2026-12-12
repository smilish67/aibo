import { nativeNotices } from './native-notices.mjs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const text = async (path) => (await readFile(path, 'utf8')).replace(/\r\n/g, '\n').trimEnd()
const title = (name) => '\n\n' + '='.repeat(76) + '\n' + name + '\n' + '='.repeat(76) + '\n\n'
export async function writeCredits(inputs) {
  const paths = new Set([
    'node_modules/electron',
    'node_modules/pdfjs-dist',
    'node_modules/@napi-rs/canvas'
  ])
  for (const file of inputs) {
    if (!file.startsWith('node_modules/')) continue
    const dep = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)
    if (!dep) throw Error('Unrecognized dependency ' + file)
    paths.add(dep[1])
  }
  let notices = 'Aibo Desktop\nSource and notices: https://github.com/smilish67/aibo\n'
  notices +=
    title('Aibo and Orca (https://github.com/stablyai/orca, v1.4.304)') + (await text('LICENSE'))
  notices +=
    '\n\nThe packaged Electron distribution also provides LICENSE and LICENSES.chromium.html.\n'
  notices +=
    'The platform-specific @napi-rs/canvas binding includes additional licensed components.\n'
  notices += 'User-installed runtimes, model files, voices and external executables are separate.\n'
  for (const root of [...paths].sort()) {
    const pkg = JSON.parse(await text(join(root, 'package.json')))
    notices += title(pkg.name + ' ' + pkg.version + ' · ' + pkg.license)
    const files = (await readdir(root))
      .filter((x) => /^(?:licen[cs]e|notice|copying)(?:[.-].*)?$/i.test(x))
      .sort()
    if (files.length) {
      for (const file of files) notices += (await text(join(root, file))) + '\n'
    } else if (pkg.name === '@cfworker/json-schema' && pkg.license === 'MIT') {
      notices +=
        'https://github.com/cfworker/cfworker/blob/3c661d813ada092c83a8df278e1c07132fd91e95/LICENSE.md\n' +
        (await text('notices/cfworker-LICENSE.txt'))
    } else if (pkg.name === '@nodable/entities') {
      // The package metadata specifies MIT but the archive omits the project LICENSE.
      notices +=
        'https://github.com/nodable/val-parsers\n' + (await text('notices/nodable-LICENSE.txt'))
    } else if (pkg.name === 'diff3') {
      for (const name of ['diff3.js', 'onp.js']) {
        const header = (await text(join(root, name))).split(/\n\s*\n/)[0]
        if (!header.includes('Permission is hereby granted')) throw Error('Check diff3 license')
        notices += header + '\n\n'
      }
    } else if (pkg.name === 'clean-git-ref' && pkg.license === 'Apache-2.0') {
      notices +=
        'Eli White · https://github.com/TheSavior/clean-git-ref\n' +
        (await text('node_modules/pdfjs-dist/LICENSE'))
    } else throw Error('No license for ' + pkg.name)
    if (pkg.name === 'pdfjs-dist') {
      for (const part of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
        for (const file of (await readdir(join(root, part)))
          .filter((n) => n.startsWith('LICENSE'))
          .sort()) {
          if (part === 'standard_fonts' && file === 'LICENSE_LIBERATION') {
            notices +=
              title('Aibo PDF preview · Liberation Sans 2.1.5') +
              (await text('notices/liberation/LICENSE.txt'))
            continue
          }
          notices += title('PDF.js ' + part + '/' + file) + (await text(join(root, part, file)))
        }
      }
    }
  }
  notices += title('Native canvas binding and dependencies') + (await nativeNotices())
  await writeFile('out/THIRD-PARTY.txt', notices + '\n')
  console.log('License texts checked · ' + paths.size + ' packages')
}
