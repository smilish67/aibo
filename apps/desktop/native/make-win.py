"""Create an unsigned portable Aibo bundle from the official Electron archive."""
import hashlib
import json
import shutil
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
FILES = ('main.cjs', 'orca.cjs', 'policy.cjs', 'ORCA-LICENSE.txt')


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


def build():
    OUT.mkdir(exist_ok=True)
    target = OUT / f'Aibo-{PACKAGE["version"]}-win32-x64.zip'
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
                add('Aibo.exe' if path == 'electron.exe' else path, source.read(path))
        for path in FILES:
            add(APP + path, (HERE / path).read_text(encoding='utf-8').encode())
        add(APP + 'package.json', json.dumps(manifest).encode())
        add('START-KO.txt', (HERE / 'START-KO.txt').read_text(encoding='utf-8').encode('utf-8-sig'))
        add('LICENSE-Aibo.txt', (HERE.parents[2] / 'LICENSE').read_text(encoding='utf-8').encode())

    with zipfile.ZipFile(temporary) as bundle:
        required = {'Aibo.exe', 'LICENSE', 'LICENSES.chromium.html', 'LICENSE-Aibo.txt',
                    APP + 'package.json', *(APP + path for path in FILES)}
        if not required.issubset(bundle.namelist()) or bundle.testzip() is not None:
            raise SystemExit('Portable archive failed validation')
    temporary.replace(target)
    checksum = f'{sha256(target)}  {target.name}'
    target.with_suffix('.zip.sha256').write_bytes((checksum + '\n').encode('ascii'))
    print(checksum)


if __name__ == '__main__':
    build()
