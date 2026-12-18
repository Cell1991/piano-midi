<div align="center">

<a href="https://github.com/Cell1991/piano-midi">
  <img src="docs/assets/hero-banner.svg" alt="PiaMid — Piano Atelier" width="100%" />
</a>

<br/><br/>

<p align="center">
  <img src="https://img.shields.io/badge/React_19-TypeScript_5.7-232227?style=flat-square&logo=react&logoColor=D8A35D&labelColor=0B0B0D" alt="React 19 & TypeScript 5.7" />
  <img src="https://img.shields.io/badge/Audio_Bus-Web_Audio_%2B_Native_Pro-9A7039?style=flat-square&labelColor=0B0B0D" alt="Web Audio + Native Pro Audio" />
  <img src="https://img.shields.io/badge/VexFlow-5.11_SMuFL_Bravura-232227?style=flat-square&labelColor=0B0B0D" alt="VexFlow 5.11 SMuFL Bravura Engraving" />
  <img src="https://img.shields.io/badge/AI_v6-BS--RoFormer_%2B_Transkun_V2-232227?style=flat-square&logo=pytorch&logoColor=D8A35D&labelColor=0B0B0D" alt="AI v6 BS-RoFormer + Transkun V2" />
  <img src="https://img.shields.io/badge/SQLite-WAL_%2B_FTS5-232227?style=flat-square&logo=sqlite&logoColor=D8A35D&labelColor=0B0B0D" alt="SQLite WAL & FTS5" />
  <img src="https://img.shields.io/badge/Tests-Vitest_%2B_5_Python_Suites-2E5A44?style=flat-square&logo=vitest&logoColor=EFECE6&labelColor=0B0B0D" alt="Vitest + 5 Python Suites" />
</p>

<p align="center">
  <a href="#1-six-page-atelier-workspace">6-Page Workspace</a> &nbsp;·&nbsp;
  <a href="#2-acoustic-web-audio--3-tier-native-pro-audio-engine">Audio &amp; Pro DSP</a> &nbsp;·&nbsp;
  <a href="#3-gpu-neural-transcription-ai-v6">AI v6 Pipeline</a> &nbsp;·&nbsp;
  <a href="#4-concert-score-engraving-behind-bars--smufl">Score Engraving</a> &nbsp;·&nbsp;
  <a href="#5-conservatory-practice-notation-manual--song-vault">Practice &amp; Vault</a> &nbsp;·&nbsp;
  <a href="#6-quick-start--gpu-setup">Quick Start</a> &nbsp;·&nbsp;
  <a href="#7-technical-reference">Reference</a>
</p>

</div>

---

**PiaMid — Piano Atelier (v6)** is a browser-native concert piano workstation paired with a local CUDA AI transcription & low-latency Native Pro Audio server (`:5404`). Across 6 persistent hash-routed workspaces, it combines a 12-stage zero-clipping Web Audio engine, a 3-tier Native Pro Audio server (`Yamaha C5` / `SF2` / `libsfizz SFZ` / `JUCE VST3` + `SonoBus`/`Jamulus` dual-stream routing), an AI v6 transcription ensemble (`BS-RoFormer` / `HTDemucs` + `Transkun V2` + `CRNN` + `Viterbi DP` + `Beat This!` GPU + `FCPE` vocal melody), and *Behind Bars* SMuFL concert engraving.

---

## 1. Six-Page Atelier Workspace

Managed by [`src/pages/router.ts`](src/pages/router.ts), decoupled via 3 memoized React Contexts ([`EngineContext.tsx`](src/context/EngineContext.tsx), [`StudioSettingsContext.tsx`](src/context/StudioSettingsContext.tsx), [`AudioMidiContext.tsx`](src/context/AudioMidiContext.tsx)), and orchestrated in [`src/App.tsx`](src/App.tsx). Non-initial pages and `SheetMusicPanel` are code-split via `React.lazy` + `Suspense` with Vite manual vendor chunks (`vendor-vexflow`, `vendor-motion`, `vendor-icons-phosphor`, `piano-study-data`), unified `@phosphor-icons/react` icons, and a self-hosted offline Thai font (`@fontsource/ibm-plex-sans-thai`), while keeping `AudioEngine`, `MidiEngine`, `MidiPlayer`, `NativeAudioBridge`, `MetronomeEngine`, and active transcriptions alive across route transitions:

