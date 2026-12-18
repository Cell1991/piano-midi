import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import {
  BookOpenText,
  Books,
  Broadcast,
  CircleNotch,
  Eye,
  EyeSlash,
  Faders,
  MusicNote,
  PianoKeys,
  Play as PlayIcon,
  SpeakerHigh,
  SpeakerSlash,
} from '@phosphor-icons/react';
import { MidiEngine } from './engine/MidiEngine';
import {
  AudioEngine,
  AudioLatencyMode,
  SampleLoadStatus,
  SoundFontInfo,
} from './engine/AudioEngine';
import { MetronomeEngine } from './engine/MetronomeEngine';
import { NativeAudioBridge, NativeAudioStatus } from './engine/NativeAudioBridge';
import { MidiPlayer, PlayerSnapshot } from './engine/MidiPlayer';
import { detectChord } from './engine/ChordDetector';
import { parseMidiFile } from './engine/MidiFileParser';
import {
  clearPersistedSettings,
  createDefaultAppSettings,
  loadPersistedSettings,
  savePersistedSettings,
} from './engine/settingsStorage';
import { KEYBOARD_CODE_MAP } from './engine/keyboardMap';
import {
  AcousticSpace,
  ChordResult,
  MidiDeviceInfo,
  ParsedMidiFile,
  PianoVoicing,
  SoundPreset,
  VisualizerSettings,
} from './types/midi';
import { PIANO_VOICINGS } from './engine/StudioAcousticDSP';
import { VisualizerCanvas } from './components/VisualizerCanvas';
import {
  FloatingPitchPiano,
  FloatingPitchPianoHandle,
  FloatingPitchPianoState,
} from './components/FloatingPitchPiano';
import {
  AudioSourceMode,
  FloatingYoutubePlayer,
  FloatingYoutubePlayerHandle,
} from './components/FloatingYoutubePlayer';
import { AppPage, pageToHash, parsePageFromHash } from './pages/router';
import { detectSongKey } from './engine/KeyDetector';
import {
  LibrarySong,
  fetchLibrarySongMidi,
  uploadMidiToLibrary,
} from './engine/SongLibraryApi';
import {
  TranscribeProgress,
  YoutubeTranscribeMode,
  transcribeYoutubeUrl,
} from './engine/YoutubeTranscriber';
import { EngineProvider, EngineContextValue } from './context/EngineContext';
import {
  StudioSettingsProvider,
  StudioSettingsContextValue,
} from './context/StudioSettingsContext';
import { AudioMidiProvider, AudioMidiContextValue } from './context/AudioMidiContext';

const SheetMusicPanel = lazy(() =>
  import('./components/SheetMusicPanel').then((m) => ({ default: m.SheetMusicPanel }))
);
const LibraryPage = lazy(() =>
  import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage }))
);
const PracticePage = lazy(() =>
  import('./pages/PracticePage').then((m) => ({ default: m.PracticePage }))
);
const NotationPage = lazy(() =>
  import('./pages/NotationPage').then((m) => ({ default: m.NotationPage }))
);
const StudioPage = lazy(() =>
  import('./pages/StudioPage').then((m) => ({ default: m.StudioPage }))
);
const ProAudioPage = lazy(() =>
  import('./pages/ProAudioPage').then((m) => ({ default: m.ProAudioPage }))
);

const PageLoadingFallback: React.FC = () => (
  <div className="fixed inset-x-0 bottom-0 top-[56px] z-20 flex items-center justify-center bg-[#F9F8F6] text-[#787670]">
    <div className="flex items-center gap-2.5 font-mono text-[12px] uppercase tracking-[0.1em]">
      <CircleNotch size={16} weight="bold" className="animate-spin text-[#9A5B13]" />
      <span>Loading workspace...</span>
    </div>
  </div>
);

