#!/usr/bin/env python3
"""
Qwen3-ASR sidecar for pi's voice-input extension.

Long-lived process so the model loads once per pi session instead of once per
utterance. Loading takes 2-3s and the first inference pays another 1-3s of MLX
graph compilation, which would otherwise land on whatever you said first.

This exists because Qwen3-ASR understands Chinese — 30 languages and 22 Chinese
dialects, mixed-language audio included — where the whisper models pi-voice
falls back to need to be told which language to expect.

Protocol: newline-delimited JSON on stdin, one JSON line per reply on stdout.

  -> {"cmd": "warmup"}                        <- {"ok": true, "ready": true, "load_ms": 2100, "warm_ms": 1800}
  -> {"id": 1, "audio": "/tmp/a.wav"}         <- {"id": 1, "ok": true, "text": "你好", "language": "Chinese", "ms": 620}
  -> {"id": 2, "audio": "/tmp/b.wav", "language": "English"}

`language` is optional and normally omitted: the model detects it per utterance,
which is the only setting that works when someone mixes languages mid-sentence.
Naming a language makes it *less* accurate on code-switched audio, so the
extension only sends one when PI_VOICE_LANG is set explicitly.

Audio must be 16 kHz mono (what the extension records); the frontend matches the
model's Whisper-style log-mel exactly, so no other resampling is needed.

Exits on stdin EOF, so killing pi never leaves an orphan behind.
"""

import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.environ.get("QWEN_MODEL_DIR", os.path.join(HERE, "models", "Qwen3-ASR-0.6B-bf16"))


def reply(payload):
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def load():
    from qwen3_asr_mlx import Qwen3ASR

    started = time.time()
    model = Qwen3ASR.from_pretrained(MODEL_DIR)
    load_ms = int((time.time() - started) * 1000)
    # The first inference compiles the MLX graph (~1-3s). Do it here, on silence,
    # so the first thing you actually say is not the thing that pays for it.
    started = time.time()
    model.warm_up()
    warm_ms = int((time.time() - started) * 1000)
    return model, load_ms, warm_ms


def main():
    model = None
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            reply({"ok": False, "err": "bad json"})
            continue

        command = request.get("cmd")
        if command == "warmup":
            try:
                if model is None:
                    model, load_ms, warm_ms = load()
                    reply({"ok": True, "ready": True, "load_ms": load_ms, "warm_ms": warm_ms})
                else:
                    reply({"ok": True, "ready": True, "load_ms": 0, "warm_ms": 0})
            except Exception as error:  # noqa: BLE001 - reported, not raised
                reply({"ok": False, "fatal": f"{type(error).__name__}: {error}"})
            continue

        audio = request.get("audio")
        request_id = request.get("id")
        if not audio:
            reply({"id": request_id, "ok": False, "err": "no audio path"})
            continue

        try:
            if model is None:
                model = load()[0]
            started = time.time()
            result = model.transcribe(audio, language=request.get("language"))
            reply(
                {
                    "id": request_id,
                    "ok": True,
                    "text": result.text,
                    "language": result.language,
                    "seconds": round(float(result.duration), 2),
                    "ms": int((time.time() - started) * 1000),
                }
            )
        except FileNotFoundError:
            reply({"id": request_id, "ok": False, "err": f"no such file: {audio}"})
        except Exception as error:  # noqa: BLE001 - one bad clip must not kill the session
            reply({"id": request_id, "ok": False, "err": f"{type(error).__name__}: {error}"})


if __name__ == "__main__":
    main()
