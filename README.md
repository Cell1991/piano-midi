<div align="center">

<!-- ========================================================================= -->
<!-- PIAMID — PIANO ATELIER // HERO BANNER                                     -->
<!-- ========================================================================= -->
<a href="https://github.com/Cell1991/piano-midi">
  <img src="docs/assets/hero-banner.svg" alt="PiaMid — Piano Atelier Hero Banner" width="100%" />
</a>

<br/><br/>

<!-- ========================================================================= -->
<!-- CURATED ATELIER STACK BADGES (Obsidian · Ivory · Burnished Brass)         -->
<!-- ========================================================================= -->
<p align="center">
  <img src="https://img.shields.io/badge/React-19.0-232227?style=flat-square&logo=react&logoColor=D8A35D&labelColor=0B0B0D" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-232227?style=flat-square&logo=typescript&logoColor=D8A35D&labelColor=0B0B0D" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/badge/Vite-6.2-232227?style=flat-square&logo=vite&logoColor=D8A35D&labelColor=0B0B0D" alt="Vite 6" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4.3-232227?style=flat-square&logo=tailwindcss&logoColor=D8A35D&labelColor=0B0B0D" alt="Tailwind CSS 4" />
  <img src="https://img.shields.io/badge/VexFlow-5.11-232227?style=flat-square&logo=musicbrainz&logoColor=D8A35D&labelColor=0B0B0D" alt="VexFlow 5" />
  <br/>
  <img src="https://img.shields.io/badge/FastAPI-Python_3.12-232227?style=flat-square&logo=fastapi&logoColor=D8A35D&labelColor=0B0B0D" alt="FastAPI" />
  <img src="https://img.shields.io/badge/PyTorch-CUDA_TF32-232227?style=flat-square&logo=pytorch&logoColor=D8A35D&labelColor=0B0B0D" alt="PyTorch CUDA" />
  <img src="https://img.shields.io/badge/AI_Engine-CRNN_v5_%7C_HTDemucs-9A7039?style=flat-square&labelColor=0B0B0D" alt="AI Engine CRNN v5" />
  <img src="https://img.shields.io/badge/SQLite-WAL_%2B_FTS5-232227?style=flat-square&logo=sqlite&logoColor=D8A35D&labelColor=0B0B0D" alt="SQLite FTS5" />
  <img src="https://img.shields.io/badge/Tests-33_Vitest_%2B_SQLite_Passed-2E5A44?style=flat-square&logo=vitest&logoColor=EFECE6&labelColor=0B0B0D" alt="Tests Passing" />
</p>

<br/>

> **An obsidian-and-ivory concert piano workstation engineered for expressive play, precision study, and neural transcription.**  
> Uniting a 0.00%-clipping 48 kHz Web Audio mastering bus, 60 FPS MIDI waterfall canvas, *Behind Bars* VexFlow 5 score engraving, real-time harmonic intelligence, and a local CUDA-accelerated YouTube-to-MIDI AI studio.

<br/>

<!-- ========================================================================= -->
<!-- INTERACTIVE CHAPTER INDEX (6 Clickable Atelier Plaques)                   -->
<!-- ========================================================================= -->
<p align="center">
  <a href="#atelier-capabilities"><img src="docs/assets/nav-01.svg" alt="01. Atelier Studio Suite" width="32%" /></a>
  &nbsp;
  <a href="#gpu-ai-transcription"><img src="docs/assets/nav-02.svg" alt="02. GPU AI Transcription" width="32%" /></a>
  &nbsp;
  <a href="#concert-score-engraving"><img src="docs/assets/nav-03.svg" alt="03. Concert Sheet Music" width="32%" /></a>
</p>
<p align="center">
  <a href="#system-architecture"><img src="docs/assets/nav-04.svg" alt="04. System &amp; Song Vault" width="32%" /></a>
  &nbsp;
  <a href="#quick-start"><img src="docs/assets/nav-05.svg" alt="05. Quick Start &amp; GPU" width="32%" /></a>
  &nbsp;
  <a href="#api-and-shortcuts"><img src="docs/assets/nav-06.svg" alt="06. REST API &amp; Shortcuts" width="32%" /></a>
