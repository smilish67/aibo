// A fixed, isolated pipe process. The only runtime-loaded code is the approved local installation.
// Never interpolate a path, prompt, or microphone data into this program.
export const voiceWorker = String.raw`
import os, sys, signal, tempfile, json, base64, hashlib, importlib.util, ctypes
from pathlib import Path

IN_LIMIT = 1_300_000
OUT_LIMIT = 8 * 1024 * 1024

def load_voice(hashes, interpreter):
    with open("/proc/self/exe", "rb") as binary:
        digest = hashlib.sha256()
        while block := binary.read(256 * 1024):
            digest.update(block)
        if digest.hexdigest() != interpreter:
            raise ValueError()
    root = Path(sys.executable).parents[2]
    if not root.is_absolute() or root.resolve() != root:
        raise ValueError()
    modules = {
        "secretary": "secretary/__init__.py",
        "secretary.tools": "secretary/tools.py",
        "voice_asr": "voice_asr.py",
        "voice_speaker": "voice_speaker.py",
        "voice": "voice.py"
    }
    sources = {}
    for name in [*modules.values(), ".venv/pyvenv.cfg"]:
        target = root / name
        if target.resolve() != target or not target.is_file():
            raise ValueError()
        with target.open("rb") as file:
            data = file.read(2 * 1024 * 1024 + 1)
        if len(data) > 2 * 1024 * 1024 or hashlib.sha256(data).hexdigest() != hashes[name]:
            raise ValueError()
        sources[name] = data
    # -I -S leaves the working directory, user site, .pth and sitecustomize off the import path.
    version = "python%d.%d" % sys.version_info[:2]
    sys.path.append(str(root / ".venv/lib" / version / "site-packages"))
    for key, name in modules.items():
        target = str(root / name)
        spec = importlib.util.spec_from_file_location(key, target)
        module = importlib.util.module_from_spec(spec)
        sys.modules[key] = module
        # Execute the verified bytes. Do not import a stale bytecode cache from the workspace.
        exec(compile(sources[name], target, "exec"), module.__dict__)
    return sys.modules["voice"]

def serve(source):
    output = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)   # library diagnostics must never become part of a reply
    voice = None
    while True:
        line = source.readline(IN_LIMIT)
        if not line or not line.endswith(b"\n"):
            break
        request = json.loads(line)
        if voice is None:
            if request["op"] != "prepare":
                break
            voice = load_voice(request["hashes"], request["interpreter"])
            output.write(json.dumps({"ready": True, "id": request["id"]}).encode("ascii") + b"\n")
            output.flush()
            del line, request
            continue
        lang = request["language"]
        if request["op"] == "hear" and lang in ("auto", "ko", "ja", "en"):
            audio = base64.b64decode(request["wav"], validate=True)
            if not 44 < len(audio) <= 960044:
                break
            text, _ = voice.recognize(audio, lang, "cpu")
            if not isinstance(text, str) or len(text) > 4096:
                break
            result = {"text": text}
            del audio, text
        elif request["op"] == "speak" and lang in ("ja", "en"):
            text = request["text"]
            if not isinstance(text, str) or not 0 < len(text) <= 1400:
                break
            data = voice.synthesize(text, lang)
            if not 44 < len(data) <= OUT_LIMIT:
                break
            result = {"wav": base64.b64encode(data).decode("ascii")}
            del data, text
        else:
            break
        result["id"] = request["id"]
        output.write(json.dumps(result, separators=(",", ":")).encode("ascii") + b"\n")
        output.flush()
        del line, result, request

def end(*_):
    raise SystemExit()

# A separate pipe owner can still observe EOF while native inference blocks Python.
# All descendants belong to this worker's private process group.
def supervise():
    parent = os.getpid()
    rx, tx = os.pipe()
    child = os.fork()
    if child == 0:
        try:
            os.close(tx)
            os.setsid()
            libc = ctypes.CDLL(None)
            if libc.prctl(1, signal.SIGKILL, 0, 0, 0) or os.getppid() != parent:
                os._exit(1)
            os.dup2(rx, 0)
            os.close(rx)
            serve(sys.stdin.buffer)
        except BaseException:
            os._exit(1)
        os._exit(0)
    os.close(rx)
    os.close(1)
    try:
        signal.signal(signal.SIGCHLD, end)
        signal.signal(signal.SIGALRM, end)
        signal.signal(signal.SIGTERM, end)
        with os.fdopen(tx, "wb") as sink:
            while True:
                signal.alarm(180)
                line = sys.stdin.buffer.readline(IN_LIMIT)
                if not line or not line.endswith(b"\n"):
                    break
                sink.write(line)
                sink.flush()
                del line
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGCHLD, signal.SIG_DFL)
        try:
            if os.getpgid(child) == child:
                os.killpg(child, signal.SIGKILL)
            else:
                os.kill(child, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.waitpid(child, 0)

os.environ.clear()
with tempfile.TemporaryDirectory(prefix="aibo-voice-", dir="/tmp") as folder:
    os.chdir(folder)
    os.environ.update({
        "LANG":"C.UTF-8", "PATH":"/usr/bin:/bin:/usr/lib/wsl/lib", "HOME":folder,
        "TMPDIR":folder, "XDG_CACHE_HOME":folder, "HF_HUB_OFFLINE":"1",
        "TRANSFORMERS_OFFLINE":"1", "HF_HUB_DISABLE_TELEMETRY":"1",
        "HF_DATASETS_OFFLINE":"1", "DO_NOT_TRACK":"1", "PIP_NO_INDEX":"1",
        "TOKENIZERS_PARALLELISM":"false", "CUDA_CACHE_DISABLE":"1"
    })
    try:
        supervise()
    finally:
        os.chdir("/")
`
