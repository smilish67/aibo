"""Private, CPU-only Piper child. Run with -I -S. Audio travels only over pipes."""
from pathlib import Path
import json
import sys

if not sys.flags.isolated or not sys.flags.no_site:
    raise SystemExit(2)

# The parent supplies the private directory populated from piper-win.txt.
# Do not add a model directory or the user's working directory to sys.path.
sys.path.insert(0, sys.argv[1])
import numpy as np
import onnxruntime as ort
from piper_tts import PiperVoice, SynthesisConfig, PiperConfig

if len(sys.argv) == 2:
    raise SystemExit(0)

root = Path(sys.argv[2])
data = json.loads((root / "voice.onnx.json").read_text(encoding="utf-8-sig"))
config = PiperConfig.from_dict(data)
if data.get("phoneme_type", "espeak") not in ("espeak", "text"):
    raise SystemExit(3)
if not 8000 <= config.sample_rate <= 48000 or config.num_speakers < 1:
    raise SystemExit(4)

# Supply bytes, never a path for external tensor files. Do not download
# optional language packs, scan the user's files, or request a GPU context.
ort.disable_telemetry_events()
options = ort.SessionOptions()
options.intra_op_num_threads = 2
options.inter_op_num_threads = 1
model = ort.InferenceSession(
    (root / "voice.onnx").read_bytes(), sess_options=options, providers=["CPUExecutionProvider"]
)
voice = PiperVoice(model, config, use_tashkeel=False)
if not {"input", "input_lengths", "scales"}.issubset(t.name for t in model.get_inputs()):
    raise SystemExit(5)
if len(sys.argv) == 3:
    raise SystemExit(0)

request = json.loads(sys.stdin.buffer.read(32769))
pitch = 2 ** (request["pitch"] / 12)
speaker = request.get("speaker", 0)
if not 0 <= speaker < config.num_speakers:
    raise SystemExit(6)
settings = SynthesisConfig(
    speaker_id=speaker,
    length_scale=max(0.1, min(6, (config.length_scale or 1) * pitch / request["speed"])),
)
duration = 0
for chunk in voice.synthesize(request["text"], settings):
    signal = chunk.audio_float_array.reshape(-1)
    if not len(signal):
        continue
    size = max(1, round(len(signal) * 22050 / (pitch * chunk.sample_rate)))
    duration += size
    if duration > 22050 * 120 or not np.isfinite(signal).all():
        raise SystemExit(7)
    scaled = np.interp(np.linspace(0, len(signal)-1, size), np.arange(len(signal)), signal)
    sys.stdout.buffer.write((np.clip(scaled, -1, 1) * 32767).astype("<i2").tobytes())

if not duration:
    raise SystemExit(8)