| Page | Hash Route | Primary Module | Purpose |
| :--- | :--- | :--- | :--- |
| **Play** | `#/` | [`VisualizerCanvas.tsx`](src/components/VisualizerCanvas.tsx), [`SheetMusicPanel.tsx`](src/components/SheetMusicPanel.tsx), [`FloatingYoutubePlayer.tsx`](src/components/FloatingYoutubePlayer.tsx) | 60 FPS pooled waterfall visualizer, live Web MIDI & QWERTY play, synced YouTube 3-way mixer, Zen Mode, and dockable grand staff score. |
| **Library** | `#/library` | [`LibraryPage.tsx`](src/pages/LibraryPage.tsx), [`SongLibrarySection.tsx`](src/components/SongLibrarySection.tsx) | Local SQLite WAL + FTS5 Song Vault, YouTube AI v6 transcription launcher, `.mid` upload, tags, soft-delete trash, and practice bookmarks. |
| **Practice** | `#/practice` | [`PracticePage.tsx`](src/pages/PracticePage.tsx), [`PianoNotionEngine.ts`](src/engine/PianoNotionEngine.ts) | *Piano Notion* conservatory method: 24 Major & Harmonic Minor scales, 72 arpeggios in 3 inversions, 340 chords, and 15 finger-independence exercises with exact R.H./L.H. fingerings. |
| **Notation** | `#/notation` | [`NotationPage.tsx`](src/pages/NotationPage.tsx), [`GardnerReadManual.ts`](src/engine/GardnerReadManual.ts) | Interactive 26-chapter Gardner Read *Music Notation* reference with live VexFlow SMuFL examples and one-click chord auditioning. |
| **Studio** | `#/studio` | [`StudioPage.tsx`](src/pages/StudioPage.tsx), [`StudioStagePreview.tsx`](src/components/StudioStagePreview.tsx) | Live stage workbench: themes & OBS chroma key, acoustic voicings & spaces, SoundFont 2.0/2.1 (`.sf2`) loader, MIDI I/O routing, and latency telemetry. |
| **Pro Audio** | `#/audio` | [`ProAudioPage.tsx`](src/pages/ProAudioPage.tsx), [`NativeAudioBridge.ts`](src/engine/NativeAudioBridge.ts) | Low-latency native server console: WASAPI / WDM-KS dual-stream monitor + jam send, `libsfizz` SFZ installer/loader, and JUCE VST3 plugin hosting. |

---

## 2. Acoustic Web Audio & 3-Tier Native Pro Audio Engine

<div align="center">
  <img src="docs/assets/audio-signal-chain.svg" alt="PiaMid 12-Stage Acoustic DSP Signal Chain" width="100%" />
</div>

<br/>

### Browser Web Audio Engine (Zero Backend Required)

Implemented in [`AudioEngine.ts`](src/engine/AudioEngine.ts), [`StudioAcousticDSP.ts`](src/engine/StudioAcousticDSP.ts), [`SoundFont2Parser.ts`](src/engine/SoundFont2Parser.ts), [`DynamicsEngine.ts`](src/engine/DynamicsEngine.ts), and [`MetronomeEngine.ts`](src/engine/MetronomeEngine.ts), featuring **continuous CC64 half-pedaling** (`0–127` damper resonance and release shaping) and a **lookahead Web Audio metronome** locked to variable tempo maps.

| Preset | Acoustic Engine | Engineering Highlights |
| :--- | :--- | :--- |
| **`grand`** | **Yamaha C5 Concert Grand** | 30 recorded keys (A0–C8) × multi-velocity layers streamed middle-out in priority waves, plus real mechanical pedal recordings (`pedalD1`/`pedalU1`) and key-release damper harmonics (`harmS`). |
| **`steinway`** | **Steinway Concert Grand (48 kHz)** | 4-layer SplendidGrandPiano (`PP`, `Mp`, `MF`, `FF`) with `.ogg` Vorbis / Safari `.m4a` codec negotiation and seamless Yamaha C5 bridging while buffering. |
| **`sf2`** | **Custom SoundFont 2.0 / 2.1 (`.sf2`)** | Pure TypeScript, zero-dependency `RIFF/sfbk` binary parser using a zero-copy `Int16Array` PCM view and lazy `AudioBuffer` caching. |
| **`epiano` · `synth` · `pad`** | **Low-Latency Procedural Synths** | Dual-sine tine Rhodes, detuned sawtooth poly-synth, and warm concert pad routed through the 12-stage zero-clipping mastering bus. |