</p>

</div>

<br/>

<div align="center">
  <img src="docs/assets/divider.svg" alt="" width="100%" />
</div>

<br/>

<!-- ========================================================================= -->
<!-- 01. ATELIER CAPABILITIES & STUDIO CRAFT                                   -->
<!-- ========================================================================= -->
<a id="atelier-capabilities"></a>
<img src="docs/assets/sec-01.svg" alt="01 · Atelier Capabilities &amp; Studio Craft" width="100%" />

<br/><br/>

<div align="center">
  <img src="docs/assets/bento-capabilities.svg" alt="PiaMid Six Pillars of Concert Craftsmanship" width="100%" />
</div>

<br/>

### Concert Audio Engine & Studio Mastering Bus

Engineered inside [`AudioEngine.ts`](src/engine/AudioEngine.ts) and [`SoundFont2Parser.ts`](src/engine/SoundFont2Parser.ts), PiaMid replaces thin browser synthesis with a studio-grade acoustic signal chain:

| Preset | Acoustic Source | Signal Craft |
| :--- | :--- | :--- |
| **`steinway`** | **Steinway Concert Grand** (48 kHz SplendidGrandPiano) | 4 true multi-velocity sample layers loaded lazily on demand |
| **`grand`** | **Yamaha C5 / Salamander Grand** | Acoustic register voicing curve calibrated across A0–C8 |
| **`sf2`** | **Custom SoundFont2 (`.sf2`)** | Native zero-dependency binary parser — load Yamaha CFX, Bösendorfer, or any `.sf2` locally |
| **`epiano` · `synth` · `pad`** | **Procedural Web Audio** | Warm tine Rhodes, analog poly-synth, and atmospheric concert pad |

- **Lossless Float32 Decode-Time Mastering:** Every decoded sample runs through automatic DC-offset removal and linked-stereo peak level matching (`masterDecodedSampleChannels`), capped conservatively at `+6.0 dB` to preserve noise-floor cleanliness.
- **0.00% Clipping Polyphony Bus & Abbey Road Reverb:** Energy-weighted voice management prevents low-register chord overload while routing wet ambience through an **Abbey Road HPF convolution reverb**.

<br/>

### 60 FPS Visualizer, Curated Themes & Harmony Studio

- **Hardware-Accelerated Piano Waterfall ([`VisualizerCanvas.tsx`](src/components/VisualizerCanvas.tsx)):** Full Web MIDI In & Out support with sub-millisecond latency readout, sustain pedal tracking, configurable **49 / 61 / 76 / 88-key** layouts, **5 particle styles** (`minimal`, `aurora`, `laser`, `sparks`, `prism`), **Zen Mode**, and **6 atelier themes** (`PiaMid Studio`, `Champagne Noir`, `Nordic Slate`, `Cyber Neon`, `Aurora Emerald`, and `OBS Transparent / Green` chroma key).
- **Live Harmony Manual & Technique Atlas ([`HarmonyEngine.ts`](src/engine/HarmonyEngine.ts), [`ScaleAndTechniqueEngine.ts`](src/engine/ScaleAndTechniqueEngine.ts)):** Real-time chord recognition (`ChordDetector.ts`) and song key detection (`KeyDetector.ts`) feed an interactive **Fullscreen Harmony Map** (`FullscreenHarmonyMap.tsx`), instant chord voicing upgrades (e.g., `Maj9`, `m9`, `m11` quartal voicings), secondary approach cadences, and **39 curated scales, arpeggio patterns, and piano technique drills** playable directly as MIDI practice sequences.

<br/>

<div align="center">
  <img src="docs/assets/divider.svg" alt="" width="100%" />
</div>

<br/>

<!-- ========================================================================= -->
<!-- 02. GPU AI TRANSCRIPTION ENGINE (CRNN v5)                                 -->
<!-- ========================================================================= -->
<a id="gpu-ai-transcription"></a>
<img src="docs/assets/sec-02.svg" alt="02 · GPU AI Transcription Engine (CRNN v5)" width="100%" />

<br/><br/>