export function App() {
  const midiEngine = useMemo(() => new MidiEngine(), []);
  const audioEngine = useMemo(() => new AudioEngine(), []);
  const nativeBridge = useMemo(() => new NativeAudioBridge(), []);
  const metronome = useMemo(() => new MetronomeEngine(), []);
  const initialPersisted = useMemo(() => loadPersistedSettings(), []);

  const [settings, setSettings] = useState<VisualizerSettings>(initialPersisted.visualizer);
  const [keyboardPlayEnabled, setKeyboardPlayEnabled] = useState<boolean>(
    initialPersisted.keyboardPlayEnabled
  );
  const [keyboardOctaveShift, setKeyboardOctaveShift] = useState<number>(
    initialPersisted.keyboardOctaveShift
  );
  const [activePage, setActivePage] = useState<AppPage>(() =>
    typeof window !== 'undefined' ? parsePageFromHash(window.location.hash) : 'play'
  );
  const activePageRef = useRef<AppPage>(activePage);
  activePageRef.current = activePage;

  const navigateTo = useCallback((page: AppPage) => {
    setActivePage(page);
    if (typeof window !== 'undefined') {
      const targetHash = pageToHash(page);
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setActivePage(parsePageFromHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const [sheetOpen, setSheetOpen] = useState(false);
  const pitchPianoRef = useRef<FloatingPitchPianoHandle | null>(null);
  const [pitchPianoState, setPitchPianoState] = useState<FloatingPitchPianoState>({
    open: false,
    mode: 'closed',
    supportsDocumentPiP: true,
  });
  const [nativeStatus, setNativeStatus] = useState<NativeAudioStatus | null>(null);
  const nativeActiveRef = useRef(false);
  nativeActiveRef.current = Boolean(nativeStatus?.running);
  const nativeHasDirectMidiRef = useRef(false);
  nativeHasDirectMidiRef.current = Boolean(
    nativeStatus?.running && nativeStatus.active_midi_ports.length > 0
  );
  const isMirroringNativeMidiRef = useRef(false);

  // YouTube AI Transcription & Local SQLite Library state
  const [ytUrl, setYtUrl] = useState('');
  const [ytMode, setYtMode] = useState<YoutubeTranscribeMode>('piano_vocal');
  const [ytLoading, setYtLoading] = useState(false);
  const [ytProgress, setYtProgress] = useState<TranscribeProgress | null>(null);
  const [ytError, setYtError] = useState<string | null>(null);
  const [activeLibrarySongId, setActiveLibrarySongId] = useState<string | null>(null);
  const [libraryRefreshKey, setLibraryRefreshKey] = useState(0);
  const [activeYoutubeVideoId, setActiveYoutubeVideoId] = useState<string | null>(null);
  const [activeYoutubeOffsetMs, setActiveYoutubeOffsetMs] = useState<number>(0);
  const [ytPlayerOpen, setYtPlayerOpen] = useState<boolean>(false);
  const [audioSourceMode, setAudioSourceMode] = useState<AudioSourceMode>('piano');

  const ytPlayerRef = useRef<FloatingYoutubePlayerHandle | null>(null);
  const mutePlayerAudioRef = useRef<boolean>(false);
  const ytSyncedRef = useRef<boolean>(false);
  const audioSourceModeRef = useRef<AudioSourceMode>('piano');
  audioSourceModeRef.current = audioSourceMode;
  const activeYoutubeOffsetMsRef = useRef<number>(0);
  activeYoutubeOffsetMsRef.current = activeYoutubeOffsetMs;

  // MIDI device & status state
  const [midiSupported, setMidiSupported] = useState(true);
  const [midiError, setMidiError] = useState<string | undefined>();
  const [devices, setDevices] = useState<MidiDeviceInfo[]>([]);
  const [selectedDevice, setSelectedDevice] = useState<string | 'all'>('all');
  const [outputDevices, setOutputDevices] = useState<MidiDeviceInfo[]>([]);
  const [selectedOutput, setSelectedOutput] = useState<string | 'none'>('none');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [audioLatencyMs, setAudioLatencyMs] = useState<number | null>(null);
  const [trimSavedMs, setTrimSavedMs] = useState<number>(0);
  const [audioLatencyMode, setAudioLatencyMode] = useState<AudioLatencyMode>('ultra');

  // Audio state
  const [audioEnabled, setAudioEnabled] = useState(initialPersisted.audioEnabled);
  const [soundPreset, setSoundPreset] = useState<SoundPreset>(initialPersisted.soundPreset);
  const [pianoVoicing, setPianoVoicing] = useState<PianoVoicing>(initialPersisted.pianoVoicing);
  const [acousticSpace, setAcousticSpace] = useState<AcousticSpace>(initialPersisted.acousticSpace);
  const [sympatheticResonance, setSympatheticResonance] = useState<number>(
    initialPersisted.sympatheticResonance
  );
  const [volume, setVolume] = useState(initialPersisted.volume);
  const [reverbMix, setReverbMix] = useState(initialPersisted.reverbMix);
  const [sampleStatus, setSampleStatus] = useState<SampleLoadStatus>('idle');
  const [sf2Info, setSf2Info] = useState<SoundFontInfo | null>(null);
  const [sf2Loading, setSf2Loading] = useState(false);
  const [sf2Error, setSf2Error] = useState<string | null>(null);
  const sf2InputRef = useRef<HTMLInputElement | null>(null);

  // Chord HUD state
  const [chord, setChord] = useState<ChordResult | null>(null);

  // Practice / MIDI File state
  const [activeSong, setActiveSong] = useState<ParsedMidiFile | null>(null);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const [focusPlayheadKey, setFocusPlayheadKey] = useState(0);
  const [timeSignature, setTimeSignature] = useState<[number, number]>(
    initialPersisted.timeSignature
  );
  const [metronomeVolume, setMetronomeVolume] = useState(initialPersisted.metronomeVolume);

  const [playerState, setPlayerState] = useState<PlayerSnapshot>({
    isPlaying: false,
    currentTimeMs: 0,
    durationMs: 0,
    playbackRate: 1,
    mode: 'free',
  });

  const midiPlayer = useMemo(
    () => new MidiPlayer(midiEngine, (snap) => setPlayerState(snap), metronome),
    [midiEngine, metronome]
  );

  const getPlayerTimeMs = useCallback(() => midiPlayer.getCurrentTimeMs(), [midiPlayer]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioUnlockedRef = useRef(false);
  const metronomeEnabledRef = useRef(metronomeEnabled);
  metronomeEnabledRef.current = metronomeEnabled;
  const unlockAudio = useCallback(() => {
    if (!audioUnlockedRef.current) {
      audioEngine.unlock();
      metronome.unlock();
      audioUnlockedRef.current = true;
    }
  }, [audioEngine, metronome]);

  // Eagerly unlock & warm up Ultra-Low Latency AudioContext + Wave 1 samples on first interaction anywhere
  useEffect(() => {
    const onFirstGesture = () => {
      unlockAudio();
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, [unlockAudio]);

  // Connect AudioEngine & Chord HUD to MidiEngine
  useEffect(() => {
    let hudTimer: number | null = null;

    const refreshChordHud = () => {
      if (hudTimer !== null) return;
      hudTimer = window.setTimeout(() => {
        hudTimer = null;
        const activeNotes: number[] = [];
        for (let n = 0; n < 128; n++) {
          if (midiEngine.keyVelocities[n] > 0 || midiEngine.sustainedNotes[n] === 1) {
            activeNotes.push(n);
          }
        }
        const nextChord = detectChord(activeNotes);
        setChord((prev) => {
          if (prev === null && nextChord === null) return prev;
          if (
            prev !== null &&
            nextChord !== null &&
            prev.name === nextChord.name &&
            prev.notes.length === nextChord.notes.length
          ) {
            return prev;
          }
          return nextChord;
        });
        if (activePageRef.current === 'studio') {
          if (midiEngine.lastEventTime > 0) {
            const nextLat = Math.round(midiEngine.lastHardwareLatencyMs);
            setLatencyMs((prev) => (prev === nextLat ? prev : nextLat));
          }
          const audioLat = audioEngine.getAudioLatencyMs();
          if (audioLat) {
            setAudioLatencyMs((prev) => (prev === audioLat.totalMs ? prev : audioLat.totalMs));
            setTrimSavedMs((prev) =>
              prev === audioLat.avgTrimSavedMs ? prev : audioLat.avgTrimSavedMs
            );
          }
        }
      }, 16);
    };

    const unsubOn = midiEngine.onNoteOn((note, velocity, _ts, source, audioDelaySec) => {
      if (nativeActiveRef.current) {
        if (!isMirroringNativeMidiRef.current) {
          const skipDupHw = source === 'midi' && nativeHasDirectMidiRef.current;
          if (!skipDupHw && (source !== 'player' || !mutePlayerAudioRef.current)) {
            nativeBridge.sendNoteOn(note, velocity, audioDelaySec);
          }
        }
      } else if (source !== 'player' || !mutePlayerAudioRef.current) {
        audioEngine.noteOn(note, velocity, audioDelaySec);
      }
      refreshChordHud();
    });

    const unsubOff = midiEngine.onNoteOff((note, _ts, source, audioDelaySec) => {
      if (nativeActiveRef.current) {
        if (!isMirroringNativeMidiRef.current) {
          const skipDupHw = source === 'midi' && nativeHasDirectMidiRef.current;
          if (!skipDupHw && (source !== 'player' || !mutePlayerAudioRef.current)) {
            nativeBridge.sendNoteOff(note, audioDelaySec);
          }
        }
      } else if (source !== 'player' || !mutePlayerAudioRef.current) {
        audioEngine.noteOff(note, audioDelaySec);
      }
      refreshChordHud();
    });

    const unsubSustain = midiEngine.onSustain((pressed, _ts, source, audioDelaySec, value) => {
      if (nativeActiveRef.current) {
        if (!isMirroringNativeMidiRef.current) {
          const skipDupHw = source === 'midi' && nativeHasDirectMidiRef.current;
          if (!skipDupHw && (source !== 'player' || !mutePlayerAudioRef.current)) {
            nativeBridge.sendSustain(pressed, audioDelaySec, value);
          }
        }
      } else if (source !== 'player' || !mutePlayerAudioRef.current) {
        audioEngine.setSustain(pressed, audioDelaySec, false, value);
      }
      refreshChordHud();
    });

    const unsubNativeStatus = nativeBridge.onStatus((st) => {
      setNativeStatus(st);
      if (st.running) {
        audioEngine.stopAll();
      }
    });

    const unsubNativeMidi = nativeBridge.onHardwareMidi((ev) => {
      const now = performance.now();
      isMirroringNativeMidiRef.current = true;
      try {
        if (ev.kind === 'on' && ev.note !== undefined) {
          midiEngine.triggerNoteOn(ev.note, ev.velocity ?? 96, now, 'midi');
        } else if (ev.kind === 'off' && ev.note !== undefined) {
          midiEngine.triggerNoteOff(ev.note, now, 'midi');
        } else if (ev.kind === 'sustain') {
          midiEngine.triggerSustain(Boolean(ev.down), now, 'midi', 0, ev.value);
        }
      } finally {
        isMirroringNativeMidiRef.current = false;
      }
    });

    // Silently re-attach if Native Studio Engine is already running on localhost:5404
    void nativeBridge
      .fetchDevices()
      .then((res) => {
        if (res.status?.running) {
          nativeBridge.connectWs();
        }
      })
      .catch(() => {});

    const unsubDev = midiEngine.onDeviceChange((list, supported, err) => {
      setDevices(list);
      setMidiSupported(supported);
      setMidiError(err);
    });
    const unsubOutDev = midiEngine.onOutputDeviceChange((outs) => {
      setOutputDevices(outs);
      setSelectedOutput(midiEngine.getSelectedOutput());
    });

    void midiEngine.init();
    const unsubSamples = audioEngine.onSampleStatus((st) => setSampleStatus(st));
    const unsubSf2 = audioEngine.onSoundFontChange((info) => setSf2Info(info));

    // Unthrottled Web Worker timer (15ms) keeps Piano playback, Both-mode sync, A-B loop & metronome
    // running continuously in background tabs/minimized windows (immune to Chrome's 1000ms throttling).
    const runBackgroundTick = () => {
      if (!document.hidden) return;
      const now = performance.now();
      if (ytSyncedRef.current && audioSourceModeRef.current !== 'piano' && isPlayingRef.current) {
        const ytSec = ytPlayerRef.current?.getCurrentTimeSec();
        if (ytSec !== null && ytSec !== undefined && Number.isFinite(ytSec)) {
          const targetMidiMs = ytSec * 1000 - activeYoutubeOffsetMsRef.current;
          midiPlayer.syncExternalClock(targetMidiMs, now, false);
        }
      }
      midiPlayer.tick(now);
    };

    let bgWorker: Worker | null = null;
    let bgWorkerUrl: string | null = null;
    let bgFallbackTimer: number | null = null;

    try {
      const workerCode = `
        let timerId = null;
        self.onmessage = function(e) {
          if (e.data === 'start' && timerId === null) {
            timerId = setInterval(function() { self.postMessage(0); }, 15);
          } else if (e.data === 'stop' && timerId !== null) {
            clearInterval(timerId);
            timerId = null;
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      bgWorkerUrl = URL.createObjectURL(blob);
      bgWorker = new Worker(bgWorkerUrl);
      bgWorker.onmessage = runBackgroundTick;
      if (document.hidden) {
        bgWorker.postMessage('start');
      }
    } catch {
      bgFallbackTimer = window.setInterval(runBackgroundTick, 20);
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        bgWorker?.postMessage('start');
      } else {
        bgWorker?.postMessage('stop');
        if (isPlayingRef.current) {
          audioEngine.unlock();
          // Re-sync muted YouTube companion video & snap sheet music back onto live orange playhead
          if (ytSyncedRef.current && audioSourceModeRef.current === 'piano') {
            const curMs = midiPlayer.getCurrentTimeMs();
            ytPlayerRef.current?.seekToSeconds(
              Math.max(0, (curMs + activeYoutubeOffsetMsRef.current) / 1000)
            );
            ytPlayerRef.current?.play();
          }
          setFocusPlayheadKey((k) => k + 1);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      unsubOn();
      unsubOff();
      unsubSustain();
      unsubNativeStatus();
      unsubNativeMidi();
      nativeBridge.disconnectWs();
      unsubDev();
      unsubOutDev();
      unsubSamples();
      unsubSf2();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (bgWorker) {
        bgWorker.postMessage('stop');
        bgWorker.terminate();
      }
      if (bgWorkerUrl) {
        URL.revokeObjectURL(bgWorkerUrl);
      }
      if (bgFallbackTimer !== null) {
        clearInterval(bgFallbackTimer);
      }
      metronome.stopFreeMode();
      if (hudTimer !== null) clearTimeout(hudTimer);
    };
  }, [midiEngine, audioEngine, nativeBridge, metronome, midiPlayer]);

  // Sync audio source mode (YouTube-only / Both / Piano-only) & A-B loop jump callback
  useEffect(() => {
    const ytSynced = Boolean(ytPlayerOpen && activeYoutubeVideoId);
    ytSyncedRef.current = ytSynced;
    const shouldMuteMidiPlayback = ytSynced && audioSourceMode === 'youtube';
    mutePlayerAudioRef.current = shouldMuteMidiPlayback;
    if (shouldMuteMidiPlayback) {
      audioEngine.stopAll();
    } else if (midiEngine.sustainPedal) {
      // If user switches from YT Audio -> Piano/Both mid-bar while pedal is down, engage sustain immediately
      audioEngine.setSustain(true, 0, true);
    }
    midiPlayer.setExternalClockMode(ytSynced && audioSourceMode !== 'piano');
    midiPlayer.setOnLoopJump((loopStartMs) => {
      if (ytSyncedRef.current) {
        ytPlayerRef.current?.seekToSeconds(
          Math.max(0, (loopStartMs + activeYoutubeOffsetMsRef.current) / 1000)
        );
      }
    });
    return () => {
      midiPlayer.setOnLoopJump(undefined);
    };
  }, [ytPlayerOpen, activeYoutubeVideoId, audioSourceMode, audioEngine, midiPlayer]);

  // Refresh live MIDI & Web Audio latency telemetry when viewing Studio page
  useEffect(() => {
    if (activePage !== 'studio') return;
    unlockAudio();
    const syncTelemetry = () => {
      if (midiEngine.lastEventTime > 0) {
        setLatencyMs(Math.round(midiEngine.lastHardwareLatencyMs));
      }
      const audioLat = audioEngine.getAudioLatencyMs();
      if (audioLat) {
        setAudioLatencyMs(audioLat.totalMs);
        setTrimSavedMs(audioLat.avgTrimSavedMs);
      }
    };
    syncTelemetry();
    const timer = window.setTimeout(syncTelemetry, 180);
    return () => window.clearTimeout(timer);
  }, [activePage, audioLatencyMode, midiEngine, audioEngine, unlockAudio]);

  const handleLoopRangeChange = useCallback(
    (startMs: number | null, endMs: number | null) => {
      midiPlayer.setLoopRange(startMs, endMs);
    },
    [midiPlayer]
  );

  // Sync audio & metronome engines with persisted settings and save changes to localStorage
  useEffect(() => {
    audioEngine.setEnabled(audioEnabled);
    audioEngine.setPreset(soundPreset);
    audioEngine.setVoicing(pianoVoicing);
    audioEngine.setAcousticSpace(acousticSpace);
    audioEngine.setSympatheticResonance(sympatheticResonance);
    audioEngine.setVolume(volume);
    audioEngine.setReverbMix(reverbMix);
    metronome.setVolume(metronomeVolume);
    metronome.beatsPerBar = timeSignature[0];
    metronome.beatUnit = timeSignature[1];
  }, [
    audioEngine,
    metronome,
    audioEnabled,
    soundPreset,
    pianoVoicing,
    acousticSpace,
    sympatheticResonance,
    volume,
    reverbMix,
    metronomeVolume,
    timeSignature,
  ]);

  useEffect(() => {
    savePersistedSettings({
      visualizer: settings,
      audioEnabled,
      soundPreset,
      pianoVoicing,
      acousticSpace,
      sympatheticResonance,
      volume,
      reverbMix,
      metronomeVolume,
      timeSignature,
      keyboardPlayEnabled,
      keyboardOctaveShift,
    });
  }, [
    settings,
    audioEnabled,
    soundPreset,
    pianoVoicing,
    acousticSpace,
    sympatheticResonance,
    volume,
    reverbMix,
    metronomeVolume,
    timeSignature,
    keyboardPlayEnabled,
    keyboardOctaveShift,
  ]);

  const handlePianoVoicingChange = useCallback(
    (v: PianoVoicing) => {
      unlockAudio();
      setPianoVoicing(v);
      const prof = PIANO_VOICINGS[v];
      if (prof) {
        setAcousticSpace(prof.recommendedSpace);
        setSympatheticResonance(prof.sympatheticDefault);
      }
      if (nativeActiveRef.current) {
        void nativeBridge.updateParams({
          voicing: v,
          acoustic_space: prof?.recommendedSpace,
        });
      }
    },
    [nativeBridge, unlockAudio]
  );

  const handleAcousticSpaceChange = useCallback(
    (s: AcousticSpace) => {
      unlockAudio();
      setAcousticSpace(s);
      if (nativeActiveRef.current) {
        void nativeBridge.updateParams({ acoustic_space: s });
      }
    },
    [nativeBridge, unlockAudio]
  );

  const handleResetDefaults = useCallback(() => {
    clearPersistedSettings();
    const defaults = createDefaultAppSettings();
    setSettings(defaults.visualizer);
    setAudioEnabled(defaults.audioEnabled);
    setSoundPreset(defaults.soundPreset);
    setPianoVoicing(defaults.pianoVoicing);
    setAcousticSpace(defaults.acousticSpace);
    setSympatheticResonance(defaults.sympatheticResonance);
    setVolume(defaults.volume);
    setReverbMix(defaults.reverbMix);
    setMetronomeVolume(defaults.metronomeVolume);
    setTimeSignature(defaults.timeSignature);
    setKeyboardPlayEnabled(defaults.keyboardPlayEnabled);
    setKeyboardOctaveShift(defaults.keyboardOctaveShift);
  }, []);

  const isPlayingRef = useRef(playerState.isPlaying);
  isPlayingRef.current = playerState.isPlaying;

  // Computer Keyboard input (2+ octaves via physical key codes + Space for Sustain + [ / ] for Octave)
  useEffect(() => {
    const heldCodes = new Map<string, number>();
    let spaceSustainHeld = false;

    const releaseAllHeld = () => {
      const now = performance.now();
      if (heldCodes.size > 0) {
        heldCodes.forEach((note) => {
          midiEngine.triggerNoteOff(note, now, 'keyboard');
        });
        heldCodes.clear();
      }
      if (spaceSustainHeld) {
        spaceSustainHeld = false;
        midiEngine.triggerSustain(false, now);
      }
    };

    const handleSharedShortcut = (e: KeyboardEvent): boolean => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navigateTo(activePageRef.current === 'library' ? 'play' : 'library');
        return true;
      }
      if (e.key === 'Escape') {
        if (settings.zenMode) {
          setSettings((prev) => ({ ...prev, zenMode: false }));
          return true;
        }
        if (activePageRef.current !== 'play') {
          e.preventDefault();
          navigateTo('play');
          return true;
        }
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return true;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return true;

      if (e.code === 'Space' && activeSong) {
        e.preventDefault();
        if (!e.repeat) {
          unlockAudio();
          setFocusPlayheadKey((k) => k + 1);
          if (isPlayingRef.current) {
            midiPlayer.pause();
            if (ytSyncedRef.current) ytPlayerRef.current?.pause();
          } else if (ytSyncedRef.current && audioSourceModeRef.current !== 'piano') {
            const activeLoop = midiPlayer.getLoopRange();
            if (activeLoop && midiPlayer.getCurrentTimeMs() >= activeLoop.endMs - 30) {
              midiPlayer.seek(activeLoop.startMs);
            }
            const targetSec = Math.max(
              0,
              (midiPlayer.getCurrentTimeMs() + activeYoutubeOffsetMsRef.current) / 1000
            );
            const curYt = ytPlayerRef.current?.getCurrentTimeSec();
            if (curYt === null || curYt === undefined || Math.abs(curYt - targetSec) > 0.25) {
              ytPlayerRef.current?.seekToSeconds(targetSec);
            }
            // Wait for YouTube PLAYING callback to start midiPlayer on the exact millisecond audio begins!
            ytPlayerRef.current?.play();
          } else {
            const activeLoop = midiPlayer.getLoopRange();
            if (activeLoop && midiPlayer.getCurrentTimeMs() >= activeLoop.endMs - 30) {
              midiPlayer.seek(activeLoop.startMs);
            }
            if (ytSyncedRef.current) {
              const targetSec = Math.max(
                0,
                (midiPlayer.getCurrentTimeMs() + activeYoutubeOffsetMsRef.current) / 1000
              );
              ytPlayerRef.current?.seekToSeconds(targetSec);
              ytPlayerRef.current?.play();
            }
            midiPlayer.play();
          }
        }
        return true;
      }

      if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && activeSong) {
        e.preventDefault();
        setFocusPlayheadKey((k) => k + 1);
        const nowMs = getPlayerTimeMs();
        if (e.shiftKey) {
          const beatsPerBar = activeSong.timeSignature[0] || 4;
          const beatUnit = activeSong.timeSignature[1] || 4;
          const beatMs = (60000 / Math.max(30, activeSong.bpm || 120)) * (4 / beatUnit);
          const stepMs = beatMs * beatsPerBar;
          const eps = Math.min(15, stepMs * 0.1);
          const snappedMs =
            e.code === 'ArrowRight'
              ? Math.floor((nowMs + eps) / stepMs + 1) * stepMs
              : Math.ceil((nowMs - eps) / stepMs - 1) * stepMs;
          const clampedBarMs = Math.max(0, Math.min(activeSong.durationMs, snappedMs));
          midiPlayer.seek(clampedBarMs);
          if (ytSyncedRef.current) {
            ytPlayerRef.current?.seekToSeconds(
              Math.max(0, (clampedBarMs + activeYoutubeOffsetMsRef.current) / 1000)
            );
          }
          return true;
        }

        const notes = activeSong.notes;
        const chordTolMs = 25;
        let targetMs = nowMs;

        if (e.code === 'ArrowRight') {
          const next = notes.find((n) => n.startTimeMs > nowMs + chordTolMs);
          targetMs = next ? next.startTimeMs : activeSong.durationMs;
        } else {
          let prevIdx = -1;
          for (let i = notes.length - 1; i >= 0; i--) {
            if (notes[i].startTimeMs < nowMs - chordTolMs) {
              prevIdx = i;
              break;
            }
          }
          if (prevIdx >= 0) {
            const anchorTime = notes[prevIdx].startTimeMs;
            while (prevIdx > 0 && notes[prevIdx - 1].startTimeMs >= anchorTime - chordTolMs) {
              prevIdx--;
            }
            targetMs = notes[prevIdx].startTimeMs;
          } else {
            targetMs = 0;
          }
        }

        const clampedNoteMs = Math.max(0, Math.min(activeSong.durationMs, targetMs));
        midiPlayer.seek(clampedNoteMs);
        if (ytSyncedRef.current) {
          ytPlayerRef.current?.seekToSeconds(
            Math.max(0, (clampedNoteMs + activeYoutubeOffsetMsRef.current) / 1000)
          );
        }
        return true;
      }

      return false;
    };

    if (!keyboardPlayEnabled) {
      releaseAllHeld();
      const onGlobalKeyDown = (e: KeyboardEvent) => {
        handleSharedShortcut(e);
      };
      window.addEventListener('keydown', onGlobalKeyDown);
      return () => window.removeEventListener('keydown', onGlobalKeyDown);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (handleSharedShortcut(e)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          spaceSustainHeld = true;
          unlockAudio();
          midiEngine.triggerSustain(true, performance.now());
        }
        return;
      }

      if (e.code === 'BracketLeft' && !e.repeat) {
        setKeyboardOctaveShift((prev) => Math.max(-2, prev - 1));
        return;
      }

      if (e.code === 'BracketRight' && !e.repeat) {
        setKeyboardOctaveShift((prev) => Math.min(2, prev + 1));
        return;
      }

      const baseNote = KEYBOARD_CODE_MAP[e.code];
      if (baseNote !== undefined && !e.repeat && !heldCodes.has(e.code)) {
        const shiftedNote = baseNote + keyboardOctaveShift * 12;
        if (shiftedNote >= 21 && shiftedNote <= 108) {
          heldCodes.set(e.code, shiftedNote);
          unlockAudio();
          midiEngine.triggerNoteOn(shiftedNote, 96, performance.now(), 'keyboard');
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        if (!activeSong && spaceSustainHeld) {
          spaceSustainHeld = false;
          midiEngine.triggerSustain(false, performance.now());
        }
        return;
      }
      const heldNote = heldCodes.get(e.code);
      if (heldNote !== undefined) {
        heldCodes.delete(e.code);
        midiEngine.triggerNoteOff(heldNote, performance.now(), 'keyboard');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllHeld);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAllHeld);
      releaseAllHeld();
    };
  }, [
    midiEngine,
    midiPlayer,
    getPlayerTimeMs,
    unlockAudio,
    settings.zenMode,
    keyboardPlayEnabled,
    keyboardOctaveShift,
    activeSong,
    navigateTo,
  ]);

  const handleUploadMidi = async (file: File) => {
    try {
      unlockAudio();
      const buf = await file.arrayBuffer();
      const parsed = parseMidiFile(buf, file.name);
      setActiveSong(parsed);
      setActiveLibrarySongId(null);
      setActiveYoutubeVideoId(null);
      setActiveYoutubeOffsetMs(0);
      setYtPlayerOpen(false);
      setAudioSourceMode('piano');
      setTimeSignature(parsed.timeSignature);
      metronome.bpm = parsed.bpm;
      metronome.beatsPerBar = parsed.timeSignature[0];
      metronome.beatUnit = parsed.timeSignature[1];
      metronome.stopFreeMode();

      midiPlayer.loadSong(parsed);
      midiPlayer.setPlaybackRate(1);
      midiPlayer.setMode('playalong');
      setSheetOpen(true);
      setFocusPlayheadKey((k) => k + 1);
      navigateTo('play');

      // Silently auto-save uploaded .mid into the local SQLite Library (non-blocking)
      const detected = detectSongKey(parsed);
      void uploadMidiToLibrary(buf, file.name, 'upload', detected?.displayName)
        .then((saved) => {
          setActiveLibrarySongId(saved.id);
          setLibraryRefreshKey((k) => k + 1);
        })
        .catch(() => {
          // Local AI/DB server may be offline — playback still works seamlessly
        });
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Unable to read MIDI file.');
    }
  };

  const handleSwitchFreePlay = useCallback(() => {
    ytPlayerRef.current?.pause();
    setActiveSong(null);
    setActiveLibrarySongId(null);
    setActiveYoutubeVideoId(null);
    setActiveYoutubeOffsetMs(0);
    setYtPlayerOpen(false);
    setAudioSourceMode('piano');
    setSheetOpen(false);
    midiPlayer.loadSong(null);
    midiPlayer.setPlaybackRate(1);
    midiPlayer.setMode('free');
    audioEngine.stopAll();
    navigateTo('play');
  }, [audioEngine, midiPlayer, navigateTo]);

  const handleSeek = useCallback(
    (ms: number) => {
      midiPlayer.seek(ms);
      if (ytSyncedRef.current) {
        ytPlayerRef.current?.seekToSeconds(
          Math.max(0, (ms + activeYoutubeOffsetMsRef.current) / 1000)
        );
      }
    },
    [midiPlayer]
  );
  const handleToggleSheet = useCallback(() => setSheetOpen((v) => !v), []);
  const handlePlayPause = useCallback(() => {
    unlockAudio();
    if (isPlayingRef.current) {
      midiPlayer.pause();
      if (ytSyncedRef.current) ytPlayerRef.current?.pause();
    } else if (ytSyncedRef.current && audioSourceModeRef.current !== 'piano') {
      const activeLoop = midiPlayer.getLoopRange();
      if (activeLoop && midiPlayer.getCurrentTimeMs() >= activeLoop.endMs - 30) {
        midiPlayer.seek(activeLoop.startMs);
      }
      const targetSec = Math.max(
        0,
        (midiPlayer.getCurrentTimeMs() + activeYoutubeOffsetMsRef.current) / 1000
      );
      const curYt = ytPlayerRef.current?.getCurrentTimeSec();
      if (curYt === null || curYt === undefined || Math.abs(curYt - targetSec) > 0.25) {
        ytPlayerRef.current?.seekToSeconds(targetSec);
      }
      ytPlayerRef.current?.play();
      setFocusPlayheadKey((k) => k + 1);
    } else {
      const activeLoop = midiPlayer.getLoopRange();
      if (activeLoop && midiPlayer.getCurrentTimeMs() >= activeLoop.endMs - 30) {
        midiPlayer.seek(activeLoop.startMs);
      }
      if (ytSyncedRef.current) {
        const curMs = midiPlayer.getCurrentTimeMs();
        ytPlayerRef.current?.seekToSeconds(
          Math.max(0, (curMs + activeYoutubeOffsetMsRef.current) / 1000)
        );
        ytPlayerRef.current?.play();
      }
      midiPlayer.play();
      setFocusPlayheadKey((k) => k + 1);
    }
  }, [midiPlayer, unlockAudio]);
  const handleStop = useCallback(() => {
    midiPlayer.stop();
    if (ytSyncedRef.current) {
      const off = activeYoutubeOffsetMsRef.current;
      if (off < 0) {
        midiPlayer.seek(Math.max(0, -off));
      }
      ytPlayerRef.current?.pause();
      ytPlayerRef.current?.seekToSeconds(Math.max(0, off / 1000));
    }
  }, [midiPlayer]);

  const handleYtPlayStateChange = useCallback(
    (playing: boolean) => {
      if (playing) {
        if (!isPlayingRef.current) midiPlayer.play();
      } else {
        if (isPlayingRef.current) midiPlayer.pause();
      }
    },
    [midiPlayer]
  );

  const handleYtTimeSync = useCallback(
    (ytTimeSec: number, forceJump = false) => {
      const targetMidiMs = ytTimeSec * 1000 - activeYoutubeOffsetMsRef.current;
      const deltaMs = Math.abs(targetMidiMs - midiPlayer.getCurrentTimeMs());
      midiPlayer.syncExternalClock(targetMidiMs, performance.now(), forceJump);
      if (forceJump && deltaMs > 300) {
        setFocusPlayheadKey((k) => k + 1);
      }
    },
    [midiPlayer]
  );

  const handleYtSkipSeconds = useCallback(
    (deltaSec: number) => {
      const maxDur = activeSong?.durationMs ?? 0;
      const nextMs = Math.max(0, Math.min(maxDur, midiPlayer.getCurrentTimeMs() + deltaSec * 1000));
      handleSeek(nextMs);
    },
    [activeSong, midiPlayer, handleSeek]
  );

  const handleCloseYtPlayer = useCallback(() => {
    ytPlayerRef.current?.pause();
    setYtPlayerOpen(false);
    setAudioSourceMode('piano');
    setFocusPlayheadKey((k) => k + 1);
  }, []);

  const handleToggleYtPlayer = useCallback(() => {
    if (ytPlayerOpen) {
      handleCloseYtPlayer();
    } else {
      setSheetOpen(true);
      setYtPlayerOpen(true);
      setAudioSourceMode('youtube');
      setFocusPlayheadKey((k) => k + 1);
      requestAnimationFrame(() => {
        const curMs = midiPlayer.getCurrentTimeMs();
        ytPlayerRef.current?.seekToSeconds(
          Math.max(0, (curMs + activeYoutubeOffsetMsRef.current) / 1000)
        );
        if (isPlayingRef.current) ytPlayerRef.current?.play();
      });
    }
  }, [ytPlayerOpen, handleCloseYtPlayer, midiPlayer]);

  const handleChangeAudioSourceMode = useCallback(
    (nextMode: AudioSourceMode) => {
      // Update audio routing refs synchronously inside the click gesture so there is zero frame gap
      if (nextMode !== 'youtube') {
        unlockAudio();
      }
      audioSourceModeRef.current = nextMode;
      const shouldMuteMidi = ytSyncedRef.current && nextMode === 'youtube';
      mutePlayerAudioRef.current = shouldMuteMidi;
      if (shouldMuteMidi) {
        audioEngine.stopAll();
      }
      midiPlayer.setExternalClockMode(ytSyncedRef.current && nextMode !== 'piano');
      setAudioSourceMode(nextMode);

      if (!ytSyncedRef.current) return;

      const ytPlaying = Boolean(ytPlayerRef.current?.isVideoPlaying());
      const shouldKeepPlaying = isPlayingRef.current || ytPlaying;

      if (nextMode === 'piano') {
        // Hand master clock smoothly from YouTube -> MidiPlayer without pausing or dropping notes
        const ytSec = ytPlayerRef.current?.getCurrentTimeSec();
        if (ytSec !== null && ytSec !== undefined && Number.isFinite(ytSec)) {
          const targetMidiMs = ytSec * 1000 - activeYoutubeOffsetMsRef.current;
          if (Math.abs(targetMidiMs - midiPlayer.getCurrentTimeMs()) > 120) {
            midiPlayer.syncExternalClock(targetMidiMs, performance.now(), true);
          }
        }
        if (shouldKeepPlaying) {
          if (!isPlayingRef.current) {
            midiPlayer.play();
          }
          if (!ytPlaying) {
            ytPlayerRef.current?.play();
          }
        }
      } else {
        // Switching to 'youtube' or 'both': ONLY seek YouTube if genuinely drifted (> 0.35s)
        // so switching YT Audio <-> Both never triggers pointless YouTube re-buffering or pauses!
        const curMs = midiPlayer.getCurrentTimeMs();
        const targetSec = Math.max(0, (curMs + activeYoutubeOffsetMsRef.current) / 1000);
        const curYtSec = ytPlayerRef.current?.getCurrentTimeSec();
        if (curYtSec === null || curYtSec === undefined || Math.abs(curYtSec - targetSec) > 0.35) {
          ytPlayerRef.current?.seekToSeconds(targetSec);
        }
        if (shouldKeepPlaying) {
          if (!isPlayingRef.current) {
            midiPlayer.play();
          }
          if (!ytPlaying) {
            ytPlayerRef.current?.play();
          }
        }
      }
    },
    [audioEngine, midiPlayer, unlockAudio]
  );
  const handleToggleMetronome = useCallback(() => {
    const next = !metronomeEnabledRef.current;
    metronomeEnabledRef.current = next;
    setMetronomeEnabled(next);
    metronome.enabled = next;
    if (next) {
      metronome.unlock();
      metronome.resetSongSync();
      // If song is currently paused, start free-tempo clicking immediately so user hears the tempo right away;
      // pressing Play automatically stops free mode and locks clicks to the exact song beat grid.
      if (!isPlayingRef.current) {
        metronome.startFreeMode();
      }
    } else {
      metronome.stopFreeMode();
      metronome.resetSongSync();
    }
  }, [metronome]);
  const handleReverbChange = useCallback(
    (mix: number) => {
      setReverbMix(mix);
      audioEngine.setReverbMix(mix);
    },
    [audioEngine]
  );

  const runYoutubeTranscribe = async (
    rawUrl: string,
    mode: YoutubeTranscribeMode,
    forceRetranscribe = false
  ) => {
    if (!rawUrl.trim() || ytLoading) return;
    setYtError(null);
    setYtLoading(true);
    setYtProgress({
      progress: 2,
      stage: forceRetranscribe
        ? 'Starting fresh YouTube transcription...'
        : 'Connecting to AI Server...',
    });
    try {
      unlockAudio();
      const { title, buffer, songId, youtubeVideoId, youtubeOffsetMs } = await transcribeYoutubeUrl(
        rawUrl.trim(),
        (p) => {
          setYtProgress(p);
        },
        mode,
        forceRetranscribe
      );
      const parsed = parseMidiFile(buffer, title);
      setActiveSong(parsed);
      setActiveLibrarySongId(songId);
      setLibraryRefreshKey((k) => k + 1);
      setTimeSignature(parsed.timeSignature);
      metronome.bpm = parsed.bpm;
      metronome.beatsPerBar = parsed.timeSignature[0];
      metronome.beatUnit = parsed.timeSignature[1];
      metronome.stopFreeMode();

      midiPlayer.loadSong(parsed);
      midiPlayer.setPlaybackRate(1);
      midiPlayer.setMode('playalong');

      if (youtubeVideoId) {
        setActiveYoutubeVideoId(youtubeVideoId);
        setActiveYoutubeOffsetMs(youtubeOffsetMs);
        activeYoutubeOffsetMsRef.current = youtubeOffsetMs;
        setYtPlayerOpen(true);
        setAudioSourceMode('youtube');
        audioSourceModeRef.current = 'youtube';
        mutePlayerAudioRef.current = true;
        ytSyncedRef.current = true;
        midiPlayer.setExternalClockMode(true);
        if (youtubeOffsetMs < 0) {
          midiPlayer.seek(Math.max(0, -youtubeOffsetMs));
        }
        // Hold midiPlayer cleanly until YouTube emits PLAYING (zero startup buffer desync!)
        requestAnimationFrame(() => {
          ytPlayerRef.current?.seekToSeconds(Math.max(0, youtubeOffsetMs / 1000));
          ytPlayerRef.current?.play();
        });
      } else {
        setActiveYoutubeVideoId(null);
        setActiveYoutubeOffsetMs(0);
        setYtPlayerOpen(false);
        setAudioSourceMode('piano');
        midiPlayer.play();
      }

      setYtUrl('');
      setSheetOpen(true);
      setFocusPlayheadKey((k) => k + 1);
      navigateTo('play');
    } catch (err) {
      setYtError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to AI Server (please run server/start_ai.bat)'
      );
    } finally {
      setYtLoading(false);
      setYtProgress(null);
    }
  };

  const isYoutubeUrl = /(?:youtube\.com\/|youtu\.be\/)/i.test(ytUrl.trim());

  const humanizeTranscribeStage = (rawStage: string): string => {
    const clean = rawStage.replace(/\s*\(\d+%\)\.{0,3}$/, '').trim();
    if (/de-?reverb|ลดเสียงก้อง/i.test(clean)) return 'Cleaning room reverb (Mel-Band RoFormer)...';
    if (/bs-?roformer/i.test(clean)) return 'Isolating clean stereo stem (BS-RoFormer GPU)...';
    if (/transkun/i.test(clean)) return 'Transcribing 44.1kHz stereo piano (Transkun V2)...';
    if (/ensemble|ผสานผล/i.test(clean)) return 'Fusing Dual-Model Ensemble (Transkun V2 + CRNN)...';
    if (/cqt|ฮาร์มอนิก/i.test(clean)) return 'Verifying overtones & filtering ghosts (CQT)...';
    if (/viterbi|beat this/i.test(clean)) return 'Aligning beats & splitting hands (Viterbi DP)...';
    if (/fcpe|วิเคราะห์ระดับเสียงร้อง/i.test(clean)) return 'Tracking vocal pitch (FCPE GPU)...';
    if (/จัดกลุ่มพยางค์|ตัดลูกคอ|เมโลดี้เสียงร้อง/i.test(clean)) return 'Transcribing vocal melody notes...';
    if (/แยกเฉพาะเสียงร้อง|โหมดแกะเสียงร้อง/i.test(clean)) return 'Isolating vocal stem from mix...';
    if (/demucs|htdemucs/i.test(clean)) return 'Isolating piano stem from audio...';
    if (/ดาวน์โหลด|yt-dlp|download|fetching/i.test(clean)) return 'Fetching audio from YouTube...';
    if (/transcrib|crnn|แกะโน้ต|วิเคราะห์โน้ต/i.test(clean)) return 'Transcribing piano notes & sustain pedal...';
    if (/บันทึก|save|library/i.test(clean)) return 'Saving to song library...';
    return clean;
  };

  const handleTranscribeYoutube = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isYoutubeUrl) return;
    await runYoutubeTranscribe(ytUrl, ytMode, false);
  };

  const handleSelectLibrarySong = async (libSong: LibrarySong) => {
    try {
      unlockAudio();
      const { title, buffer } = await fetchLibrarySongMidi(libSong.id);
      const parsed = parseMidiFile(buffer, title);
      if (libSong.bpm_override && libSong.bpm_override >= 30 && libSong.bpm_override <= 300) {
        parsed.bpm = Math.round(libSong.bpm_override);
      }
      parsed.name = libSong.title;
      setActiveSong(parsed);
      setActiveLibrarySongId(libSong.id);
      setLibraryRefreshKey((k) => k + 1);
      setTimeSignature(parsed.timeSignature);
      metronome.bpm = parsed.bpm;
      metronome.beatsPerBar = parsed.timeSignature[0];
      metronome.beatUnit = parsed.timeSignature[1];
      metronome.stopFreeMode();

      midiPlayer.loadSong(parsed);
      midiPlayer.setPlaybackRate(1);
      midiPlayer.setMode('playalong');

      if (libSong.youtube_video_id) {
        const offset = Math.round(libSong.youtube_offset_ms ?? 0);
        setActiveYoutubeVideoId(libSong.youtube_video_id);
        setActiveYoutubeOffsetMs(offset);
        activeYoutubeOffsetMsRef.current = offset;
        setYtPlayerOpen(true);
        setAudioSourceMode('youtube');
        audioSourceModeRef.current = 'youtube';
        mutePlayerAudioRef.current = true;
        ytSyncedRef.current = true;
        midiPlayer.setExternalClockMode(true);
        if (offset < 0) {
          midiPlayer.seek(Math.max(0, -offset));
        }
        // Hold midiPlayer cleanly until YouTube emits PLAYING (zero startup buffer desync!)
        requestAnimationFrame(() => {
          ytPlayerRef.current?.seekToSeconds(Math.max(0, offset / 1000));
          ytPlayerRef.current?.play();
        });
      } else {
        setActiveYoutubeVideoId(null);
        setActiveYoutubeOffsetMs(0);
        setYtPlayerOpen(false);
        setAudioSourceMode('piano');
        midiPlayer.play();
      }

      setSheetOpen(true);
      setFocusPlayheadKey((k) => k + 1);
      navigateTo('play');
    } catch (err) {
      setYtError(err instanceof Error ? err.message : 'Unable to load song from library');
    }
  };

  const handleUploadSf2 = async (file: File) => {
    setSf2Error(null);
    setSf2Loading(true);
    try {
      unlockAudio();
      await audioEngine.loadSoundFontFile(file);
      setSoundPreset('sf2');
    } catch (err) {
      setSf2Error(err instanceof Error ? err.message : 'Unable to parse .sf2 SoundFont file');
    } finally {
      setSf2Loading(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
      void handleUploadMidi(file);
    } else if (lower.endsWith('.sf2')) {
      void handleUploadSf2(file);
    }
  };

  const toggleAudio = useCallback(() => {
    setAudioEnabled((prev) => {
      const next = !prev;
      audioEngine.setEnabled(next);
      if (next) unlockAudio();
      return next;
    });
  }, [audioEngine, unlockAudio]);

  const handlePresetChange = useCallback(
    (preset: SoundPreset) => {
      unlockAudio();
      setSoundPreset(preset);
      audioEngine.setPreset(preset);
    },
    [audioEngine, unlockAudio]
  );

  const handleVolumeChange = useCallback(
    (v: number) => {
      setVolume(v);
      audioEngine.setVolume(v);
    },
    [audioEngine]
  );

  const handlePanic = useCallback(() => {
    midiEngine.panic();
    audioEngine.stopAll();
    void nativeBridge.panic();
  }, [midiEngine, audioEngine, nativeBridge]);

  const handleEnterZenMode = useCallback(() => {
    navigateTo('play');
    setSettings((prev) => ({ ...prev, zenMode: true }));
  }, [navigateTo]);

  const handleToggleKeyboardPlay = useCallback(() => {
    setKeyboardPlayEnabled((v) => !v);
  }, []);

  const handleSympatheticResonanceChange = useCallback(
    (depth: number) => {
      unlockAudio();
      setSympatheticResonance(depth);
    },
    [unlockAudio]
  );

  const handleImportSf2Click = useCallback(() => {
    sf2InputRef.current?.click();
  }, []);

  const handleSelectSf2Preset = useCallback(
    (idx: number) => {
      audioEngine.setSoundFontPreset(idx);
      handlePresetChange('sf2');
    },
    [audioEngine, handlePresetChange]
  );

  const handleAudioLatencyModeChange = useCallback(
    (m: AudioLatencyMode) => {
      setAudioLatencyMode(m);
      audioEngine.setLatencyMode(m);
    },
    [audioEngine]
  );

  const handleOpenNativeStudio = useCallback(() => {
    navigateTo('audio');
  }, [navigateTo]);

  const handleSelectInput = useCallback(
    (id: string) => {
      setSelectedDevice(id);
      midiEngine.setSelectedDevice(id);
    },
    [midiEngine]
  );

  const handleSelectOutput = useCallback(
    (id: string) => {
      setSelectedOutput(id);
      midiEngine.setSelectedOutput(id);
    },
    [midiEngine]
  );

  const auditionTimerRef = useRef<number | null>(null);
  const auditionNotesRef = useRef<number[]>([]);

  const handleAuditionChord = useCallback(
    (midiNotes: number[], durationMs = 900) => {
      unlockAudio();
      if (auditionTimerRef.current !== null) {
        clearTimeout(auditionTimerRef.current);
        const now = performance.now();
        for (const n of auditionNotesRef.current) {
          midiEngine.triggerNoteOff(n, now, 'keyboard');
        }
      }

      const now = performance.now();
      auditionNotesRef.current = midiNotes;
      for (const n of midiNotes) {
        midiEngine.triggerNoteOn(n, 90, now, 'keyboard');
      }

      auditionTimerRef.current = window.setTimeout(() => {
        const offNow = performance.now();
        for (const n of auditionNotesRef.current) {
          midiEngine.triggerNoteOff(n, offNow, 'keyboard');
        }
        auditionNotesRef.current = [];
        auditionTimerRef.current = null;
      }, durationMs);
    },
    [midiEngine, unlockAudio]
  );

  const handleLoadParsedMidi = useCallback(
    (parsed: ParsedMidiFile) => {
      unlockAudio();
      setActiveSong(parsed);
      setActiveLibrarySongId(null);
      setActiveYoutubeVideoId(null);
      setActiveYoutubeOffsetMs(0);
      setYtPlayerOpen(false);
      setAudioSourceMode('piano');
      midiPlayer.loadSong(parsed);
      midiPlayer.setMode('playalong');
      midiPlayer.play();
      setSheetOpen(true);
      navigateTo('play');
    },
    [midiPlayer, unlockAudio, navigateTo]
  );

  const engineContextValue = useMemo<EngineContextValue>(
    () => ({
      midiEngine,
      audioEngine,
      nativeBridge,
      metronome,
      unlockAudio,
      onAuditionChord: handleAuditionChord,
      onPanic: handlePanic,
    }),
    [midiEngine, audioEngine, nativeBridge, metronome, unlockAudio, handleAuditionChord, handlePanic]
  );

  const studioSettingsContextValue = useMemo<StudioSettingsContextValue>(
    () => ({
      settings,
      setSettings,
      onResetDefaults: handleResetDefaults,
      onEnterZenMode: handleEnterZenMode,
      keyboardPlayEnabled,
      onToggleKeyboardPlay: handleToggleKeyboardPlay,
      keyboardOctaveShift,
    }),
    [
      settings,
      handleResetDefaults,
      handleEnterZenMode,
      keyboardPlayEnabled,
      handleToggleKeyboardPlay,
      keyboardOctaveShift,
    ]
  );

  const audioMidiContextValue = useMemo<AudioMidiContextValue>(
    () => ({
      soundPreset,
      onPresetChange: handlePresetChange,
      pianoVoicing,
      onPianoVoicingChange: handlePianoVoicingChange,
      acousticSpace,
      onAcousticSpaceChange: handleAcousticSpaceChange,
      sympatheticResonance,
      onSympatheticResonanceChange: handleSympatheticResonanceChange,
      sampleStatus,
      audioEnabled,
      onToggleAudio: toggleAudio,
      volume,
      onVolumeChange: handleVolumeChange,
      reverbMix,
      onReverbChange: handleReverbChange,
      sf2Info,
      sf2Loading,
      sf2Error,
      onImportSf2Click: handleImportSf2Click,
      onSelectSf2Preset: handleSelectSf2Preset,
      audioLatencyMode,
      onAudioLatencyModeChange: handleAudioLatencyModeChange,
      latencyMs,
      audioLatencyMs,
      trimSavedMs,
      nativeStatus,
      onOpenNativeStudio: handleOpenNativeStudio,
      midiSupported,
      midiError: midiError ?? null,
      inputDevices: devices,
      selectedInput: selectedDevice,
      onSelectInput: handleSelectInput,
      outputDevices,
      selectedOutput,
      onSelectOutput: handleSelectOutput,
    }),
    [
      soundPreset,
      handlePresetChange,
      pianoVoicing,
      handlePianoVoicingChange,
      acousticSpace,
      handleAcousticSpaceChange,
      sympatheticResonance,
      handleSympatheticResonanceChange,
      sampleStatus,
      audioEnabled,
      toggleAudio,
      volume,
      handleVolumeChange,
      reverbMix,
      handleReverbChange,
      sf2Info,
      sf2Loading,
      sf2Error,
      handleImportSf2Click,
      handleSelectSf2Preset,
      audioLatencyMode,
      handleAudioLatencyModeChange,
      latencyMs,
      audioLatencyMs,
      trimSavedMs,
      nativeStatus,
      handleOpenNativeStudio,
      midiSupported,
      midiError,
      devices,
      selectedDevice,
      handleSelectInput,
      outputDevices,
      selectedOutput,
      handleSelectOutput,
    ]
  );

  const isStage = activePage === 'play';

  return (
    <MotionConfig reducedMotion="user">
    <EngineProvider value={engineContextValue}>
    <StudioSettingsProvider value={studioSettingsContextValue}>
    <AudioMidiProvider value={audioMidiContextValue}>
    <div
      className="relative h-screen w-screen overflow-hidden bg-[#09090B] text-zinc-100"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      onPointerDown={unlockAudio}
    >
      {/* Fullscreen Zero-Latency Canvas */}
      <VisualizerCanvas
        midiEngine={midiEngine}
        midiPlayer={midiPlayer}
        settings={settings}
        song={activeSong}
        onUnlockAudio={unlockAudio}
        keyboardPlayEnabled={keyboardPlayEnabled}
        keyboardOctaveShift={keyboardOctaveShift}
      />

      {/* Rock-Solid Architectural Header — Strict 3-Column Grid (0px Center Nav Shift Across Pages) */}
      {!settings.zenMode && (
        <header
          className={`fixed inset-x-0 top-0 z-30 border-b backdrop-blur-2xl ${
            isStage
              ? 'border-white/[0.08] bg-[#0B0B0D]/92 text-[#F4F3EF]'
              : 'border-black/[0.07] bg-[#F9F8F6]/94 text-[#161614]'
          }`}
        >
          <div className="grid h-[56px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-5">
            {/* Left Column (1fr): Brand Wordmark + Optional Compact Active Song Pill */}
            <div className="flex min-w-0 items-center justify-start gap-3">
              <button
                type="button"
                onClick={() => navigateTo('play')}
                className={`flex shrink-0 items-center gap-2.5 rounded-lg py-1 pr-1 text-[15.5px] font-semibold tracking-[-0.025em] transition hover:opacity-80 ${
                  isStage ? 'text-[#F4F3EF]' : 'text-[#161614]'
                }`}
                title="PiaMid Stage (Play)"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 32 32"
                  fill="currentColor"
                  aria-hidden="true"
                  className="h-[19px] w-[19px]"
                >
                  <path d="M10.5 4 H9.4 V15.2 C9.4 16.0 10.0 16.6 10.8 16.6 H11.0 V28 H10.5 C6.9 28 4 25.1 4 21.5 V10.5 C4 6.9 6.9 4 10.5 4 Z" />
                  <path d="M13.9 4 H18.1 V15.2 C18.1 16.0 18.7 16.6 19.5 16.6 H19.6 V28 H12.4 V16.6 H12.5 C13.3 16.6 13.9 16.0 13.9 15.2 Z" />
                  <path d="M21.5 4 C25.1 4 28 6.9 28 10.5 V21.5 C28 25.1 25.1 28 21.5 28 H21.0 V16.6 H21.2 C22.0 16.6 22.6 16.0 22.6 15.2 V4 Z" />
                </svg>
                <span>PiaMid</span>
              </button>

              {activeSong && (
                <>
                  <div
                    className={`hidden h-4 w-px shrink-0 xl:block ${
                      isStage ? 'bg-white/[0.12]' : 'bg-black/[0.10]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => navigateTo(activePage === 'play' ? 'library' : 'play')}
                    className={`hidden max-w-[210px] items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition xl:flex ${
                      isStage
                        ? 'bg-white/[0.06] text-[#DFDDD7] ring-1 ring-inset ring-white/[0.09] hover:bg-white/[0.11] hover:text-white'
                        : 'bg-white text-[#3F3E3A] shadow-[0_1px_2px_rgba(22,22,20,0.06)] ring-1 ring-inset ring-black/[0.08] hover:text-[#161614]'
                    }`}
                    title={
                      activePage === 'play'
                        ? 'Open Song Library (Ctrl+K)'
                        : 'Return to Play Stage'
                    }
                  >
                    <MusicNote
                      size={13}
                      weight="fill"
                      className={isStage ? 'shrink-0 text-[#D8A35D]' : 'shrink-0 text-[#9A5B13]'}
                    />
                    <span className="truncate">{activeSong.name.replace(/\.mid$/i, '')}</span>
                  </button>
                </>
              )}
            </div>

            {/* Center Column (auto — Mathematically Locked Center Across All 5 Pages) */}
            <nav
              aria-label="Primary pages"
              data-testid="primary-nav"
              className={`relative flex items-center gap-0.5 rounded-full p-1 transition-colors duration-200 ${
                isStage
                  ? 'bg-white/[0.05] ring-1 ring-inset ring-white/[0.08]'
                  : 'bg-[#ECEAE4] ring-1 ring-inset ring-black/[0.06]'
              }`}
            >
              {(
                [
                  { id: 'play', label: 'Play', icon: PlayIcon },
                  { id: 'library', label: 'Library', icon: Books },
                  { id: 'practice', label: 'Practice', icon: PianoKeys },
                  { id: 'notation', label: 'Notation', icon: BookOpenText },
                  { id: 'studio', label: 'Studio', icon: Faders },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const isActive = activePage === id;
                const showAiSpinner = id === 'library' && ytLoading;
                const showPlayingDot = id === 'play' && !isActive && playerState.isPlaying;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigateTo(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] transition-colors duration-150 ${
                      isActive
                        ? 'text-[#161614]'
                        : isStage
                          ? 'text-[#A6A49E] hover:text-[#F4F3EF]'
                          : 'text-[#5A5853] hover:text-[#161614]'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="piamid-primary-nav-pill"
                        transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.78 }}
                        className={
                          isStage
                            ? 'absolute inset-0 rounded-full bg-[#F4F3EF] shadow-[0_1px_4px_rgba(0,0,0,0.45)]'
                            : 'absolute inset-0 rounded-full bg-white shadow-[0_1px_3px_rgba(22,22,20,0.09),0_0_0_1px_rgba(22,22,20,0.05)]'
                        }
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-1.5">
                      {showAiSpinner ? (
                        <CircleNotch
                          size={15}
                          weight="bold"
                          className={`animate-spin ${isActive ? 'text-[#9A5B13]' : isStage ? 'text-[#D8A35D]' : 'text-[#9A5B13]'}`}
                        />
                      ) : (
                        <Icon size={15} weight={isActive ? 'fill' : 'regular'} />
                      )}
                      <span>{label}</span>
                    </span>
                    {showPlayingDot && (
                      <span
                        className="absolute right-1.5 top-1.5 z-10 h-1.5 w-1.5 rounded-full bg-[#9A5B13]"
                        aria-label="Playing"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Right Column (1fr): Lightweight Adaptive Performance Utilities */}
            <div className="flex min-w-0 items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => void pitchPianoRef.current?.toggle()}
                aria-pressed={pitchPianoState.open}
                title={
                  pitchPianoState.open
                    ? 'Pocket Keys is open (Click to close)'
                    : 'Pocket Keys — 2-Octave Floating Pitch Piano'
                }
                className={`group flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium tracking-[-0.01em] transition ${
                  pitchPianoState.open
                    ? isStage
                      ? 'bg-white/[0.10] text-[#F4F3EF] ring-1 ring-inset ring-white/[0.14] hover:bg-white/[0.15]'
                      : 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.06)] ring-1 ring-inset ring-black/[0.09] hover:bg-[#FAF9F6]'
                    : isStage
                      ? 'text-[#A09E98] hover:bg-white/[0.06] hover:text-[#F4F3EF]'
                      : 'text-[#5A5853] hover:bg-black/[0.05] hover:text-[#161614]'
                }`}
              >
                <svg
                  viewBox="0 0 18 18"
                  fill="none"
                  className={`h-[14px] w-[14px] shrink-0 transition-colors ${
                    pitchPianoState.open
                      ? isStage
                        ? 'text-[#D8A35D]'
                        : 'text-[#9A5B13]'
                      : ''
                  }`}
                  aria-hidden="true"
                >
                  {/* Sleek mini piano frame */}
                  <rect
                    x="1.75"
                    y="3.5"
                    width="14.5"
                    height="11"
                    rx="2.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  {/* Key dividers */}
                  <path
                    d="M6.5 3.8v10.4M11.5 3.8v10.4"
                    stroke="currentColor"
                    strokeWidth="1.15"
                    strokeOpacity="0.45"
                  />
                  {/* Raised black keys */}
                  <rect x="5.1" y="3.5" width="2.8" height="6" rx="0.8" fill="currentColor" />
                  <rect x="10.1" y="3.5" width="2.8" height="6" rx="0.8" fill="currentColor" />
                </svg>
                <span className="hidden sm:inline">Pocket Keys</span>
              </button>

              {isStage && (
                <button
                  type="button"
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      showChordHud: prev.showChordHud === false ? true : false,
                    }))
                  }
                  aria-pressed={settings.showChordHud !== false}
                  title="Toggle live chord display"
                  className={`hidden shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12.5px] font-medium transition min-[1360px]:flex ${
                    settings.showChordHud !== false
                      ? 'bg-white/[0.12] text-[#FAF8F4] ring-1 ring-inset ring-white/[0.12]'
                      : 'text-[#9E9C96] hover:bg-white/[0.06] hover:text-[#F4F3EF]'
                  }`}
                >
                  Chords
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateTo('audio')}
                aria-current={activePage === 'audio' ? 'page' : undefined}
                aria-label="Pro Audio"
                className={`flex shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12px] font-medium transition md:px-3 ${
                  activePage === 'audio'
                    ? 'bg-[#161614] text-white shadow-[0_1px_3px_rgba(22,22,20,0.22)]'
                    : nativeStatus?.running
                      ? isStage
                        ? 'bg-white/[0.10] text-[#F4F3EF] ring-1 ring-inset ring-white/[0.14] hover:bg-white/[0.16]'
                        : 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.06)] ring-1 ring-inset ring-black/[0.08] hover:bg-[#FAF9F6]'
                      : isStage
                        ? 'text-[#A09E98] hover:bg-white/[0.06] hover:text-[#F4F3EF]'
                        : 'text-[#5A5853] hover:bg-black/[0.05] hover:text-[#161614]'
                }`}
                title="Pro Audio Low-Latency Engine (< 5ms) & SonoBus / Jamulus Jam Routing"
              >
                {nativeStatus?.running ? (
                  <>
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        nativeStatus.jam_active ? 'bg-sky-400' : 'bg-emerald-500'
                      }`}
                    />
                    <Broadcast
                      size={14}
                      weight={activePage === 'audio' ? 'fill' : 'regular'}
                      className="md:hidden"
                    />
                  </>
                ) : (
                  <Broadcast size={14} weight={activePage === 'audio' ? 'fill' : 'regular'} />
                )}
                <span className="hidden font-mono md:inline">
                  {nativeStatus?.running
                    ? nativeStatus.jam_active
                      ? `JAM ${nativeStatus.monitor_latency_ms.toFixed(1)}ms`
                      : `PRO ${nativeStatus.monitor_latency_ms.toFixed(1)}ms`
                    : 'Pro Audio'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleAudio}
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                  isStage
                    ? audioEnabled
                      ? 'text-[#DFDDD7] hover:bg-white/[0.08] hover:text-white'
                      : 'text-[#6A6863] hover:bg-white/[0.08] hover:text-[#B0AEA8]'
                    : audioEnabled
                      ? 'text-[#3F3E3A] hover:bg-black/[0.05] hover:text-[#161614]'
                      : 'text-[#9A9891] hover:bg-black/[0.05] hover:text-[#4A4945]'
                }`}
                title={audioEnabled ? 'Mute piano audio' : 'Unmute piano audio'}
                aria-label={audioEnabled ? 'Mute piano audio' : 'Unmute piano audio'}
              >
                {audioEnabled ? (
                  <SpeakerHigh size={16} weight="regular" />
                ) : (
                  <SpeakerSlash size={16} weight="regular" />
                )}
              </button>

              {isStage && (
                <button
                  type="button"
                  onClick={() => setSettings((prev) => ({ ...prev, zenMode: true }))}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#9E9C96] transition hover:bg-white/[0.08] hover:text-[#F4F3EF]"
                  title="Zen Mode (Hide UI · Press Esc to restore)"
                  aria-label="Zen Mode"
                >
                  <EyeSlash size={16} weight="regular" />
                </button>
              )}
            </div>
          </div>

          {/* Hidden File Inputs for .mid and .sf2 Import (available from Library, Studio, or Drag & Drop) */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".mid,.midi"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUploadMidi(file);
              e.target.value = '';
            }}
          />
          <input
            ref={sf2InputRef}
            type="file"
            accept=".sf2"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUploadSf2(file);
              e.target.value = '';
            }}
          />
        </header>
      )}

      {/* =====================================================================
          PAGE 1: PLAY STAGE (Falling Notes + Live Chord HUD + Sheet Music)
      ===================================================================== */}
      {!settings.zenMode &&
        activePage === 'play' &&
        !sheetOpen &&
        settings.showChordHud !== false &&
        chord && (
          <div
            className={`pointer-events-none fixed inset-x-0 z-20 flex justify-center transition-[top] duration-200 ${
              activeSong ? 'top-[120px]' : 'top-[72px]'
            }`}
          >
            <div className="flex items-baseline gap-3.5 rounded-full border border-white/[0.09] bg-[#0B0B0D]/82 px-6 py-2 backdrop-blur-xl">
              <span className="font-editorial text-[32px] leading-none text-[#F4F1EA]">
                {chord.name}
              </span>
              <span className="text-[13px] text-[#B8B5AE]">{chord.quality}</span>
              <span className="font-mono text-[12.5px] text-[#9A9892]">
                {chord.notes.join(' · ')}
              </span>
            </div>
          </div>
        )}

      {settings.zenMode && (
        <button
          onClick={() => setSettings((prev) => ({ ...prev, zenMode: false }))}
          className="group fixed right-4 top-4 z-50 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-zinc-950/70 text-zinc-300 opacity-40 shadow-[0_4px_20px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-all duration-200 hover:scale-105 hover:border-white/30 hover:bg-zinc-900/90 hover:text-white hover:opacity-100 hover:shadow-[0_0_20px_rgba(255,255,255,0.12)] active:scale-95"
          title="Show Menu (Esc)"
          aria-label="Show Menu (Esc)"
        >
          <Eye size={16} weight="regular" className="transition-transform duration-200 group-hover:scale-110" />
        </button>
      )}

      {(sheetOpen || ytPlayerOpen) && (
        <Suspense fallback={null}>
          <SheetMusicPanel
            open={activePage === 'play' && sheetOpen}
            zenMode={settings.zenMode}
            onClose={handleToggleSheet}
            song={activeSong}
            currentTimeMs={playerState.currentTimeMs}
            getCurrentTimeMs={getPlayerTimeMs}
            onSeek={handleSeek}
            rightOccupied={false}
            isPlaying={playerState.isPlaying}
            onPlayPause={handlePlayPause}
            onStop={handleStop}
            onLoopRangeChange={handleLoopRangeChange}
            metronomeEnabled={metronomeEnabled}
            onToggleMetronome={handleToggleMetronome}
            focusPlayheadKey={focusPlayheadKey}
            hasYoutube={Boolean(activeYoutubeVideoId)}
            youtubeOpen={ytPlayerOpen}
            onToggleYoutube={handleToggleYtPlayer}
            keyboardPlayEnabled={keyboardPlayEnabled}
            keyboardOctaveShift={keyboardOctaveShift}
            onToggleKeyboardPlay={() => setKeyboardPlayEnabled((v) => !v)}
            leftSlot={
              <FloatingYoutubePlayer
                ref={ytPlayerRef}
                open={activePage === 'play' && ytPlayerOpen}
                backgroundKeepAlive={ytPlayerOpen}
                videoId={activeYoutubeVideoId}
                isPlaying={playerState.isPlaying}
                playbackRate={playerState.playbackRate}
                audioSourceMode={audioSourceMode}
                initialSeekSec={Math.max(0, (playerState.currentTimeMs + activeYoutubeOffsetMs) / 1000)}
                onChangeAudioSourceMode={handleChangeAudioSourceMode}
                onYtPlayStateChange={handleYtPlayStateChange}
                onYtTimeSync={handleYtTimeSync}
                onTogglePlayPause={handlePlayPause}
                onSkipSeconds={handleYtSkipSeconds}
              />
            }
          />
        </Suspense>
      )}

      {/* =====================================================================
          PAGE 2: SONG LIBRARY & YOUTUBE AI TRANSCRIPTION
      ===================================================================== */}
      {!settings.zenMode && activePage === 'library' && (
        <Suspense fallback={<PageLoadingFallback />}>
          <LibraryPage
            activeSong={activeSong}
            activeLibrarySongId={activeLibrarySongId}
            ytUrl={ytUrl}
            onYtUrlChange={setYtUrl}
            isYoutubeUrl={isYoutubeUrl}
            ytMode={ytMode}
            onYtModeChange={setYtMode}
            ytLoading={ytLoading}
            ytProgress={ytProgress}
            ytError={ytError}
            onClearYtError={() => setYtError(null)}
            humanizeTranscribeStage={humanizeTranscribeStage}
            libraryRefreshKey={libraryRefreshKey}
            onSubmitYoutube={(e) => void handleTranscribeYoutube(e)}
            onSelectLibrarySong={handleSelectLibrarySong}
            onRetranscribeYoutube={(url, mode) => {
              setYtUrl(url);
              setYtMode(mode);
              void runYoutubeTranscribe(url, mode, true);
            }}
            onUploadMidiClick={() => fileInputRef.current?.click()}
            onSwitchFreePlay={handleSwitchFreePlay}
            onOpenStage={() => navigateTo('play')}
          />
        </Suspense>
      )}

      {/* =====================================================================
          PAGE 3: PIANO NOTION — CONSERVATORY PRACTICE & FINGERINGS
      ===================================================================== */}
      {!settings.zenMode && activePage === 'practice' && (
        <Suspense fallback={<PageLoadingFallback />}>
          <PracticePage
            midiEngine={midiEngine}
            onAuditionChord={handleAuditionChord}
            onLoadParsedMidi={handleLoadParsedMidi}
          />
        </Suspense>
      )}

      {/* =====================================================================
          PAGE 4: GARDNER READ — MUSIC NOTATION MANUAL (26 CHAPTERS)
      ===================================================================== */}
      {!settings.zenMode && activePage === 'notation' && (
        <Suspense fallback={<PageLoadingFallback />}>
          <NotationPage onAuditionChord={handleAuditionChord} />
        </Suspense>
      )}

      {/* =====================================================================
          PAGE 5: STUDIO — FULL-BLEED LIVE STAGE WORKBENCH
      ===================================================================== */}
      {!settings.zenMode && activePage === 'studio' && (
        <Suspense fallback={<PageLoadingFallback />}>
          <StudioPage />
        </Suspense>
      )}

      {/* =====================================================================
          PAGE 6: PRO AUDIO — NATIVE STUDIO LOW-LATENCY & JAM ROUTING
      ===================================================================== */}
      {!settings.zenMode && activePage === 'audio' && (
        <Suspense fallback={<PageLoadingFallback />}>
          <ProAudioPage
            bridge={nativeBridge}
            status={nativeStatus}
            initialVolume={volume}
            initialReverbMix={reverbMix}
            pianoVoicing={pianoVoicing}
            acousticSpace={acousticSpace}
            onChangeVoicing={handlePianoVoicingChange}
            onChangeSpace={handleAcousticSpaceChange}
            onOpenStudioSettings={() => navigateTo('studio')}
          />
        </Suspense>
      )}

      {/* Global Floating 2-Octave Picture-in-Picture Pitch Piano (1-click OS Always-on-Top PiP) */}
      <FloatingPitchPiano
        ref={pitchPianoRef}
        midiEngine={midiEngine}
        onUnlockAudio={unlockAudio}
        onStateChange={setPitchPianoState}
      />
    </div>
    </AudioMidiProvider>
    </StudioSettingsProvider>
    </EngineProvider>
    </MotionConfig>
  );
}

export default App;
