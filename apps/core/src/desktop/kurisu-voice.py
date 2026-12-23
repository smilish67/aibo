"""Serve an installed Amadeus voice (voice.py) with the Aibo voice protocol.

Run it with that installation's own Python:
    <amadeus>/.venv/bin/python kurisu-voice.py --engine <amadeus> --port 0

The engine folder is only read. The first output line is {"port": N}. The
process ends when its parent closes stdin, so no GPU memory outlives Aibo.
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import os
import re
import sys
import threading
import wave
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VOICE = "Kurisu"
HEARD = ("ko", "ja", "en", "auto")
FRAME_MS = 40
MAX_BODY = 12 * 1024 * 1024
voice = None
token = ""


def language_of(text):
    """The engine speaks Japanese and English. Kana or kanji decides."""
    if re.search(r"[\uac00-\ud7a3]", text):
        return None
    return "ja" if re.search(r"[\u3040-\u30ff\u3400-\u9fff]", text) else "en"


def heard(language):
    """What the recognition can be told to expect. It finds out about any other language itself."""
    return language if language in HEARD else "auto"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def reply(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        # A web page cannot use this port: it knows neither the token nor may
        # it send a request without an Origin.
        return not self.headers.get("Origin") and self.headers.get("Authorization") == "Bearer " + token

    def do_GET(self):
        if not self.allowed():
            return self.reply(401, {})
        if self.path != "/health":
            return self.reply(404, {})
        state = voice.status()
        self.reply(200, {
            "ready": state["tts"] and state["asr"], "stt": {"ready": state["asr"]},
            "tts": {"ready": state["tts"], "loaded": state["tts_loaded"]},
            "voices": [VOICE] if state["tts"] else [], "languages": ["ja", "en"],
        })

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not self.allowed() or not 0 <= length <= MAX_BODY:
            self.close_connection = True
            return self.reply(401 if length <= MAX_BODY else 413, {})
        body = self.rfile.read(length)
        try:
            if self.path == "/prepare":
                wanted = json.loads(body or b"{}")
                if wanted.get("speech"):
                    voice.prepare_speech("ja")
                voice.prepare_recognition(heard(wanted.get("language")), "auto")
                return self.reply(200, {})
            if self.path.split("?")[0] == "/transcribe":
                return self.transcribe(body)
            if self.path == "/speak":
                return self.speak(json.loads(body))
            self.reply(404, {})
        except (ValueError, KeyError, TypeError):
            self.reply(400, {"code": "invalid_input"})
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception as exc:  # noqa: BLE001 - never echo speech in an error
            print("voice error:", type(exc).__name__, file=sys.stderr, flush=True)
            self.close_connection = True
            self.reply(503, {"code": "voice_unavailable"})

    def transcribe(self, body):
        message = BytesParser(policy=HTTP).parsebytes(
            b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + body)
        fields = {part.get_param("name", header="content-disposition"): part.get_payload(decode=True)
                  for part in message.iter_parts()}
        text, _ = voice.recognize(fields["file"], heard((fields.get("language") or b"").decode()), "auto")
        self.reply(200, {"text": text})

    def speak(self, data):
        text, session = data["text"].strip(), data["sessionId"]
        language = language_of(text)
        if not text or len(text) > 2048 or language is None:
            raise ValueError
        gone = threading.Event()
        chunks = voice.synthesize_chunks(text, language, cancelled=gone.is_set)
        try:
            first = next(chunks, None)
            if first is None:
                return self.reply(503, {"code": "voice_unavailable"})
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            seq = frames = 0
            caption, chunk = text, first
            while chunk:
                self.line({"type": "voice:audio", "sessionId": session, "seq": seq, "format": "wav",
                           "data": base64.b64encode(chunk).decode()})
                seq += 1
                for rms in loudness(chunk):
                    self.line({"type": "voice:frame", "sessionId": session, "seq": frames,
                               "tsMs": frames * FRAME_MS, "rms": rms, "viseme": "AA" if rms else "SIL",
                               "emotion": data.get("emotion") or "neutral", "captionDelta": caption})
                    frames, caption = frames + 1, ""
                self.wfile.flush()
                chunk = next(chunks, None)
        except OSError:
            gone.set()
        finally:
            chunks.close()

    def line(self, data):
        self.wfile.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode() + b"\n")


def loudness(chunk):
    import numpy as np

    with wave.open(io.BytesIO(chunk), "rb") as recording:
        hop = recording.getframerate() * FRAME_MS // 1000
        samples = np.frombuffer(recording.readframes(recording.getnframes()), "<i2").astype(np.float32) / 32768
    for start in range(0, len(samples), hop):
        raw = float(np.sqrt(np.mean(samples[start:start + hop] ** 2)))
        yield 0.0 if raw < 0.008 else round(min(1.0, raw * 3.2), 4)


def main():
    global voice, token
    args = argparse.ArgumentParser()
    args.add_argument("--engine", type=Path, required=True)
    args.add_argument("--port", type=int, default=0)
    options = args.parse_args()
    token = sys.stdin.readline().strip()
    if len(token) < 32:
        raise SystemExit("missing token")
    sys.dont_write_bytecode = True
    # Libraries print to stdout. Keep that channel for the port line alone.
    channel, sys.stdout = sys.stdout, sys.stderr
    os.chdir(options.engine)
    sys.path.insert(0, str(options.engine))
    import voice as engine
    voice = engine
    server = ThreadingHTTPServer(("127.0.0.1", options.port), Handler)
    server.daemon_threads = True

    def follow_parent():
        while sys.stdin.readline():
            pass
        os._exit(0)

    threading.Thread(target=follow_parent, daemon=True).start()
    channel.write(json.dumps({"port": server.server_port}) + "\n")
    channel.flush()
    server.serve_forever()


if __name__ == "__main__":
    main()
