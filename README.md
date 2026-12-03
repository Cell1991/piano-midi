<div align="center">

<a href="https://github.com/Cell1991/piano-midi">
  <img src="docs/assets/hero-banner.svg" alt="PiaMid — Piano Atelier" width="100%" />
</a>

<br/><br/>

<p align="center">
  <img src="https://img.shields.io/badge/React_19-TypeScript_5.7-232227?style=flat-square&logo=react&logoColor=D8A35D&labelColor=0B0B0D" alt="React 19 & TypeScript 5.7" />
  <img src="https://img.shields.io/badge/Audio_Bus-48kHz_0.00%25_Clip-9A7039?style=flat-square&labelColor=0B0B0D" alt="48kHz 0.00% Clipping Audio Bus" />
  <img src="https://img.shields.io/badge/VexFlow-5.11_Behind_Bars-232227?style=flat-square&labelColor=0B0B0D" alt="VexFlow 5 Engraving" />
  <img src="https://img.shields.io/badge/FastAPI-PyTorch_CUDA_TF32-232227?style=flat-square&logo=pytorch&logoColor=D8A35D&labelColor=0B0B0D" alt="FastAPI & PyTorch CUDA" />
  <img src="https://img.shields.io/badge/SQLite-WAL_%2B_FTS5-232227?style=flat-square&logo=sqlite&logoColor=D8A35D&labelColor=0B0B0D" alt="SQLite WAL & FTS5" />
  <img src="https://img.shields.io/badge/Tests-33_Vitest_%2B_SQLite-2E5A44?style=flat-square&logo=vitest&logoColor=EFECE6&labelColor=0B0B0D" alt="Tests Passing" />
</p>

<p align="center">
  <a href="#1-acoustic--dsp-audio-engine">Audio DSP</a> &nbsp;·&nbsp;
  <a href="#2-gpu-neural-transcription-crnn-v5">Neural AI</a> &nbsp;·&nbsp;
  <a href="#3-concert-score-engraving-behind-bars">Score Engraving</a> &nbsp;·&nbsp;
  <a href="#4-60-fps-visualizer-web-midi--youtube-sync">Canvas &amp; Sync</a> &nbsp;·&nbsp;
  <a href="#5-harmony-atlas--sqlite-song-vault">Harmony &amp; Vault</a> &nbsp;·&nbsp;
  <a href="#6-quick-start--gpu-setup">Quick Start</a> &nbsp;·&nbsp;
  <a href="#7-technical-reference">Reference</a>
</p>

</div>

---

**PiaMid — Piano Atelier** is a browser-native concert piano workstation paired with a local CUDA transcription server. Rather than relying on basic Web Audio oscillators or naive MIDI quantization, every subsystem—from its 12-stage zero-clipping mastering bus and zero-copy `.sf2` parser to its 75%-overlapping CRNN inference pipeline and *Behind Bars* engraving quantizer—is engineered for studio acoustic fidelity and effortless daily practice.

---

## 1. Acoustic & DSP Audio Engine

<div align="center">
  <img src="docs/assets/audio-signal-chain.svg" alt="PiaMid 12-Stage Acoustic DSP Signal Chain" width="100%" />
</div>

<br/>

Implemented in [`AudioEngine.ts`](src/engine/AudioEngine.ts), [`SoundFont2Parser.ts`](src/engine/SoundFont2Parser.ts), [`DynamicsEngine.ts`](src/engine/DynamicsEngine.ts), and [`MetronomeEngine.ts`](src/engine/MetronomeEngine.ts).

### Multi-Velocity & SoundFont2 Instrument Engines

