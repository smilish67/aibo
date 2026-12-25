"""Create an unsigned portable Aibo bundle from the official Electron archive."""
import argparse
import hashlib
import json
import shutil
import struct
import subprocess
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / 'out'
PACKAGE = json.loads((HERE / 'package.json').read_text())
VERSION = PACKAGE['devDependencies']['electron']
ARCHIVE = f'electron-v{VERSION}-win32-x64.zip'
# Pinned independently of the download, from the npm-locked Electron checksums.json.
DIGEST = '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3'
APP = 'resources/app/'
FILES = ('main.cjs', 'orca.cjs', 'policy.cjs', 'words.cjs', 'ORCA-LICENSE.txt')
# How to begin, in every language of the app. English is the one without a mark.
GUIDES = {'en': 'START.txt', 'ko': 'START-KO.txt', 'ja': 'START-JA.txt', 'zh': 'START-ZH.txt'}
PRELOADS = ('desktop-preload.cjs', 'web-preload.cjs', 'terminal-preload.cjs')
# The rest of this folder belongs to the edition with its own Core.
LOCAL = (*sorted(file.name for file in HERE.glob('*.cjs') if file.name not in (*FILES, *PRELOADS)),
         # What Windows compiles and runs itself while Aibo uses a program of the PC.
         *sorted('windows/' + file.name for file in (HERE / 'windows').iterdir()),
         'terminal-theme.json', 'icon.ico')
# The screen of a session without a window, and how it is handed to the next one.
SCREENS = {'headless': 'lib-headless/xterm-headless.js', 'addon-serialize': 'lib/addon-serialize.js',
           'addon-unicode11': 'lib/addon-unicode11.js'}


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def runtime():
    source = OUT / ARCHIVE
    if not source.exists():
        url = f'https://github.com/electron/electron/releases/download/v{VERSION}/{ARCHIVE}'
        partial = source.with_suffix('.download')
        with urllib.request.urlopen(url, timeout=120) as response, partial.open('wb') as stream:
            shutil.copyfileobj(response, stream)
        partial.replace(source)
    if sha256(source) != DIGEST:
        raise SystemExit(f'{ARCHIVE}: SHA-256 mismatch. Check the cached archive in out/.')
    return source


def named(program):
    """Electron's program with the sign and the name of Aibo, as the taskbar and Task Manager show it.

    Everything is written over what is there, never moved. What cannot be found or has no room stops the build.
    """
    data = bytearray(program)
    (header,) = struct.unpack_from('<I', data, 0x3c)
    (count,), (optional,) = struct.unpack_from('<H', data, header + 6), struct.unpack_from('<H', data, header + 20)
    sections = [struct.unpack_from('<8sIIII', data, header + 24 + optional + 40 * i) for i in range(count)]
    _, _, address, _, base = next(s for s in sections if s[0].rstrip(b'\0') == b'.rsrc')
    found = {}

    def walk(offset, path):
        names, ids = struct.unpack_from('<HH', data, base + offset + 12)
        for i in range(names + ids):
            key, target = struct.unpack_from('<II', data, base + offset + 16 + 8 * i)
            if target & 0x80000000:
                walk(target & 0x7fffffff, (*path, key))
            else:
                # Where the entry itself is, where its content is, and how long that is.
                place, size = struct.unpack_from('<II', data, base + target)
                found[path] = (base + target, place - address + base, size)

    walk(0, ())
    icon = (HERE / 'icon.ico').read_bytes()
    pictures = {}
    for i in range(struct.unpack_from('<H', icon, 4)[0]):
        width, *_, size, start = struct.unpack_from('<BBBBHHII', icon, 6 + 16 * i)
        pictures[width] = icon[start:start + size]
    (_, group, _), = (entry for path, entry in found.items() if path[0] == 14)
    for i in range(struct.unpack_from('<H', data, group + 4)[0]):
        line = group + 6 + 14 * i
        width, *_, number = struct.unpack_from('<BBBBHHIH', data, line)
        entry, start, room = found[(3, number)]
        picture = pictures.get(width)
        if picture is None or len(picture) > room:
            raise SystemExit(f'icon.ico has no picture of {width or 256} px that fits. Run scripts/draw-icons.mjs.')
        data[start:start + room] = picture.ljust(room, b'\0')
        struct.pack_into('<I', data, entry + 4, len(picture))
        struct.pack_into('<I', data, line + 8, len(picture))
    (_, start, size), = (entry for path, entry in found.items() if path[0] == 16)
    for key, old, new in (('FileDescription', 'Electron', 'Aibo'), ('ProductName', 'Electron', 'Aibo'),
                          ('InternalName', 'electron.exe', 'Aibo.exe'), ('OriginalFilename', 'electron.exe', 'Aibo.exe')):
        at = data.find((key + '\0').encode('utf-16le'), start, start + size)
        # The value begins at the next whole double word, counted from the start of the block.
        value = start + (at - start + 2 * len(key) + 2 + 3 & ~3)
        was = (old + '\0').encode('utf-16le')
        if at < 0 or data[value:value + len(was)] != was:
            raise SystemExit(f'Unexpected {key} in the Electron program')
        data[value:value + len(was)] = (new + '\0').encode('utf-16le').ljust(len(was), b'\0')
        struct.pack_into('<H', data, at - 4, len(new) + 1)
    return bytes(data)