### 3-Tier Native Pro Audio Server (`:5404`)

Implemented in [`server/native_piano_engine.py`](server/native_piano_engine.py) and [`server/pro_audio_engines.py`](server/pro_audio_engines.py), bridged over WebSocket (`/ws/native-audio`) by [`NativeAudioBridge.ts`](src/engine/NativeAudioBridge.ts):

- **Tier 1 — Zero-GIL Numba 96-Voice Engine + Pedalboard JUCE DSP:** Built-in 8-layer Yamaha C5 Concert Grand (`v1`–`v16`) and pure-Python `.sf2` SoundFont 2.0/2.1 loader running in `@njit(nogil=True, cache=True)`, paired with Spotify Pedalboard C++ JUCE True Stereo FFT Convolution Reverb, M/S imaging, and 4 piano voicing profiles (`Studio Ballad`, `Concert Hall`, `Intimate Felt`, `Bright Stage`).
- **Tier 2 — Native C++ `libsfizz` (pysfizz) SFZ v2 Lossless Sampler:** 24-bit / 48 kHz sampler supporting up to 256 voices, 16–20 velocity layers, half-pedaling, release/pedal opcodes, and one-click studio piano library installation (Splendid Steinway 24-bit, Salamander Yamaha C5 24-bit FLAC).
- **Tier 3 — Native C++ JUCE VST3 Instrument Hosting:** `pedalboard.load_plugin` auto-scans Windows VST3 directories so instruments like Pianoteq 8, Keyscape, NI Kontakt/Noire, Garritan CFX, and Spitfire LABS run directly inside PiaMid with live parameter control.
- **Dual-Stream Low-Latency Routing (SonoBus & Jamulus Ready):** Lock-free native DSP and PortAudio WASAPI Exclusive / Shared & WDM-KS output (`3.17 ms–10 ms`) + native C++ WinMM MIDI (`python-rtmidi`) with continuous CC64 half-pedaling, splitting **Stream 1 (Monitor)** to local headphones/DAC and **Stream 2 (Jam Send)** via a **cubic Hermite resampler** as a clean stereo feed to VB-Cable / VoiceMeeter / Loopback for **SonoBus** and **Jamulus** with zero OS notification bleed or echo loops.

---

## 3. GPU Neural Transcription (`AI v6`)

<div align="center">
  <img src="docs/assets/neural-pipeline.svg" alt="PiaMid AI v6 Neural Transcription Pipeline" width="100%" />
</div>

<br/>

Powered by [`server/piano_ai_v6.py`](server/piano_ai_v6.py) and [`server/transcribe_server.py`](server/transcribe_server.py), engineered for 8 GB VRAM GPUs with stage-by-stage `release_gpu_memory()` cleanup and automatic fallbacks at every layer.

### Four Mode-Aware Pipelines (`AiMode`)

| Mode | Isolation & Extraction Strategy | Best For |
| :--- | :--- | :--- |
| **`piano_vocal`** *(Default)* | **BS-RoFormer** (`separate_with_bs_roformer`, falling back to Meta `htdemucs_ft` phase-accurate `mixture − vocals`) + automatic Mel-Band RoFormer de-reverb (`apply_neural_dereverb`) + v6 dual-model piano transcription. | Piano + singer covers, pop ballads, anime OSTs |
| **`piano_band`** | **Meta `htdemucs_6s`** dedicated 6th `piano` stem + GPU harmonic/percussive cleaning + v6 dual-model piano transcription. | Full band arrangements, jazz combos, rock mixes |
| **`solo_piano`** | Direct stereo 44.1 kHz / 16 kHz FFmpeg decode bypassing stem separation, with adaptive reverb detection (`estimate_reverb_score`). | Classical recitals, solo piano recordings |
| **`vocal_melody`** | Dedicated vocal isolation + **FCPE (`torchfcpe`)** GPU neural pitch estimation (`VOCAL_ENGINE_VERSION = "fcpe_vocal_v2"`), with CMNDF-YIN fallback. | Lead vocal melody sheets and sing-along lines |