Paste any YouTube link or upload an audio file to transcribe studio-quality, two-hand concert MIDI on your local GPU. Powered by [`server/transcribe_server.py`](server/transcribe_server.py) (`AI_ENGINE_VERSION = "crnn_v5"`), models remain warm in VRAM across requests for zero cold-start latency.

### Three Mode-Aware Transcription Pipelines

| Mode | Source Isolation | Neural Inference & Post-Processing | Ideal Repertoire |
| :--- | :--- | :--- | :--- |
| **`piano_vocal`** *(Default)* | **Meta `htdemucs_ft`** (4-stem ensemble, surgical vocal removal) | ByteDance Piano CRNN + GPU vocal-melody fusion (`transcribe_vocal_melody_gpu`) | Pop ballads, piano + singer covers, anime OSTs |
| **`piano_band`** | **Meta `htdemucs_6s`** (6-stem dedicated `piano` channel) | Dedicated piano stem cleanup + ByteDance CRNN + dynamics calibration | Full band mixes, jazz ensembles, rock ballads |
| **`solo_piano`** | **Direct Bypass** *(zero separation artifacts)* | Full-bandwidth 16 kHz piano waveform straight into ByteDance CRNN | Classical recitals, solo piano recordings |

### Neural Precision & Musical Post-Processing

- **ByteDance High-Resolution Piano CRNN (`Note_pedal`):** Delivers **96.77% Note F1** and **91.86% Sustain Pedal F1**, executed directly on **CUDA Ampere TF32 Tensor Cores** (`allow_tf32 = True`, `cudnn.benchmark = True`) without DataParallel overhead, with automatic **Spotify Basic Pitch (ONNX)** fallback.
- **Glissando Bridge Recovery (`recover_glissando_bridge_notes`):** Detects rapid sweeping arpeggios and chromatic/diatonic glissandos often missed by frame thresholds and reconstructs smooth connecting notes.
- **Beat Tracking, Expressive Dynamics & Hand Splitting:** Computes tempo maps & downbeats (`track_beats_and_downbeat`), calibrates expressive MIDI velocities (`calibrate_expressive_dynamics`), and exports clean **2-track (Right Hand / Left Hand) `.mid`** files via dynamic pitch-continuity hand splitting (`refine_and_split_hands`).

<br/>

<div align="center">
  <img src="docs/assets/divider.svg" alt="" width="100%" />
</div>

<br/>

<!-- ========================================================================= -->
<!-- 03. CONCERT-GRADE SCORE ENGRAVING & PRACTICE                              -->
<!-- ========================================================================= -->
<a id="concert-score-engraving"></a>
<img src="docs/assets/sec-03.svg" alt="03 · Concert-Grade Score Engraving &amp; Practice" width="100%" />

<br/><br/>

Built on **VexFlow 5** ([`SheetMusicQuantizer.ts`](src/engine/SheetMusicQuantizer.ts) · 2,932 lines & [`SheetMusicPanel.tsx`](src/components/SheetMusicPanel.tsx) · 2,659 lines), PiaMid quantizes raw MIDI ticks into publication-clean piano grand staffs guided directly by **Elaine Gould's _Behind Bars_** engraving conventions:

| Engraving Pillar | Technical Implementation |
| :--- | :--- |
| **Tick-Accurate Quantization** | Preserves exact musical beats (`startBeat`, `durationBeats`) immune to rubato and tempo changes |
| **Advanced Notation Elements** | Triplet & tuplet beaming, grace notes, rolled chords (arpeggio waves), ornaments, and key-aware enharmonic spelling |
| **Behind Bars Tie & Accidental Rules** | Suppresses redundant accidentals on notes tied across barlines while preserving courtesy reminders |
| **Expression & Pedal Notation** | Velocity-derived dynamics (`pp`–`ff`), crescendo/diminuendo hairpins, and sustain pedal brackets (`Ped.` / `*`) |
| **Synchronized Practice Studio** | Live golden playhead & active notehead illumination, chord symbols, measure-accurate **A–B Looping**, tempo control, and **Floating YouTube Video Sync** with millisecond offset calibration |

<br/>