def add_local(add):
    root = HERE.parents[2]
    dist = root / 'apps/desktop/dist'
    phone = root / 'apps/mobile/dist'
    for name in ('index.html', 'aibo-source.zip', 'notices.txt', 'license.txt', 'source.html'):
        if not (dist / name).is_file():
            raise SystemExit('Build the desktop and source release first.')
    if not (phone / 'sw.js').is_file():
        raise SystemExit('Build the phone app first.')
    # Stage exclusively from the corresponding source offer, not untracked files.
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(dist / 'aibo-source.zip') as src:
        stage = Path(tmp)
        (stage / '.aibo-staging').write_text('local')
        prefixes = ('apps/core/', 'packages/protocol/', 'packages/adapters/', 'packages/words/', 'apps/desktop/native/')
        built = (phone / 'sw.js').stat().st_mtime
        for path in src.namelist():
            name = path.removeprefix('aibo/')
            # It is built on its own, and an old one looks just like a new one.
            if (name.startswith(('apps/mobile/', 'packages/')) and '/test/' not in name
                    and (root / name).stat().st_mtime > built):
                raise SystemExit(f'The phone app is older than {name}. Build it again.')
            if not name.startswith(prefixes) and name not in ('package-lock.json', 'package.json'):
                continue
            if '..' in name.split('/') or '\\' in name or src.read(path) != (root / name).read_bytes():
                raise SystemExit('Stale source release. Rebuild the desktop.')
            if name.startswith('apps/desktop/native/') or '/test/' in name:
                continue
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(src.read(path))
        for name in (*FILES, *LOCAL, *PRELOADS, 'stage.mjs', 'make-win.py', *(f'guide/local.{key}.txt' for key in GUIDES), 'package.json', 'package-lock.json'):
            entry = 'aibo/apps/desktop/native/' + name
            if entry not in src.namelist() or src.read(entry) != (HERE / name).read_bytes():
                raise SystemExit('Index the native sources and rebuild the desktop.')
        subprocess.run(['npm', 'ci', '--omit=dev', '--omit=optional', '--ignore-scripts',
                        '--no-fund', '--no-audit', '--workspace=@aibo/core',
                        '--workspace=@aibo/protocol', '--workspace=@aibo/adapters', '--workspace=@aibo/words'],
                       cwd=stage, check=True)
        subprocess.run(['node', HERE / 'stage.mjs', stage], check=True)
        for folder in ('apps', 'node_modules', 'packages'):
            for file in sorted((stage / folder).rglob('*')):
                if (file.is_symlink() or not file.is_file() or '.bin' in file.parts
                        or file.name == '.package-lock.json'):
                    continue
                if file.suffix == '.node':
                    raise SystemExit('Unexpected native dependency')
                add(APP + file.relative_to(stage).as_posix(), file.read_bytes())
    for file in sorted([*dist.rglob('*'), *phone.rglob('*')]):
        if file.is_file() and not file.is_symlink():
            data = file.read_bytes()
            # Only this private edition lacks a remote runtime. Its UI hint
            # has no effect on the server policy or the window sandbox.
            if file == dist / 'index.html':
                if data.count(b'<html lang="en">') != 1:
                    raise SystemExit('Unexpected desktop entry. Check the local edition marker.')
                data = data.replace(b'<html lang="en">', b'<html lang="en" data-aibo-edition="local">')
            add(APP + file.relative_to(root).as_posix(), data)
    for path in LOCAL:
        add(APP + path, (HERE / path).read_bytes())
    # Electron sandboxed preload scripts cannot import arbitrary local files.
    preload = b'\n'.join(b';(() => {\n'+(HERE / name).read_bytes()+b'\n})();' for name in PRELOADS)
    add(APP + 'preload.cjs', preload)
    # Install from the matching, locked tarball, with no postinstall scripts.
    # Only the Windows x64 PTY runtime is shipped in the Windows application.
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        for name in ('package.json', 'package-lock.json'):
            shutil.copyfile(HERE / name, stage / name)
        subprocess.run(['npm','ci','--omit=dev','--ignore-scripts','--no-fund','--no-audit'],cwd=stage,check=True)
        pty = stage / 'node_modules/node-pty'
        for file in sorted(pty.rglob('*')):
            rel = file.relative_to(pty).as_posix()
            if not file.is_file() or file.is_symlink():
                continue
            if rel.startswith('lib/') and file.name.endswith('.js') and not file.name.endswith('.test.js') or \
                    rel.startswith('prebuilds/win32-x64/') and file.suffix in ('.exe','.node','.dll') or \
                    rel in ('package.json','LICENSE','LICENSE.txt','deps/winpty/LICENSE','ThirdPartyNotices.txt'):
                add(APP + 'node_modules/node-pty/' + rel, file.read_bytes())
        # Two of these three come without the text of the licence that all of xterm.js shares.
        licence = (root / 'node_modules/@xterm/xterm/LICENSE').read_bytes()
        for name, main in SCREENS.items():
            for path in ('package.json', main):
                add(f'{APP}node_modules/@xterm/{name}/{path}', (stage / 'node_modules/@xterm' / name / path).read_bytes())
            add(f'{APP}node_modules/@xterm/{name}/LICENSE', licence)