### AI v6 Ensemble & Musical Post-Processing

- **Dual-Model 44.1 kHz + 16 kHz Transcription Ensemble (`fuse_transkun_and_crnn`, `fuse_pedal_events`):** Combines **Transkun V2** (`run_transkun_v2_inference`, 44.1 kHz stereo transformer) with ByteDance's 75%-overlapping **Note_pedal CRNN** (`96.77%` Note F1 / `91.86%` Pedal F1, with Basic Pitch ONNX fallback) for precision onsets, sustain pedaling, and expressive dynamics.
- **CQT Spectral Ghost Filtering (`filter_spectral_ghosts`):** Verifies candidate notes against the Constant-Q Transform spectrum to suppress harmonic overtone ghosts and bleed without erasing soft inner voices.
- **Stereo-Aware Viterbi DP Hand Separation (`split_hands_viterbi`):** Combines calibrated stereo panning (`_compute_calibrated_stereo_pans`), ergonomic hand-span costs, and voice-leading continuity to assign Right and Left hands cleanly into a Type-1 2-Track MIDI.
- **Neural Beat & Downbeat Tracking (`Beat This!` GPU):** Uses GPU-cached `beat_this` (with `librosa` fallback) to build a zero-drift per-bar rubato tempo map aligned to musical downbeats.

---

## 4. Concert Score Engraving (*Behind Bars* + SMuFL)

Implemented across [`SheetMusicQuantizer.ts`](src/engine/SheetMusicQuantizer.ts), [`SheetMusicPanel.tsx`](src/components/SheetMusicPanel.tsx), [`SmuflEngraver.ts`](src/engine/SmuflEngraver.ts), [`KeyDetector.ts`](src/engine/KeyDetector.ts), [`RomanNumeralAnalyzer.ts`](src/engine/RomanNumeralAnalyzer.ts), [`MusicXmlExporter.ts`](src/engine/MusicXmlExporter.ts), and [`SheetPrintExporter.ts`](src/engine/SheetPrintExporter.ts) on **VexFlow 5.11** with self-hosted SMuFL fonts (`public/fonts/bravura.woff2`, `public/fonts/academico.woff2`).

| Engraving Stage | Technical Specification |
| :--- | :--- |
| **Adaptive 32nd-Note Grid** | Internal `1/32` slot engine supporting simple (`4/4`, `3/4`, `2/4`) and compound (`6/8`, `9/8`, `12/8`) meters with adaptive 32nd/64th precision and cue-size notehead tagging. |
| ***Behind Bars* Rhythmic Spelling** | Enforces invisible mid-barlines, forbids cross-beat rests, writes canonical syncopations (`8-q-8`, `16-8-16`, `16d-32`), and handles cross-barline tied accidental suppression (`enforceCrossBarTiedAccidentals`). |
| **24-Key Enharmonic & Roman Numerals** | Duration- and bass-tonic-weighted Krumhansl-Schmuckler key detection (`KeyDetector.ts`) drives 24 Major/Minor enharmonic spellings and optional Roman numeral analysis (`RomanNumeralAnalyzer.ts`). |
| **SMuFL Bravura Engraving** | `SmuflEngraver.ts` renders pre-kerned SMuFL dynamic ligatures (`ppp`–`fff`, `fp`, `sfz`), breath marks (`U+E4CE`), caesuras (`U+E4D1`), `Ped. / *` sustain brackets, smart ties, slurs, hairpins, and native alternating tremolos. |
| **Export & Practice** | One-click **MusicXML** export (`MusicXmlExporter.ts`), print-ready multi-page **PDF score engraving** (`SheetPrintExporter.ts`), live playhead illumination, and measure-locked **A–B Looping**. |

---

## 5. Conservatory Practice, Notation Manual & Song Vault