<div align="center">
  <img src="docs/assets/divider.svg" alt="" width="100%" />
</div>

<br/>

<!-- ========================================================================= -->
<!-- 04. SYSTEM ARCHITECTURE & SONG VAULT                                      -->
<!-- ========================================================================= -->
<a id="system-architecture"></a>
<img src="docs/assets/sec-04.svg" alt="04 · System Architecture &amp; Song Vault" width="100%" />

<br/><br/>

<div align="center">
  <img src="docs/assets/architecture-pipeline.svg" alt="PiaMid End-to-End Architecture &amp; AI Pipeline" width="100%" />
</div>

<br/>

### Persistent SQLite Song Vault (`server/song_db.py`)

All transcribed YouTube pieces, uploaded `.mid` files, and exported harmony progressions persist locally in `server/data/piamid.db` using **SQLite WAL mode**:

- **Instant Cache Hits:** Unique partial index on `(youtube_video_id, ai_mode)` skips re-transcription automatically unless `force_retranscribe` is requested, while `midi_sha256` deduplicates uploaded files.
- **Full-Text Search (FTS5):** Real-time synchronized triggers keep `songs_fts` indexed across song titles, artists, and personal practice memos (supporting both English & Thai Unicode tokenization).
- **Practice Organization:** Relational tables for binary MIDI storage (`song_midi_blobs`), color-coded tags (`tags` / `song_tags`), favorites, BPM/key/YouTube-offset overrides, soft-delete + restore, and measure-range **Practice Bookmarks** (`song_practice_bookmarks`) with custom tempo percentages.

<details>
<summary><strong>Explore Repository Structure</strong></summary>

```text
piano-midi/
├── docs/assets/                   # Self-hosted atelier SVG graphics & diagrams
├── public/favicon.svg             # Minimalist 3-key PiaMid emblem
├── index.html                     # Instrument Serif · Plus Jakarta Sans · JetBrains Mono
├── src/
│   ├── App.tsx                    # Studio workstation orchestrator & shared hotkeys
│   ├── components/
│   │   ├── VisualizerCanvas.tsx       # 60 FPS piano waterfall, particles & keyboard canvas
│   │   ├── SheetMusicPanel.tsx        # VexFlow 5 grand staff renderer, playhead & A–B loop
│   │   ├── FloatingYoutubePlayer.tsx  # Synced YouTube overlay with ms offset & audio mixer
│   │   ├── HarmonyManualPanel.tsx     # Interactive harmony guide & technique drawer
│   │   ├── HarmonyMapGraph.tsx        # Harmonic relationship graph
│   │   ├── FullscreenHarmonyMap.tsx   # Full-viewport harmonic atlas
│   │   ├── SongLibrarySection.tsx     # SQLite library browser, search, tags & bookmarks
│   │   ├── ThemeStudioPanel.tsx       # Live theme customizer & OBS Chroma controls
│   │   └── ErrorBoundary.tsx          # Graceful UI isolation boundary
│   ├── engine/
│   │   ├── AudioEngine.ts             # Steinway 48kHz, Yamaha C5, .sf2 & Abbey Road Reverb
│   │   ├── SoundFont2Parser.ts        # Zero-dependency binary SF2 RIFF/sfbk parser
│   │   ├── SheetMusicQuantizer.ts     # Behind Bars MIDI-to-notation quantizer
│   │   ├── MidiEngine.ts              # Web MIDI I/O & sustain state engine
│   │   ├── MidiFileParser.ts          # SMF Type 0/1 parser with beat & tempo maps
│   │   ├── MidiPlayer.ts              # High-precision lookahead scheduler & A–B looper
│   │   ├── HarmonyEngine.ts           # Voicing upgrades, approaches & progression MIDI export
│   │   ├── ScaleAndTechniqueEngine.ts # 39 scales, arpeggio patterns & piano drills
│   │   ├── ChordDetector.ts           # Real-time polyphonic chord recognizer
│   │   ├── KeyDetector.ts             # Musical key signature inference
│   │   ├── DynamicsEngine.ts          # Velocity contour & dynamic marking analyzer
│   │   ├── MetronomeEngine.ts         # Sample-accurate studio metronome
│   │   ├── SongLibraryApi.ts          # Typed REST client for SQLite Song Vault
│   │   ├── YoutubeTranscriber.ts      # Job launcher & real-time progress poller
│   │   ├── keyboardMap.ts             # Layout-independent 2-octave QWERTY piano map
│   │   ├── settingsStorage.ts         # Persistent studio preferences
│   │   ├── themes.ts                  # 6 curated atelier & OBS themes
│   │   └── __tests__/core.test.ts     # 33 Vitest unit tests (audio, SF2, MIDI, quantizer)
│   └── types/midi.ts              # Shared domain types & key range presets
└── server/
    ├── transcribe_server.py       # FastAPI server (:5404) & CRNN v5 GPU pipeline
    ├── song_db.py                 # SQLite WAL + FTS5 persistent Song Vault
    ├── test_song_db.py            # SQLite library & FTS5 automated test suite
    ├── requirements.txt           # Backend & PyTorch AI dependencies
    └── start_ai.bat               # Windows one-click AI server launcher
```