| Preset | Acoustic Engine | Loading & Articulation Craft |
| :--- | :--- | :--- |
| **`grand`** | **Yamaha C5 Concert Grand** | 30 recorded keys (A0–C8) × **5 real velocity layers** (`v3` pp felt, `v6` mp, `v9` mf, `v13` f, `v16` fff brilliance) streamed middle-out in 3 priority waves (Wave 1 `v9` + mechanical pedal resonance ready in ~0.8s; Wave 2 extreme `pp`/`fff`; Wave 3 inner layers + **10 real key-release damper harmonics `harmS`** across A1–C6). |
| **`steinway`** | **Steinway Concert Grand (48 kHz)** | 4-layer SplendidGrandPiano (`PP`, `Mp`, `MF`, `FF`) with automatic `.ogg` Vorbis / Safari `.m4a` codec negotiation and seamless Yamaha C5 bridging while Wave 1 buffers. |
| **`sf2`** | **Custom SoundFont 2.0 / 2.1 (`.sf2`)** | Pure TypeScript, zero-dependency `RIFF/sfbk` binary parser (`phdr/pbag/pgen/inst/ibag/igen/shdr`) using a **zero-copy `Int16Array` PCM view** and lazy `AudioBuffer` caching—parses **200 MB+ studio banks** (Yamaha CFX, Bösendorfer) in **`< 80 ms`** with true stereo `sampleLink` pairs, sustain loop points (`sampleModes 1 & 3`), cent tuning, and `releaseVolEnv` timecents. |
| **`epiano` · `synth` · `pad`** | **Low-Latency Procedural Synths** | Dual-sine tine Rhodes (`4×` harmonic bell decay), `±7¢` detuned sawtooth poly-synth, and warm triangle+sine concert pad. |

### Mastering Bus & Acoustic Engineering Details

- **Decode-Time Float32 Sample Mastering:** `masterDecodedSampleChannels()` strips residual DC offset per channel and applies linked-stereo peak calibration (capped at `+6.0 dB` so noise floors never rise) against a real-recording register voicing curve (`0.46` deep bass A0–B2, `0.50` singing mid C3–E5, `0.50 → 0.43` silky treble F5–C8).
- **Physical Damper & Pedal Acoustics:** Triggers authentic mechanical pedal felt/chamber recordings (`pedalD1` / `pedalU1`) on sustain press/release, key-lift damper harmonics (`harmS`) on sustained keys (`≥ 50 ms`), and register-aware damper release curves (`0.58 s` bass, `0.44 s` mid, `0.85 s` undamped upper treble `≥ C6`).
- **Energy-Weighted Polyphony Headroom & Anti-Click Retrigger:** Voices are weighted dynamically by register energy (`treble ≥ E5 = 0.26`, `mid = 0.58`, `bass = 1.0`), velocity, release state, and active `fadingOutEnergy` via `min(1, 1.28 / (load + 1)^0.66)`—preserving full impact on solo `fff` bass slams while keeping dense 10-note chords cleanly below `2.5 dB` gain reduction. Retriggered keys crossfade smoothly over `12 ms` (`cancelAndHoldAtTime`) to prevent bass waveform chop clicks across 64-voice smart stealing.
- **Pure Algorithmic Stereo Hall Reverb (Zero IR Hiss):** Routes wet sends through a **180 Hz Abbey Road Reverb HPF** into a cross-coupled 4-tap prime delay matrix (`37 / 53 / 89 / 113 ms`) with warm `3.6 kHz` lowpass damping and `0.36` feedback—completely free of white-noise impulse hiss.
- **4-Band Concert EQ & Dual-Stage Dynamics + 2× Oversampled `tanh` Ceiling:** `42 Hz` subsonic HPF → `120 Hz` (+0.4 dB) / `260 Hz` (-2.5 dB mud cut) / `2.3 kHz` (+1.4 dB Fletcher-Munson presence) / `7.5 kHz` (+0.5 dB air) → optical glue compressor (`-15 dB`, `2:1`, `32 ms` attack exceeding a full `41 Hz` E1 cycle to eliminate Chromium bass crackle) → `1.78×` linear makeup (`~ -13.5 dBFS` climax RMS) → `-1.5 dB` emergency limiter → **8,192-point 2×-oversampled `WaveShaper`** behind a `-12 dB` pre-pad (accepting up to `+12 dBFS` peaks with **100% bit-exact unity** `≤ ±0.90` and a C¹-continuous `tanh` ceiling strictly below `-0.45 dBTP`).
- **AI Dynamics Expander & Tempo-Map Metronome:** `DynamicsEngine.ts` inspects song `p5..p95` velocity percentiles to expand Mel-spectrogram-compressed AI MIDI cleanly into `14–127` (`ppp`–`fff`) without touching live recordings; `MetronomeEngine.ts` phase-locks clicks to variable MIDI tempo maps.

