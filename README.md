**English** · [简体中文](README.zh-CN.md)

# pi-voice

Voice for [pi](https://pi.dev): **tap your earbud, talk, and the answer is spoken back.**

A headset tap starts dictation; the reply is read aloud sentence by sentence while it is still streaming. Typed prompts get silent answers, so both modes coexist without a switch. Everything runs on your machine — whisper.cpp for speech to text, Kokoro for text to speech. No API key, no account, no audio leaving the box.

```
tap earbud → "listening" → talk → tap again → transcript sent → reply spoken
```

Hear it — this reply explains how the Spanish chunk detector works, read aloud with one sentence in English, then Spanish, then Mandarin, each sentence switching voice automatically:

<audio controls src="media/trilingual-demo.mp3">Your browser does not support audio; download it below.</audio>

([download the demo](media/trilingual-demo.mp3))

- Dictation without leaving the keyboard: one headset tap, or `Enter` `Enter`.
- Replies read aloud as they stream, in a voice that fits the topic — news, code, or your session default.
- Silence never reaches the model: a mute mic, a stray tap, or a whisper hallucination (`[BLANK_AUDIO]`) is dropped before it costs a call.

## Install

pi installs the extensions from this repo, but not the runtime: ffmpeg, a whisper model and Kokoro come from the setup script, which pi never runs for you.

```bash
pi install git:github.com/zshanhui/pi-voice                 # clones, registers, done
~/.pi/agent/git/github.com/zshanhui/pi-voice/scripts/setup.sh
```

Working on the code? Clone it and install the path instead:

```bash
git clone https://github.com/zshanhui/pi-voice ~/pi-voice
cd ~/pi-voice && ./scripts/setup.sh
pi install ~/pi-voice
```

`pi -e <source>` tries either one for a single run without touching settings; `pi update --extensions` updates an installed one (pin `@v1` or a commit to hold still). Then restart pi, grant your terminal microphone access in System Settings → Privacy & Security → Microphone, and check `/voice-doctor` (backend, model, mic, which tab answers a tap) and `/speak status` (voice, rate, engine). macOS only, and only tested there — see [Limitations](#limitations).

### The setup script

Idempotent, HTTPS-only, and it asks before every large download. It installs ffmpeg, a whisper.cpp binary plus ggml model (skipped when an API key is available), a Kokoro venv with its two model files, then copies the sidecar and cue wavs into place. It exits **1** when something still needs attention, so a bootstrap can detect it.

| command | what it does |
|---|---|
| `./scripts/setup.sh` | guided install of everything missing |
| `./scripts/setup.sh --dry-run` | report present/missing, change nothing |
| `./scripts/setup.sh --yes` | unattended |
| `./scripts/setup.sh --whisper small.en` | install a different whisper model |
| `./scripts/setup.sh --api-only` | no local models, just check for an API key |
| `./scripts/setup.sh --qwen` | add the Chinese-capable Qwen3-ASR backend (~1.6 GB) |

Where things land: `KOKORO_DIR`, `CUES_DIR`, `PI_VOICE_MODELS_DIR`, `PYTHON`.

## Use

| gesture | effect |
|---|---|
| tap headset | start recording, tap again to stop and send (listens for `NextTrack` only: `Pause`/`Play` are what every media app emits, so accepting them started dictation unasked — `PI_VOICE_EARBUD_KEYS` re-adds them) |
| `Enter` `Enter` | start recording from the keyboard (empty editor) |
| `Enter` while recording | accept and insert the transcript into the editor |
| `Escape` while recording | discard the clip |
| `Enter` or `ctrl+shift+s` while it is talking | stop playback (`ctrl+s` is pi's save binding) |
| submit any prompt | stops playback too |

A headset tap sends the transcript straight to the model, since you cannot see an editor — the "listening" cue means *talk now*. Keyboard dictation inserts into the editor, so you can edit before sending.

| command | what it does |
|---|---|
| `/voice` | toggle recording |
| `/voice-doctor` | resolved backend, model, mic, and which tab would answer a tap |
| `/voice-backend [local\|whisper\|api-deepinfra\|auto]` | show or choose the transcriber; persists |
| `/speak [on\|off]` | toggle or set read-aloud |
| `/speak status` | voice, rate, language, engine, stop key |
| `/speak stop` | stop playback now |
| `/speak last` | re-read the previous reply |
| `/speak rate [wpm]` | words per minute, default 200; persists |
| `/speak voice [name]` | list the engine's voices and pick one, or set it directly |
| `/speak zh [name]` | same, for the Mandarin voices |
| `/speak news [name]` | voice for news and briefing replies |
| `/speak tech [name]` | voice for code and engineering replies |
| `/speak uninstall` | print the removal commands |

## Configuration

Everything is environment variables; every one is documented in the header of the extension it belongs to. The handful worth knowing:

| Variable | Default | Meaning |
|---|---|---|
| `PI_VOICE_REPLY_STYLE` | on | instruction appended to dictated prompts asking for a conversational, speakable answer; `0` leaves the reply register alone |
| `PI_VOICE_MIN_DB` | `-40` | silence gate in dBFS — clips quieter than this are never transcribed |
| `PI_VOICE_CUE_DELAY_MS` | `1000` | how long capture runs before "listening" is spoken; raise it on slow devices |
| `PI_VOICE_EARBUD` | on | `0` disables the headset watcher |
| `PI_VOICE_BACKEND` | `auto` | `whisper-cli`, `qwen`, or `api-deepinfra` (needs `PI_VOICE_API_KEY`) |
| `PI_VOICE_LANG` | `en` | language hint for whisper and the API; the Qwen backend ignores it and detects per clip, which is what mixed Chinese/English needs |
| `PI_VOICE_QWEN_DIR` | `~/.pi/voice-qwen` | venv, sidecar and weights for the Qwen backend |
| `PI_SPEAK_VOICE` | `am_michael` | TTS voice, e.g. `af_heart`, `bm_george` |
| `PI_SPEAK_VOICE_ZH` | `zf_xiaoxiao` | voice for any chunk containing Chinese — the English voice cannot pronounce Chinese at all, while the Chinese voice reads English with an accent |
| `PI_SPEAK_VOICE_ES` | `ef_dora` | voice for chunks detected as Spanish, so mixed English/Spanish replies switch per sentence (`/speak es` picks another) |
| `PI_SPEAK_VOICE_NEWS` | `af_heart` | voice for replies that read as news reporting; the topic is scored once per reply from your prompt plus the first chunk |
| `PI_SPEAK_VOICE_TECH` | `bm_george` | voice for replies that read as engineering, and for any reply containing a fenced code block |
| `PI_SPEAK_RATE` | `200` | words per minute |
| `PI_SPEAK_PLAYER` | `ffplay` | player process; `ffplay` (with ffmpeg) starts ~0.7s faster per chunk than `afplay`, which is the fallback |
| `PI_SPEAK_STOP_KEY` | `ctrl+shift+s` | stops playback; `ctrl+s` is left alone because pi binds it to saving models and thinking |
| `PI_SPEAK_ONLY_VOICE` | on | `0` speaks every reply, even answers to typed prompts |
| `PI_SPEAK` | on | `0` starts with read-aloud disabled |
| `PI_SPEAK_FOCUS` | on | `0` lets background sessions speak too |

Choices made with `/voice-backend`, `/speak voice`, `/speak news`, `/speak tech` and `/speak rate` persist in `~/.pi/agent/voice-*.json` — edit those files and the next reply uses the new value, no reload.

### Chinese and mixed-language audio

Whisper's local models are either English-only (the `base.en` default) or need to be told which language to expect, which is what breaks on someone switching between Mandarin, Cantonese, English and Malay in one sentence. `./scripts/setup.sh --qwen` installs Qwen3-ASR-0.6B instead: 30 languages, 22 Chinese dialects, and per-clip language detection, so nothing has to be declared. It runs locally through MLX in a warm sidecar, costs about 1.6 GB on disk and 2 GB of memory, transcribes at roughly four times realtime on an M-series laptop, and is never selected automatically — choose it with `/voice-backend qwen` or `PI_VOICE_BACKEND=qwen`.

## Limitations

**macOS only, and only ever tested there.** The headset-tap path is the reason: it reads AVRCP commands from `mediaremoted` by streaming `/usr/bin/log`, which exists only on macOS and has no Windows or Linux equivalent. This has never been run on Windows or Linux, so treat the earbud feature as macOS-only rather than merely unverified: elsewhere you fall back to `Enter` `Enter`, and read-aloud stays idle because playback shells out to `ffplay` or `afplay`. Capture itself is wired up for Windows (`dshow`) and Linux (`pulse`), though not tested either.

One recording at a time: playback and dictation share the microphone through a lock file, so recording stops speech and that reply stays quiet for `/speak last` to re-read. Only the focused pi tab speaks or answers a headset tap — `PI_SPEAK_FOCUS=0` lifts that for playback.

## Security

Runs as ordinary code with your privileges, and touches the microphone only while recording. No network access at runtime unless you set a transcription API key, and no telemetry. Threat model, every resource touched, and how to audit: [SECURITY.md](SECURITY.md).

## Development

```bash
npm install
npm test    # 40 tests: audio levels, cue filtering, chunking, prompt shape, topic picking
```

## Uninstall

```bash
pi remove <the source you installed>      # e.g. git:github.com/zshanhui/pi-voice
rm -rf ~/.pi/voice-kokoro ~/.pi/voice-cues ~/.pi/agent/voice-output.json
```

## License

MIT