</details>

<br/>

<div align="center">
  <img src="docs/assets/divider.svg" alt="" width="100%" />
</div>

<br/>

<!-- ========================================================================= -->
<!-- 05. QUICK START, GPU SETUP & MODEL CACHE                                  -->
<!-- ========================================================================= -->
<a id="quick-start"></a>
<img src="docs/assets/sec-05.svg" alt="05 · Quick Start, GPU Setup &amp; Model Cache" width="100%" />

<br/><br/>

### Prerequisites

- **Node.js 20+** (for the React 19 / Vite 6 frontend)
- **Python 3.11 – 3.12** *(optional — required only for the local YouTube-to-MIDI AI Server & SQLite Song Vault)*
- **NVIDIA GPU with CUDA 12.x** *(strongly recommended for fast HTDemucs + ByteDance CRNN inference; CPU fallback works automatically)*

### 1. Frontend Atelier (Instant Play & MIDI)

```bash
git clone https://github.com/Cell1991/piano-midi.git
cd piano-midi
npm install
npm run dev
```

Open the local Vite URL (`http://localhost:5173`) — Web MIDI, 48 kHz Steinway / Yamaha C5 audio, `.sf2` loading, `.mid` sheet music engraving, and Harmony Studio work immediately in the browser.

### 2. Local AI Transcription & Song Vault Server (`:5404`)

```bash
python -m venv server/.venv

# Windows (PowerShell)
.\server\.venv\Scripts\Activate.ps1
# macOS / Linux
# source server/.venv/bin/activate

# (Recommended for NVIDIA GPUs) Install CUDA-enabled PyTorch first:
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124

# Install core backend, HTDemucs & ByteDance Piano CRNN:
pip install -r server/requirements.txt

# (Optional) Fallback Basic Pitch ONNX engine without pulling TensorFlow:
pip install --no-deps basic-pitch

# Launch FastAPI server on http://127.0.0.1:5404
python server/transcribe_server.py
```

> **Windows Shortcut:** Double-click [`server/start_ai.bat`](server/start_ai.bat) to activate `server\.venv` and launch the AI server on port `5404`.

### Automatic Neural Model Cache

Model weights are **never committed to Git** — they download automatically on first use and remain cached locally:

| Neural Model | Size | Local Cache Path | Download Source |
| :--- | :---: | :--- | :--- |
| **ByteDance Piano CRNN** (`note_F1=0.9677_pedal_F1=0.9186.pth`) | ~164 MB | `~/piano_transcription_inference_data/` | Auto-fetched from Zenodo |
| **Meta HTDemucs Suite** (`htdemucs`, `htdemucs_ft`, `htdemucs_6s`) | ~453 MB | `~/.cache/huggingface/hub/` | Auto-fetched from Hugging Face |
| **Spotify Basic Pitch** *(Optional Fallback)* | ~2 MB | Bundled in `basic-pitch` site-packages | Installed via `pip` |

### Running Verification Suites