---

## 2. GPU Neural Transcription (`CRNN v5`)

<div align="center">
  <img src="docs/assets/neural-pipeline.svg" alt="PiaMid CRNN v5 Neural Transcription Pipeline" width="100%" />
</div>

<br/>

Powered by [`server/transcribe_server.py`](server/transcribe_server.py), models stay warm in GPU VRAM across requests for zero cold-start overhead.

### Three Mode-Aware Source Isolation Pipelines

| Mode | Isolation Strategy | Best For |
| :--- | :--- | :--- |
| **`piano_vocal`** *(Default)* | **Meta `htdemucs_ft`** 4-stem ensemble using **phase-accurate vocal subtraction (`mixture − vocals`)**, preserving 100% of piano hammer transients, bass strings, and sustain resonance, paired with GPU vocal-melody fusion. | Piano + singer covers, pop ballads, anime OSTs |
| **`piano_band`** | **Meta `htdemucs_6s`** dedicated 6th `piano` stem followed by **~30 ms GPU Wiener-style harmonic/percussive cleaning** (`gpu_harmonic_clean`) to strip drum/pick bleed. | Full band arrangements, jazz combos, rock mixes |
| **`solo_piano`** | **Direct 16 kHz FFmpeg pipe** (`decode_audio_ffmpeg`, zero temporary WAV disk I/O), bypassing stem separation completely for maximum fidelity. | Classical recitals, solo piano recordings |

### Neural Inference & Musical Post-Processing

- **Studio Pre-Processing (`preprocess_piano_audio`):** `25 Hz` Butterworth HPF (below `A0 = 27.5 Hz`), MAESTRO-calibrated target RMS normalization, and **automatic `A = 440 Hz` tuning deviation correction** for `432 Hz` or pitch-shifted recordings.
- **75%-Overlapping Tensor-Core CRNN Inference:** Runs ByteDance's `Note_pedal` CRNN (**96.77% Note F1 / 91.86% Sustain Pedal F1**) across 10-second windows with a `2.5 s` hop and **Hann-tapered probability blending** so every note is evaluated in 4 temporal contexts with zero boundary cuts—batched (`batch_size=4`) in **AMP FP16 + Ampere TF32** (`< 1.2 GB` VRAM), with Spotify Basic Pitch (ONNX) fallback.
- **GPU Vocal-to-Piano Melody Transcriber (`transcribe_vocal_melody_gpu`):** PyTorch GPU **CMNDF-YIN at 100 fps** extracts `±0.5¢` F0 pitch in ~0.5 s per 3-minute song, removes human vibrato via per-segment median quantization, and splits repeated same-pitch syllables via vocal RMS attack peaks.
- **Glissando-Bridge Recovery (`recover_glissando_bridge_notes`):** Detects rapid monotonic glissando chains (`≥ 5` notes, span `≥ 10` semitones, `avgDt ≤ 55 ms`) and rescues softly brushed skipped keys registering sub-threshold CRNN onset peaks (`0.075–0.27`).
- **Acoustic-Fused Expressive Velocity (`calibrate_expressive_dynamics`):** Fuses CRNN polyphonic velocities with raw waveform onset loudness (dB RMS + peak) so whisper passages reach `14–32 (ppp/pp)` and climaxes surge to `112–127 (ff/fff)`.
- **4-Phase Downbeat Lock, Ghost Removal & Two-Hand Export:** Aligns live human rubato via `librosa.beat.beat_track` + 4-phase harmonic bass/chord scoring (correctly handling pickup intros), strips simultaneous `+12/+19st` overtone ghosts (`vel ≤ 24`, `< 90 ms` against fundamentals `≥ 82`), merges `< 28 ms` micro-bounces, splits Right/Left hands by pitch continuity, and exports a **Type-1 2-Track MIDI** with a zero-drift per-bar rubato tempo map.