def build(local):
    OUT.mkdir(exist_ok=True)
    edition = 'Aibo-Local' if local else 'Aibo'
    target = OUT / f'{edition}-{PACKAGE["version"]}-win32-x64.zip'
    temporary = target.with_suffix('.tmp')
    manifest = {key: PACKAGE[key] for key in ('name', 'productName', 'version', 'license', 'main')}
    with zipfile.ZipFile(runtime()) as source, zipfile.ZipFile(temporary, 'w') as bundle:
        def add(path, data):
            # Fixed DOS timestamp, file mode and platform, independent of the checkout.
            info = zipfile.ZipInfo(path)
            info.create_system = 0
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)

        for path in sorted(source.namelist()):
            if path != 'resources/default_app.asar':
                if path == 'electron.exe':
                    add('Aibo.exe', named(source.read(path)))
                else:
                    add(path, source.read(path))
        for path in FILES:
            add(APP + path, (HERE / path).read_text(encoding='utf-8').encode())
        if local:
            add_local(add)
            manifest.update(aiboLocal=True, name='aibo-local-review', productName='AiboLocalReview',
                            license='AGPL-3.0-only')
        add(APP + 'package.json', json.dumps(manifest).encode())
        for key, name in GUIDES.items():
            guide = HERE / f'guide/{"local" if local else "client"}.{key}.txt'
            add(name, guide.read_text(encoding='utf-8').encode('utf-8-sig'))
        add('LICENSE-Aibo.txt', (HERE.parents[2] / 'LICENSE').read_text(encoding='utf-8').encode())

    with zipfile.ZipFile(temporary) as bundle:
        required = {'Aibo.exe', 'LICENSE', 'LICENSES.chromium.html', 'LICENSE-Aibo.txt',
                    APP + 'package.json', *(APP + path for path in FILES)}
        if local:
            required.update(APP + name for name in (
                *LOCAL, 'preload.cjs', 'node_modules/node-pty/prebuilds/win32-x64/conpty.node', 'apps/core/src/main.js', 'apps/core/skills/aibo/SKILL.md', 'node_modules/@aibo/protocol/src/index.js',
                'node_modules/@aibo/words/src/all.js',
                'apps/desktop/dist/index.html', 'apps/desktop/dist/aibo-source.zip',
                'apps/desktop/dist/notices.txt', 'apps/mobile/dist/index.html', 'apps/mobile/dist/sw.js',
                *(f'node_modules/@xterm/{name}/{path}' for name, path in SCREENS.items())))
        if not required.issubset(bundle.namelist()) or bundle.testzip() is not None:
            raise SystemExit('Portable archive failed validation')
    temporary.replace(target)
    checksum = f'{sha256(target)}  {target.name}'
    target.with_suffix('.zip.sha256').write_bytes((checksum + '\n').encode('ascii'))
    print(checksum)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--local', action='store_true', help='include the desktop and a private SQLite Core')
    build(parser.parse_args().local)