- **Piano Notion Conservatory Method ([`PianoNotionEngine.ts`](src/engine/PianoNotionEngine.ts), [`PracticePage.tsx`](src/pages/PracticePage.tsx)):** Interactive realization of all 24 Major & Harmonic Minor scales, 72 arpeggios across 3 inversions, 340 chords (20 types × 17 enharmonic roots), and 15 finger-independence exercises with live keyboard highlighting ([`PianoNotionKeyboard.tsx`](src/components/PianoNotionKeyboard.tsx)), VexFlow notation ([`PianoNotionNotation.tsx`](src/components/PianoNotionNotation.tsx)), and direct stage loading.
- **Gardner Read Notation Manual ([`GardnerReadManual.ts`](src/engine/GardnerReadManual.ts), [`NotationPage.tsx`](src/pages/NotationPage.tsx)):** Searchable 26-chapter reference of modern music notation conventions with interactive SMuFL visual examples ([`GardnerReadNotationExamples.tsx`](src/components/GardnerReadNotationExamples.tsx)).
- **60 FPS Visualizer, Web MIDI & YouTube Sync ([`VisualizerCanvas.tsx`](src/components/VisualizerCanvas.tsx), [`MidiEngine.ts`](src/engine/MidiEngine.ts), [`MidiPlayer.ts`](src/engine/MidiPlayer.ts), [`FloatingYoutubePlayer.tsx`](src/components/FloatingYoutubePlayer.tsx), [`FloatingPitchPiano.tsx`](src/components/FloatingPitchPiano.tsx)):** Pooled zero-GC particle canvas (49/61/76/88-key layouts, 6 atelier & OBS themes), floating Picture-in-Picture 2-octave pitch piano, and millisecond YouTube master-clock sync with negative pre-roll and 3-way mixer (`Piano Only` / `YouTube Only` / `Both`).
- **Persistent SQLite Song Vault ([`server/song_db.py`](server/song_db.py)):** Local WAL-mode SQLite database (`server/data/piamid.db`) with FTS5 full-text search (English & Thai Unicode tokenization), `(youtube_video_id, ai_mode)` cache hits, `midi_sha256` deduplication, binary MIDI BLOBs, tags, soft-delete + restore, and measure-range **Practice Bookmarks**.

---

## 6. Quick Start & GPU Setup

### Frontend Studio (Browser Only — Instant Play & MIDI)

Requires **Node.js 20+**. Web Audio engines, Web MIDI, `.sf2` loading, `.mid` engraving, Piano Notion practice, and Gardner Read notation run immediately with zero backend required:

```bash
git clone https://github.com/Cell1991/piano-midi.git
cd piano-midi
npm install
npm run dev          # Starts Vite frontend (:5004) + AI/Pro Audio server (:5404) via scripts/dev.mjs
# Or frontend only:
npm run dev:web
```

### Local GPU AI v6 & Native Pro Audio Server (`:5404`)

Requires **Python 3.11–3.12** (NVIDIA CUDA GPU strongly recommended; CPU fallback works automatically):

```bash
python -m venv server/.venv

# Activate (Windows PowerShell)
.\server\.venv\Scripts\Activate.ps1
# Activate (macOS / Linux)
# source server/.venv/bin/activate

# 1. Install CUDA-enabled PyTorch first (for NVIDIA GPUs)
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124

# 2. Install FastAPI, AI v6 stack (BS-RoFormer, Transkun V2, CRNN, Beat This!, FCPE) & Native Pro Audio deps
pip install -r server/requirements.txt

# 3. Launch server on http://127.0.0.1:5404  (Windows: or run server\start_ai.bat / npm run dev:ai)
python server/transcribe_server.py
```

### Automatic Neural Model Cache

Weights are kept out of Git and downloaded automatically on first run:

