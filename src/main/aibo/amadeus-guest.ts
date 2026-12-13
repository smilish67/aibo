// The system interpreter inspects code as data. Only an approved host byte may run the installation.
export const amadeusGuest = String.raw`
import hashlib, json, os, re, select, subprocess, sys, time
from pathlib import Path

root = Path(sys.argv[1])
port = int(sys.argv[2])
mode = sys.argv[3]
if not root.is_absolute() or root.resolve(strict=True) != root or root.stat().st_uid != os.getuid():
    sys.exit(1)
os.chdir(root)
interpreter = Path('.venv/bin/python').resolve(strict=True)
python_name = re.fullmatch(r'python(?:3(?:\.\d+)?)?', interpreter.name)
uv = Path.home() / '.local/share/uv/python'
if not python_name or not os.access(interpreter, os.X_OK) or not (
    interpreter.parent in (Path('/usr/bin'), Path('/usr/local/bin'), root / '.venv/bin') or
    (interpreter.is_relative_to(uv) and interpreter.parent.name == 'bin')
):
    sys.exit(1)

def digest(p):
    if not p.is_file() or p.is_symlink() or p.resolve() != root / p:
        sys.exit(1)
    s = p.stat()
    if (not s.st_size and p.name != '__init__.py') or s.st_size > (64 if p == interpreter else 8) * 1024 * 1024:
        sys.exit(1)
    with p.open('rb') as f:
        data = f.read(s.st_size + 1)
        after = os.fstat(f.fileno())
    if len(data) != s.st_size or not os.path.samestat(s, after) or s.st_mtime_ns != after.st_mtime_ns:
        sys.exit(1)
    return hashlib.sha256(data).hexdigest()

def snapshot():
    if Path('.venv/bin/python').resolve(strict=True) != interpreter:
        sys.exit(1)
    files = {interpreter, Path('.venv/pyvenv.cfg'), Path('server.py'), Path('assistant.py'),
             Path('static/float.html'), Path('static/app.js'), Path('static/float.js')}
    for directory, pattern in [('.', '*.py'), ('secretary', '*.py'), ('static', '*.js'),
                               ('static/vendor', '*.js'), ('static/performer/runtime', '*.js')]:
        for p in Path(directory).glob(pattern):
            if len(files) >= 512 or p.is_symlink():
                sys.exit(1)
            if p.stat().st_size or p.name == '__init__.py':
                files.add(p)
    return {str(p): digest(p) for p in sorted(files)}

hashes = snapshot()
proof = {
    'digest': hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest(),
    'page': hashes['static/float.html'], 'app': hashes['static/app.js'], 'floating': hashes['static/float.js']
}
if mode == 'inspect':
    print(json.dumps(proof), flush=True)
    sys.exit(0)

def listener():
    address = f'0100007F:{port:04X}'
    with open('/proc/net/tcp') as tcp:
        return [row[9] for row in map(str.split, tcp) if len(row)>9 and row[1]==address and row[3]=='0A']

def leased_by():
    lease = Path('data/schedule.assignments.lock')
    if lease.is_symlink() or lease.resolve() != root / lease:
        sys.exit(1)
    if not lease.exists():
        return None
    s = lease.stat()
    device = f'{os.major(s.st_dev):02x}:{os.minor(s.st_dev):02x}:{s.st_ino}'
    with open('/proc/locks') as locks:
        holders = [int(row[4]) for row in map(str.split,locks) if len(row)>5 and row[5]==device
                   and row[1:4]==['FLOCK','ADVISORY','WRITE']]
    if len(holders)>1:
        sys.exit(1)
    return holders[0] if holders else None

def is_local_server(pid, inode):
    base = Path('/proc') / str(pid)
    if pid <= 1 or base.stat().st_uid != os.getuid() or (base/'cwd').resolve() != root:
        return False
    if (base/'exe').resolve() != interpreter:
        return False
    with (base/'cmdline').open('rb') as cmd:
        argv = cmd.read(8192).rstrip(b'\0').split(b'\0')
    if len(argv)<2 or Path(os.fsdecode(argv[0])).resolve() != interpreter:
        return False
    args = [a for a in argv[1:] if a != b'-u']
    if args not in ([b'server.py'], [b'server.py', b'--desktop']):
        return False
    for fd in (base/'fd').iterdir():
        try:
            if os.readlink(fd) == f'socket:[{inode}]':
                return True
        except FileNotFoundError:
            pass
    return False

# Match the actual queue lease and listener, not a JSON response on a fixed port.
deadline = time.monotonic() + 5
while True:
    sockets, pid = listener(), leased_by()
    if not sockets and not pid:
        proof['mode'] = 'owned'
        break
    if len(sockets)==1 and pid and is_local_server(pid, sockets[0]):
        watch = os.pidfd_open(pid)
        if not is_local_server(pid, sockets[0]):
            sys.exit(1)
        proof['mode'] = 'shared'
        break
    if time.monotonic() >= deadline or select.select([0], [], [], 0.25)[0]:
        print('busy', flush=True)
        sys.exit(1)

print(json.dumps(proof), flush=True)
if mode != 'connect' or os.read(0, 1) != b'G' or hashes != snapshot():
    sys.exit(0)
if proof['mode'] == 'shared':
    select.select([0, watch], [], [])
    sys.exit(0)
# The original launcher owns upgrades. Opening this window must not replace any service.
os.environ.update(KURISU_PORT=str(port), KURISU_DESKTOP_PIPE='1')
os.environ.pop('KURISU_DATA_DIR', None)
# An EOF also retires a server started here if the desktop exits without sending Q.
server = subprocess.Popen(['.venv/bin/python', '-u', 'server.py'], stdin=subprocess.PIPE)
try:
    while server.poll() is None:
        if select.select([0], [], [], 0.5)[0]:
            break
finally:
    if server.poll() is None:
        try:
            server.communicate(b'Q\n', timeout=6)
        except subprocess.TimeoutExpired:
            server.terminate()
            try:
                server.wait(timeout=2)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()
sys.exit(server.returncode)
`