```bash
# Frontend Vitest suite (33 tests: mastering bus, SF2 parser, quantizer, harmony)
npm test

# Production TypeScript typecheck & bundle build
npm run build

# Backend SQLite WAL / FTS5 Song Vault verification
python server/test_song_db.py
```

<br/>

<div align="center">
  <img src="docs/assets/divider.svg" alt="" width="100%" />
</div>

<br/>

<!-- ========================================================================= -->
<!-- 06. REST API SPECIFICATION & STUDIO SHORTCUTS                             -->
<!-- ========================================================================= -->
<a id="api-and-shortcuts"></a>
<img src="docs/assets/sec-06.svg" alt="06 · REST API Specification &amp; Studio Shortcuts" width="100%" />

<br/><br/>

### FastAPI Endpoints (`http://127.0.0.1:5404`)

| Method | Endpoint | Description |
| :---: | :--- | :--- |
| `GET` | `/health` | Dependency check (`yt_dlp`, `ffmpeg`, `demucs`, `piano_transcription`, `basic_pitch`, `cuda/cpu`) |
| `POST` | `/transcribe/youtube/start` | Enqueue YouTube transcription (`piano_vocal` \| `piano_band` \| `solo_piano`) or return instant cache hit |
| `GET` | `/transcribe/status/{job_id}` | Poll live job progress percentage & stage telemetry |
| `GET` | `/transcribe/result/{job_id}` | Download finished 2-track `.mid` binary + vault metadata headers |
| `POST` | `/transcribe/audio` | Direct audio file upload transcription (`.mp3`, `.wav`, `.flac`, `.m4a`) |
| `GET` | `/library/stats` | Vault counts, total notes, storage metrics, and favorite summary |
| `GET` | `/library/tags` | List all user tags with song counts |
| `GET` | `/library/songs` | Query songs with FTS5 search, tag filter, favorites filter, and sort options |
| `POST` | `/library/songs/upload` | Persist a `.mid` file into SQLite with SHA-256 deduplication |
| `GET` | `/library/songs/{song_id}/midi` | Stream stored MIDI binary and increment play telemetry |
| `PATCH` | `/library/songs/{song_id}` | Update title, artist, BPM/key overrides, `youtube_offset_ms`, memo, favorite, or tags |
| `DELETE` | `/library/songs/{song_id}` | Soft-delete (or permanent purge) a song from the vault |
| `POST` | `/library/songs/{song_id}/restore` | Restore a soft-deleted song |
| `GET` | `/library/songs/{song_id}/bookmarks` | List saved A–B measure practice bookmarks for a song |
| `POST` | `/library/songs/{song_id}/bookmarks` | Create a new measure-range practice bookmark with target tempo % |
| `DELETE` | `/library/bookmarks/{bookmark_id}` | Delete a practice bookmark |

<br/>

### Atelier Keyboard Shortcuts & 2-Octave QWERTY Piano

Physical keycode mapping (`KeyboardEvent.code`) works seamlessly across both **English and Thai** keyboard layouts:

| Shortcut | Context | Action |
| :---: | :--- | :--- |
| `Ctrl` / `Cmd` + `K` | Global | Toggle Song Vault & YouTube AI menu |
| `Space` | Song Loaded / Free Play | Play & Pause synced MIDI + YouTube *(or hold Sustain Pedal in Free Play)* |
| `←` / `→` | Song Loaded | Step backward / forward to exact previous or next chord onset |
| `Shift` + `←` / `→` | Song Loaded | Jump backward / forward by one musical measure |
| `[` / `]` | QWERTY Piano | Shift playable octave down / up (`-2` to `+2` octaves) |
| `Z`–`/` & `Q`–`P` | QWERTY Piano | Play 2+ octaves (`C3–E5` base) with `S D G H J L ;` & `2 3 5 6 7 9 0` sharps/flats |
| `Esc` | Global | Close open drawers or exit Zen Mode |

<br/>

<!-- ========================================================================= -->
<!-- ATELIER FOOTER COLOPHON                                                   -->
<!-- ========================================================================= -->
<div align="center">
  <img src="docs/assets/footer.svg" alt="PiaMid — Piano Atelier Colophon" width="100%" />
</div>