| Neural Model | Local Cache Path | Purpose |
| :--- | :--- | :--- |
| **BS-RoFormer & Mel-Band De-Reverb** (`audio-separator`) | `~/.piamid_models/audio_separator/` | Primary vocal separation & neural de-reverb |
| **Transkun V2** (`2.0.pt`) | Inside `transkun/pretrained/` | 44.1 kHz stereo transformer piano transcription |
| **ByteDance Piano CRNN** (`note_F1=0.9677_pedal_F1=0.9186.pth`) | `~/piano_transcription_inference_data/` | 16 kHz ensemble partner & sustain pedal inference |
| **Meta HTDemucs Suite** (`htdemucs_ft`, `htdemucs_6s`) | `~/.cache/huggingface/hub/` | Band 6-stem piano isolation & vocal fallback |
| **Beat This! & FCPE** (`beat_this`, `torchfcpe`) | Package / PyTorch hub cache | GPU neural beat/downbeat grid & vocal F0 melody |

### Verification Suites

```bash
npx vitest run                        # All Vitest suites (core, bridges, phase2, phase3_quantizer)
npm run build                         # TypeScript strict check (tsc -b) + Vite code-split production bundle
python server/test_song_db.py         # SQLite WAL, FTS5 search, dedupe & bookmarks tests
python server/test_native_engine.py   # Native Numba synth, SF2, SFZ, VST3 & Hermite resampler tests
python server/test_server_routes.py   # Modular FastAPI router registration & contract tests
python server/test_api_integration.py # End-to-end 31-route FastAPI integration tests
python server/test_piano_ai_v6.py     # AI v6 ensemble, ghost filtering & Viterbi hand-split tests
```

---

## 7. Technical Reference