---

## 3. Concert Score Engraving (*Behind Bars*)

Implemented across [`SheetMusicQuantizer.ts`](src/engine/SheetMusicQuantizer.ts) (2,932 lines), [`SheetMusicPanel.tsx`](src/components/SheetMusicPanel.tsx) (2,659 lines), and [`KeyDetector.ts`](src/engine/KeyDetector.ts) on **VexFlow 5.11**.

| Engraving Stage | Technical Specification |
| :--- | :--- |
| **Adaptive 32nd-Note Grid** | Internal `1/32` slot engine supporting simple (`4/4` = 32, `3/4` = 24, `2/4` = 16) and compound (`6/8` = 24, `9/8` = 36, `12/8` = 48) meters with **adaptive per-eighth 32nd precision**—captures fast 32nd runs and `16d+32` figures without adding jitter to slow bars. |
| ***Behind Bars* Rhythmic Spelling** | Enforces **invisible mid-barlines** (slot 16 in `4/4`, slot 24 in `12/8`), forbids cross-beat rests and half rests in `3/4`, writes canonical syncopations (`8-q-8`, `16-8-16`, `16d-32`), and centers whole-bar rests. |
| **24-Key Enharmonic Engine** | Duration- and bass-tonic-weighted **Krumhansl-Schmuckler** key detection drives 24 Major/Minor enharmonic tables preserving conventional raised leading tones (e.g. `C#` in D minor, `E#` in F# major) and accurate `B#`/`Cb` octave wrapping. |
| **Musical Gesture Classifier** | Distinguishes **true Glissandos** (`≥ 8` monotonic steps `≤ 70 ms`, span `≥ 12 st`), **Rolled/Arpeggiated Chords** (tempo- & CC64-sustain-aware overlap + `≤ 14 ms` dyad grouping + harmonic chord-tone filter + *roll-and-land* guard so continuous 32nd passages are never stolen), and **Acciaccatura Grace Notes** (`1–3` stepwise pickups). |
| **VexFlow 5 Engraving & Practice** | Pre-beam `Tuplet` (`3`) scaling, *Behind Bars* p. 81 cross-barline tied accidental suppression, p. 129 directionless rolled-chord waves, 8-tier `ppp`–`fff` dynamics + hairpins, `Ped. / *` sustain brackets, half-bar chord symbols, live golden playhead + active notehead illumination, and measure-locked **A–B Looping**. |

---

## 4. 60 FPS Visualizer, Web MIDI & YouTube Sync

Implemented in [`VisualizerCanvas.tsx`](src/components/VisualizerCanvas.tsx), [`MidiEngine.ts`](src/engine/MidiEngine.ts), [`MidiFileParser.ts`](src/engine/MidiFileParser.ts), [`MidiPlayer.ts`](src/engine/MidiPlayer.ts), and [`FloatingYoutubePlayer.tsx`](src/components/FloatingYoutubePlayer.tsx).

- **Zero-GC 60 FPS Canvas Engine:** Fixed-size `ParticleSlot` object pool and HiDPI (`dpr ≤ 2`) `requestAnimationFrame` pipeline supporting **49 / 61 / 76 / 88-key** layouts, **5 particle styles** (`minimal`, `aurora`, `laser`, `sparks`, `prism`), **Zen Mode**, and **6 atelier themes** (`PiaMid Studio`, `Champagne Noir`, `Nordic Slate`, `Cyber Neon`, `Aurora Emerald`, and `OBS Transparent / Green` chroma key).
- **Full Web MIDI I/O & SMF Parser:** Plug-and-play USB/Bluetooth MIDI Input & Output routing with latency telemetry, CC64 sustain tracking, and a binary Standard MIDI File parser supporting variable-length quantities, running status, and tick-accurate tempo maps.
- **Millisecond YouTube Master-Clock Sync (`syncExternalClock`):**
  - Supports **negative pre-roll timestamps** (down to `-120 s`) so falling piano notes glide seamlessly onto Bar 1 Beat 1 during a video intro.
  - Adaptive drift correction snaps immediately on seeks `> 160 ms` and pulls gently within `22–160 ms`, guarded by a post-seek stale-timestamp filter (for glitch-free A–B loop jumps) and Chrome background-tab auto-pause recovery.
  - Live **3-way studio mixer** switches instantaneously between `Piano Only`, `YouTube Only`, and `Both`, with per-song `youtube_offset_ms` calibration persisted in SQLite.

---

## 5. Harmony Atlas & SQLite Song Vault

- **Live Harmonic Intelligence ([`HarmonyEngine.ts`](src/engine/HarmonyEngine.ts), [`ChordDetector.ts`](src/engine/ChordDetector.ts), [`FullscreenHarmonyMap.tsx`](src/components/FullscreenHarmonyMap.tsx)):** Real-time polyphonic chord recognition drives an interactive fullscreen Harmony Map, instant voicing upgrades (`Maj9`, `m9`, `m11` quartal voicings), secondary approach cadences, and progression-to-MIDI export.
- **Scale & Technique Studio ([`ScaleAndTechniqueEngine.ts`](src/engine/ScaleAndTechniqueEngine.ts)):** **39 curated scales, arpeggio patterns, and piano technique drills** playable directly through the waterfall canvas and sheet music engraver.
- **Persistent SQLite Song Vault ([`server/song_db.py`](server/song_db.py)):** Local WAL-mode SQLite database (`server/data/piamid.db`) with **FTS5 full-text search** triggers (English & Thai Unicode tokenization across title, artist, and memos), instant `(youtube_video_id, ai_mode)` cache hits, `midi_sha256` upload deduplication, binary MIDI BLOBs, color tags, soft-delete + restore, and measure-range **Practice Bookmarks** with custom tempo percentages.

---

## 6. Quick Start & GPU Setup

### Frontend Studio (Browser Only — Instant Play & MIDI)

Requires **Node.js 20+**. Audio engines, Web MIDI, `.sf2` loading, `.mid` engraving, and Harmony Studio run immediately with zero backend required:

```bash
git clone https://github.com/Cell1991/piano-midi.git
cd piano-midi
npm install
npm run dev
```

### Local GPU AI Server & Song Vault (`:5404`)

Requires **Python 3.11–3.12** (NVIDIA CUDA GPU strongly recommended; CPU fallback works automatically):

```bash
python -m venv server/.venv

# Activate (Windows PowerShell)
.\server\.venv\Scripts\Activate.ps1
# Activate (macOS / Linux)
# source server/.venv/bin/activate

# 1. Install CUDA-enabled PyTorch first (for NVIDIA GPUs)
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124

# 2. Install FastAPI, HTDemucs & ByteDance Piano CRNN stack
pip install -r server/requirements.txt

# 3. (Optional) Spotify Basic Pitch ONNX fallback without TensorFlow
pip install --no-deps basic-pitch

# 4. Launch server on http://127.0.0.1:5404  (Windows: or run server\start_ai.bat)
python server/transcribe_server.py
```

### Automatic Neural Model Cache

Weights are kept out of Git and downloaded automatically on first run:

| Neural Model | Size | Local Cache Path | Source |
| :--- | :---: | :--- | :--- |
| **ByteDance Piano CRNN** (`note_F1=0.9677_pedal_F1=0.9186.pth`) | ~164 MB | `~/piano_transcription_inference_data/` | Auto-downloaded from Zenodo |
| **Meta HTDemucs Suite** (`htdemucs`, `htdemucs_ft`, `htdemucs_6s`) | ~453 MB | `~/.cache/huggingface/hub/` | Auto-downloaded from Hugging Face |
| **Spotify Basic Pitch** *(Optional Fallback)* | ~2 MB | Bundled inside `basic-pitch` package | Installed via `pip` |

### Verification Suites

```bash
npm test                     # 33 Vitest unit tests (audio mastering, SF2, MIDI, quantizer)
npm run build                # TypeScript strict check + Vite production bundle
python server/test_song_db.py # SQLite WAL, FTS5 search, dedupe & bookmarks tests
```

---

## 7. Technical Reference

<details>
<summary><strong>REST API Specification — 16 Endpoints (<code>http://127.0.0.1:5404</code>)</strong></summary>

<br/>

| Method | Endpoint | Description |
| :---: | :--- | :--- |
| `GET` | `/health` | Dependency probe (`yt_dlp`, `ffmpeg`, `demucs`, `piano_transcription`, `basic_pitch`, `cuda/cpu`) & vault stats |
| `POST` | `/transcribe/youtube/start` | Enqueue YouTube transcription (`piano_vocal` \| `piano_band` \| `solo_piano`) or return instant cache hit |
| `GET` | `/transcribe/status/{job_id}` | Poll live percentage progress, stage telemetry, and completion state |
| `GET` | `/transcribe/result/{job_id}` | Fetch finished 2-track `.mid` binary with `X-Song-Id`, `X-Cache-Hit`, and `X-Youtube-Offset-Ms` headers |
| `POST` | `/transcribe/audio` | Transcribe an uploaded audio file directly (`.mp3`, `.wav`, `.flac`, `.m4a`) |
| `GET` | `/library/stats` | Vault song counts, total notes, storage size, and favorites summary |
| `GET` | `/library/tags` | List all tags with usage counts |
| `GET` | `/library/songs` | Query vault with FTS5 search (`q`), `source`, `favorites`, `tag`, `trash`, and `limit` |
| `POST` | `/library/songs/upload` | Save a `.mid` file into SQLite with `midi_sha256` deduplication |
| `GET` | `/library/songs/{song_id}/midi` | Stream MIDI BLOB and update play telemetry |
| `PATCH` | `/library/songs/{song_id}` | Update title, artist, BPM/key overrides, `youtube_offset_ms`, favorite, memo, or tags |
| `DELETE` | `/library/songs/{song_id}` | Soft-delete (or `?hard=true` purge) a song |
| `POST` | `/library/songs/{song_id}/restore` | Restore a soft-deleted song from trash |
| `GET` | `/library/songs/{song_id}/bookmarks` | List practice A–B measure bookmarks for a song |
| `POST` | `/library/songs/{song_id}/bookmarks` | Create a measure-range practice bookmark (`start_measure`, `end_measure`, `tempo_pct`) |
| `DELETE` | `/library/bookmarks/{bookmark_id}` | Delete a practice bookmark |

</details>

<details>
<summary><strong>Atelier Keyboard Shortcuts &amp; 2-Octave QWERTY Piano (EN / TH Layout Safe)</strong></summary>

<br/>

Physical keycode mapping (`KeyboardEvent.code`) works consistently on both **English and Thai** keyboard layouts:

| Shortcut | Context | Action |
| :---: | :--- | :--- |
| `Ctrl` / `Cmd` + `K` | Global | Toggle Song Vault & YouTube AI menu |
| `Space` | Song Loaded / Free Play | Play & Pause synced MIDI + YouTube *(or hold Sustain Pedal in Free Play)* |
| `←` / `→` | Song Loaded | Step backward / forward to exact previous or next chord onset |
| `Shift` + `←` / `→` | Song Loaded | Jump backward / forward by one musical measure |
| `[` / `]` | QWERTY Piano | Shift playable octave down / up (`-2` to `+2` octaves) |
| `Z`–`/` & `Q`–`P` | QWERTY Piano | Play 2+ octaves (`C3–E5` base) with `S D G H J L ;` & `2 3 5 6 7 9 0` sharps/flats |
| `Esc` | Global | Close active drawers or exit Zen Mode |

</details>

<details>
<summary><strong>Repository Architecture Map</strong></summary>

<br/>

```text
piano-midi/
├── docs/assets/                   # Self-hosted 960px Atelier SVG graphics
│   ├── hero-banner.svg
│   ├── audio-signal-chain.svg
│   ├── neural-pipeline.svg
│   └── footer.svg
├── public/favicon.svg             # Minimalist 3-key PiaMid emblem
├── src/
│   ├── App.tsx                    # Studio orchestrator & global transport shortcuts
│   ├── components/
│   │   ├── VisualizerCanvas.tsx       # 60 FPS pooled particle & piano waterfall canvas
│   │   ├── SheetMusicPanel.tsx        # VexFlow 5 grand staff, playhead & A–B looper
│   │   ├── FloatingYoutubePlayer.tsx  # Anchored 60 FPS YouTube sync & 3-way mixer
│   │   ├── HarmonyManualPanel.tsx     # Interactive harmony & voicing drawer
│   │   ├── HarmonyMapGraph.tsx        # Harmonic relationship graph
│   │   ├── FullscreenHarmonyMap.tsx   # Full-viewport harmonic atlas
│   │   ├── SongLibrarySection.tsx     # SQLite vault browser, tags & bookmarks
│   │   ├── ThemeStudioPanel.tsx       # Live theme customizer & OBS Chroma controls
│   │   └── ErrorBoundary.tsx          # Component fault isolation boundary
│   ├── engine/
│   │   ├── AudioEngine.ts             # 5-layer Yamaha C5, Steinway 48kHz & 12-stage bus
│   │   ├── SoundFont2Parser.ts        # Zero-copy RIFF/sfbk SoundFont 2.0/2.1 parser
│   │   ├── SheetMusicQuantizer.ts     # Behind Bars 32nd-note quantizer & gesture engine
│   │   ├── DynamicsEngine.ts          # Percentile AI velocity calibration & ppp–fff map
│   │   ├── KeyDetector.ts             # Krumhansl-Schmuckler duration/bass key detector
│   │   ├── ChordDetector.ts           # Real-time polyphonic chord recognizer
│   │   ├── HarmonyEngine.ts           # Voicing upgrades, cadences & progression MIDI
│   │   ├── ScaleAndTechniqueEngine.ts # 39 scales, arpeggio patterns & piano drills
│   │   ├── MidiEngine.ts              # Web MIDI I/O & sustain state tracker
│   │   ├── MidiFileParser.ts          # Binary SMF parser (beats, tempo maps, CC64)
│   │   ├── MidiPlayer.ts              # Lookahead player & external clock drift sync
│   │   ├── MetronomeEngine.ts         # Variable tempo-map phase-locked metronome
│   │   ├── SongLibraryApi.ts          # Typed SQLite Vault REST client
│   │   ├── YoutubeTranscriber.ts      # Async job launcher & progress poller
│   │   ├── keyboardMap.ts             # Layout-independent 2-octave QWERTY map
│   │   ├── settingsStorage.ts         # Persistent studio preferences
│   │   ├── themes.ts                  # 6 atelier & OBS themes
│   │   └── __tests__/core.test.ts     # 33 Vitest unit tests
│   └── types/midi.ts              # Domain interfaces & key range presets
└── server/
    ├── transcribe_server.py       # FastAPI (:5404) + CRNN v5 GPU pipeline
    ├── song_db.py                 # SQLite WAL + FTS5 Song Vault
    ├── test_song_db.py            # Automated SQLite vault test suite
    ├── requirements.txt           # Backend, PyTorch, Demucs & CRNN dependencies
    └── start_ai.bat               # Windows one-click AI server launcher
```

</details>

<br/>

<div align="center">
  <img src="docs/assets/footer.svg" alt="PiaMid — Piano Atelier" width="100%" />
</div>