<details>
<summary><strong>REST &amp; WebSocket API Specification — 31 Endpoints (<code>http://127.0.0.1:5404</code>)</strong></summary>

<br/>

#### Transcription &amp; Song Vault (16 Endpoints)

| Method | Endpoint | Description |
| :---: | :--- | :--- |
| `GET` | `/health` | Dependency probe (`yt_dlp`, `ffmpeg`, `demucs`, `transkun`, `audio_separator`, `torchfcpe`, `beat_this`, `cuda/cpu`) &amp; vault stats |
| `POST` | `/transcribe/youtube/start` | Enqueue YouTube transcription (`piano_vocal` \| `piano_band` \| `solo_piano` \| `vocal_melody`) or return instant cache hit |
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

#### Native Pro Audio &amp; Dual-Stream Jam Router (15 Endpoints)

| Method | Endpoint | Description |
| :---: | :--- | :--- |
| `GET` | `/native-audio/devices` | Enumerate PortAudio WASAPI / WDM-KS audio outputs and WinMM MIDI inputs |
| `GET` | `/native-audio/status` | Live engine state, active backend (`yamaha_c5`, `sf2`, `sfz`, `vst3`), latency, and streams |
| `POST` | `/native-audio/start` | Start dual-stream native audio engine (Monitor + Jam Send) |
| `POST` | `/native-audio/stop` | Stop native audio streams and release hardware devices |
| `PATCH` | `/native-audio/params` | Update volume, reverb mix, voicing profile, acoustic space, and stream routing |
| `POST` | `/native-audio/panic` | Silence all active voices and reset sustain state |
| `POST` | `/native-audio/test-chord` | Audition a test chord directly through the native DSP chain |
| `POST` | `/native-audio/sf2/upload` | Upload and activate a custom `.sf2` SoundFont bank |
| `POST` | `/native-audio/sfz/load` | Load an installed `.sfz` library via native C++ `libsfizz` |
| `POST` | `/native-audio/sfz/install` | Download and install an official 24-bit SFZ piano library |
| `GET` | `/native-audio/sfz/install-progress` | Poll SFZ library download and extraction progress |
| `GET` | `/native-audio/vst3/scan` | Scan system and local VST3 directories for compatible instrument plugins |
| `POST` | `/native-audio/vst3/load` | Load a `.vst3` instrument via JUCE `pedalboard.load_plugin` |
| `POST` | `/native-audio/vst3/param` | Adjust a live VST3 plugin parameter |
| `WS` | `/ws/native-audio` | Low-latency WebSocket bridge for real-time MIDI events and meter telemetry |

</details>

<details>
<summary><strong>Atelier Keyboard Shortcuts &amp; 2-Octave QWERTY Piano (EN / TH Layout Safe)</strong></summary>

<br/>

Physical keycode mapping (`KeyboardEvent.code`) works consistently on both **English and Thai** keyboard layouts:

| Shortcut | Context | Action |
| :---: | :--- | :--- |
| `Ctrl` / `Cmd` + `K` | Global | Toggle Song Library &amp; YouTube AI workspace |
| `Space` | Song Loaded / Free Play | Play &amp; Pause synced MIDI + YouTube *(or hold Sustain Pedal in Free Play)* |
| `←` / `→` | Song Loaded | Step backward / forward to exact previous or next chord onset |
| `Shift` + `←` / `→` | Song Loaded | Jump backward / forward by one musical measure |
| `[` / `]` | QWERTY Piano | Shift playable octave down / up (`-2` to `+2` octaves) |
| `Z`–`/` &amp; `Q`–`P` | QWERTY Piano | Play 2+ octaves (`C3–E5` base) with `S D G H J L ;` &amp; `2 3 5 6 7 9 0` sharps/flats |
| `Esc` | Global | Close active drawers or exit Zen Mode |

</details>

<details>
<summary><strong>Repository Architecture Map</strong></summary>

<br/>

```text
piano-midi/
├── docs/assets/                           # Self-hosted Atelier SVG graphics
│   ├── hero-banner.svg
│   ├── audio-signal-chain.svg
│   ├── neural-pipeline.svg
│   └── footer.svg
├── public/
│   ├── favicon.svg                        # Minimalist 3-key PiaMid emblem
│   └── fonts/                             # Self-hosted SMuFL Bravura & Academico WOFF2 fonts
├── scripts/
│   └── dev.mjs                            # Concurrent Vite + local AI/Pro Audio dev launcher
├── src/
│   ├── App.tsx                            # Studio orchestrator, lazy routes, contexts & shortcuts
│   ├── context/
│   │   ├── EngineContext.tsx              # Stable engine singletons & audio/MIDI actions
│   │   ├── StudioSettingsContext.tsx      # Visualizer settings, zen mode & QWERTY state
│   │   └── AudioMidiContext.tsx           # Sound presets, acoustics, SF2, latency & MIDI I/O
│   ├── pages/
│   │   ├── router.ts                      # Zero-dependency 6-page hash router
│   │   ├── LibraryPage.tsx                # Song Vault & YouTube AI v6 workspace
│   │   ├── PracticePage.tsx               # Piano Notion conservatory drills & fingerings
│   │   ├── practice/                      # Modular Practice chapters (Scales, Chords, Exercises, KeySigs)
│   │   ├── NotationPage.tsx               # Gardner Read 26-chapter notation manual
│   │   ├── StudioPage.tsx                 # Context-driven themes, acoustics, SF2 & MIDI workbench
│   │   └── ProAudioPage.tsx               # Native Pro Audio, SFZ, VST3 & Jam router UI
│   ├── components/
│   │   ├── VisualizerCanvas.tsx           # 60 FPS pooled particle & piano waterfall canvas
│   │   ├── SheetMusicPanel.tsx            # VexFlow 5 grand staff, playhead & A–B looper
│   │   ├── sheet/                         # Modular score UI (SheetToolbar, NoteNamesOverlay, useSheetPlayhead)
│   │   ├── FloatingYoutubePlayer.tsx      # Anchored 60 FPS YouTube sync & 3-way mixer
│   │   ├── FloatingPitchPiano.tsx         # Always-on-top PiP 2-octave pitch piano
│   │   ├── SongLibrarySection.tsx         # SQLite vault browser, tags & bookmarks
│   │   ├── PianoNotionKeyboard.tsx        # Finger-annotated interactive practice keyboard
│   │   ├── PianoNotionNotation.tsx        # VexFlow scale/arpeggio/chord engraving view
│   │   ├── GardnerReadNotationExamples.tsx # Live SMuFL notation manual figures
│   │   ├── StudioStagePreview.tsx         # Live theme & stage preview card
│   │   ├── GallerySelect.tsx              # Styled studio selector control
│   │   ├── ErrorBoundary.tsx              # Component fault isolation boundary
│   │   └── ui/
│   │       ├── StudioControls.tsx         # Radix-backed studio slider & switch controls
│   │       └── ResponsiveSidebarDrawer.tsx # Collapsible <lg slide-over navigation drawer
│   ├── engine/
│   │   ├── AudioEngine.ts                 # Multi-layer Yamaha C5, Steinway, CC64 & 12-stage bus
│   │   ├── StudioAcousticDSP.ts           # Acoustic voicings, spaces & sympathetic resonance
│   │   ├── NativeAudioBridge.ts           # REST & WebSocket client for Native Pro Audio
│   │   ├── SoundFont2Parser.ts            # Zero-copy RIFF/sfbk SoundFont 2.0/2.1 parser
│   │   ├── SheetMusicQuantizer.ts         # Behind Bars 32nd-note quantizer facade
│   │   ├── quantizer/                     # Modular quantizer (types, rhythm, gestures, dynamics)
│   │   ├── VexFlowMeasureBuilder.ts       # Shared screen & print VexFlow measure builder
│   │   ├── SmuflEngraver.ts               # Bravura SMuFL glyphs, ties, slurs & pedal brackets
│   │   ├── MusicXmlExporter.ts            # Standards-compliant MusicXML 4.0 score exporter
│   │   ├── SheetPrintExporter.ts          # Multi-page print/PDF VexFlow engraver
│   │   ├── PianoNotionEngine.ts           # 24 scales, 72 arpeggios, 340 chords & 15 drills
│   │   ├── GardnerReadManual.ts           # 26-chapter music notation manual dataset
│   │   ├── DynamicsEngine.ts              # Percentile AI velocity calibration & ppp–fff map
│   │   ├── KeyDetector.ts                 # Krumhansl-Schmuckler duration/bass key detector
│   │   ├── ChordDetector.ts               # Real-time polyphonic chord recognizer
│   │   ├── RomanNumeralAnalyzer.ts        # Diatonic & chromatic Roman numeral analysis
│   │   ├── MidiEngine.ts                  # Web MIDI I/O & continuous CC64 sustain tracker
│   │   ├── MidiFileParser.ts              # Binary SMF parser (beats, tempo maps, CC64)
│   │   ├── MidiPlayer.ts                  # Lookahead player & external clock drift sync
│   │   ├── MetronomeEngine.ts             # Lookahead variable tempo-map metronome
│   │   ├── SongLibraryApi.ts              # Typed SQLite Vault REST client
│   │   ├── YoutubeTranscriber.ts          # Async job launcher & progress poller
│   │   ├── keyboardMap.ts                 # Layout-independent 2-octave QWERTY map
│   │   ├── settingsStorage.ts             # Persistent studio preferences
│   │   ├── themes.ts                      # 6 atelier & OBS themes
│   │   └── __tests__/                     # Vitest suites (core, bridges, phase2, phase3_quantizer)
│   └── types/midi.ts                      # Domain interfaces & key range presets
└── server/
    ├── transcribe_server.py               # FastAPI (:5404) thin entrypoint & lifespan
    ├── state.py                           # Shared job store, locks, caches & Pydantic schemas
    ├── routers/                           # Modular FastAPI routers (transcribe, library, native_audio)
    ├── services/                          # AI v6 GPU pipeline & MIDI export services
    ├── piano_ai_v6.py                     # BS-RoFormer, Transkun V2, CRNN & Viterbi DP
    ├── native_piano_engine.py             # Lock-free Numba 96-voice synth & Hermite Jam router
    ├── pro_audio_engines.py               # Pedalboard JUCE DSP, libsfizz SFZ & VST3 hosting
    ├── song_db.py                         # SQLite WAL + FTS5 Song Vault
    ├── test_song_db.py                    # SQLite vault automated test suite
    ├── test_native_engine.py              # Native Pro Audio engine test suite
    ├── test_server_routes.py              # Modular FastAPI router test suite
    ├── test_api_integration.py            # 31-route FastAPI integration test suite
    ├── test_piano_ai_v6.py                # AI v6 transcription ensemble test suite
    ├── requirements.txt                   # Backend, AI v6 & Native Pro Audio dependencies
    └── start_ai.bat                       # Windows one-click server launcher
```

</details>

<br/>

<div align="center">
  <img src="docs/assets/footer.svg" alt="PiaMid — Piano Atelier" width="100%" />
</div>
