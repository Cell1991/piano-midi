import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Music,
  RotateCcw,
  Search,
  Upload,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from 'lucide-react';
import { MidiEngine } from './engine/MidiEngine';
import { AudioEngine, SampleLoadStatus, SoundFontInfo } from './engine/AudioEngine';
import { MetronomeEngine } from './engine/MetronomeEngine';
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
  ChordResult,
  MidiDeviceInfo,
  ParsedMidiFile,
  SoundPreset,
  VisualizerSettings,
} from './types/midi';
import { VisualizerCanvas } from './components/VisualizerCanvas';
import { ThemeStudioPanel } from './components/ThemeStudioPanel';
import { SheetMusicPanel } from './components/SheetMusicPanel';
import { HarmonyManualPanel } from './components/HarmonyManualPanel';
import { SongLibrarySection } from './components/SongLibrarySection';
import {
  AudioSourceMode,
  FloatingYoutubePlayer,
  FloatingYoutubePlayerHandle,
} from './components/FloatingYoutubePlayer';
import { HarmonyChord, progressionToParsedMidi } from './engine/HarmonyEngine';
import { sequenceToParsedMidi } from './engine/ScaleAndTechniqueEngine';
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

export function App() {
  const midiEngine = useMemo(() => new MidiEngine(), []);
  const audioEngine = useMemo(() => new AudioEngine(), []);
  const metronome = useMemo(() => new MetronomeEngine(), []);
  const initialPersisted = useMemo(() => loadPersistedSettings(), []);

  const [settings, setSettings] = useState<VisualizerSettings>(initialPersisted.visualizer);
  const [keyboardPlayEnabled, setKeyboardPlayEnabled] = useState<boolean>(
    initialPersisted.keyboardPlayEnabled
  );
  const [keyboardOctaveShift, setKeyboardOctaveShift] = useState<number>(
    initialPersisted.keyboardOctaveShift
  );
  const [studioOpen, setStudioOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [harmonyOpen, setHarmonyOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'midi' | 'songs' | 'sound' | null>(null);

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
  const [sustainActive, setSustainActive] = useState(false);

  // Audio state
  const [audioEnabled, setAudioEnabled] = useState(initialPersisted.audioEnabled);
  const [soundPreset, setSoundPreset] = useState<SoundPreset>(initialPersisted.soundPreset);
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
        if (midiEngine.lastEventTime > 0) {
          const nextLat = Number(midiEngine.lastHardwareLatencyMs.toFixed(2));
          setLatencyMs((prev) => (prev === nextLat ? prev : nextLat));
        }
      }, 16);
    };

    const unsubOn = midiEngine.onNoteOn((note, velocity, _ts, source) => {
      if (source !== 'player' || !mutePlayerAudioRef.current) {
        audioEngine.noteOn(note, velocity);
      }
      refreshChordHud();
    });

    const unsubOff = midiEngine.onNoteOff((note, _ts, source) => {
      if (source !== 'player' || !mutePlayerAudioRef.current) {
        audioEngine.noteOff(note);
      }
      refreshChordHud();
    });

    const unsubSustain = midiEngine.onSustain((pressed) => {
      audioEngine.setSustain(pressed);
      setSustainActive(pressed);
      refreshChordHud();
    });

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
  }, [midiEngine, audioEngine, metronome, midiPlayer]);

  // Sync audio source mode (YouTube-only / Both / Piano-only) & A-B loop jump callback
  useEffect(() => {
    const ytSynced = Boolean(ytPlayerOpen && activeYoutubeVideoId);
    ytSyncedRef.current = ytSynced;
    const shouldMuteMidiPlayback = ytSynced && audioSourceMode === 'youtube';
    mutePlayerAudioRef.current = shouldMuteMidiPlayback;
    if (shouldMuteMidiPlayback) {
      audioEngine.stopAll();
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
    audioEngine.setVolume(volume);
    audioEngine.setReverbMix(reverbMix);
    metronome.setVolume(metronomeVolume);
    metronome.beatsPerBar = timeSignature[0];
    metronome.beatUnit = timeSignature[1];
  }, [audioEngine, metronome, audioEnabled, soundPreset, volume, reverbMix, metronomeVolume, timeSignature]);

  useEffect(() => {
    savePersistedSettings({
      visualizer: settings,
      audioEnabled,
      soundPreset,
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
    volume,
    reverbMix,
    metronomeVolume,
    timeSignature,
    keyboardPlayEnabled,
    keyboardOctaveShift,
  ]);

  const handleResetDefaults = useCallback(() => {
    clearPersistedSettings();
    const defaults = createDefaultAppSettings();
    setSettings(defaults.visualizer);
    setAudioEnabled(defaults.audioEnabled);
    setSoundPreset(defaults.soundPreset);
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
        setOpenMenu((m) => (m === 'songs' ? null : 'songs'));
        return true;
      }
      if (e.key === 'Escape') {
        if (openMenu !== null) {
          e.preventDefault();
          setOpenMenu(null);
          return true;
        }
        if (settings.zenMode) {
          setSettings((prev) => ({ ...prev, zenMode: false }));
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
    openMenu,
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
    setOpenMenu(null);
  }, [audioEngine, midiPlayer]);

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
  const handleCloseStudio = useCallback(() => setStudioOpen(false), []);
  const handleReverbChange = useCallback(
    (mix: number) => {
      setReverbMix(mix);
      audioEngine.setReverbMix(mix);
    },
    [audioEngine]
  );
  const handleCloseHarmony = useCallback(() => setHarmonyOpen(false), []);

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
      setOpenMenu(null);
      setSheetOpen(true);
      setFocusPlayheadKey((k) => k + 1);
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
    if (/demucs|htdemucs/i.test(clean)) return 'Isolating piano stem from audio...';
    if (/ดาวน์โหลด|yt-dlp|download|fetching/i.test(clean)) return 'Fetching audio from YouTube...';
    if (/transcrib|crnn|แกะโน้ต/i.test(clean)) return 'Transcribing piano notes...';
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

      setOpenMenu(null);
      setSheetOpen(true);
      setFocusPlayheadKey((k) => k + 1);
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

  const toggleAudio = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    audioEngine.setEnabled(next);
    if (next) unlockAudio();
  };

  const handlePresetChange = (preset: SoundPreset) => {
    setSoundPreset(preset);
    audioEngine.setPreset(preset);
  };

  const handleVolumeChange = (v: number) => {
    setVolume(v);
    audioEngine.setVolume(v);
  };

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

  const handleLoadProgression = useCallback(
    (title: string, chords: HarmonyChord[]) => {
      unlockAudio();
      const parsed = progressionToParsedMidi(title, chords, 100);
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
    },
    [midiPlayer, unlockAudio]
  );

  const handlePlaySequence = useCallback(
    (title: string, midiNotes: number[], stepMs = 240) => {
      unlockAudio();
      const parsed = sequenceToParsedMidi(title, midiNotes, stepMs);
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
    },
    [midiPlayer, unlockAudio]
  );

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100"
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

      {/* Whisper-Quiet Architectural Top Bar (Obsidian & Ivory Atelier) */}
      {!settings.zenMode && (
        <header className="fixed inset-x-0 top-0 z-30 border-b border-white/[0.07] bg-[#0B0B0D]/95 backdrop-blur-2xl">
          <div className="flex h-[54px] items-center justify-between gap-4 px-5">
            {/* Left: Sculpted Brand Wordmark + Clean MIDI Trigger (Zero Dots) */}
            <div className="flex min-w-0 flex-1 items-center gap-3.5">
              <span className="flex shrink-0 items-center gap-2.5 text-[16px] font-semibold tracking-[-0.025em] text-[#F4F1EA]">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 32 32"
                  fill="currentColor"
                  aria-hidden="true"
                  className="h-5 w-5 text-[#F4F1EA]"
                >
                  <path d="M10.5 4 H9.4 V15.2 C9.4 16.0 10.0 16.6 10.8 16.6 H11.0 V28 H10.5 C6.9 28 4 25.1 4 21.5 V10.5 C4 6.9 6.9 4 10.5 4 Z" />
                  <path d="M13.9 4 H18.1 V15.2 C18.1 16.0 18.7 16.6 19.5 16.6 H19.6 V28 H12.4 V16.6 H12.5 C13.3 16.6 13.9 16.0 13.9 15.2 Z" />
                  <path d="M21.5 4 C25.1 4 28 6.9 28 10.5 V21.5 C28 25.1 25.1 28 21.5 28 H21.0 V16.6 H21.2 C22.0 16.6 22.6 16.0 22.6 15.2 V4 Z" />
                </svg>
                <span>PiaMid</span>
              </span>

              <div className="h-4 w-px bg-white/[0.10]" />

              <button
                onClick={() => setOpenMenu((m) => (m === 'midi' ? null : 'midi'))}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition ${
                  openMenu === 'midi'
                    ? 'bg-white/[0.11] text-[#F4F1EA]'
                    : devices.length > 0 || selectedOutput !== 'none'
                      ? 'bg-emerald-500/[0.12] text-emerald-300 ring-1 ring-inset ring-emerald-400/25 hover:bg-emerald-500/[0.18]'
                      : 'text-[#A8A59E] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                }`}
                title="MIDI Input & Output Devices"
              >
                <span className="font-mono text-[12.5px] font-medium tracking-[0.04em]">
                  {selectedOutput !== 'none'
                    ? devices.length > 0
                      ? `MIDI (${devices.length}) · OUT`
                      : 'MIDI · OUT'
                    : devices.length > 0
                      ? `MIDI (${devices.length})`
                      : 'MIDI'}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 opacity-60 transition-transform duration-200 ${
                    openMenu === 'midi' ? 'rotate-180 opacity-100' : ''
                  }`}
                />
              </button>
            </div>

            {/* Center: Single Iconic Command-Palette Trigger (Song / YouTube Library) */}
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'songs' ? null : 'songs'))}
              className={`group flex h-9 w-[380px] max-w-[38vw] items-center justify-between gap-2.5 rounded-lg border px-3.5 text-left transition ${
                openMenu === 'songs'
                  ? 'border-[#D8A35D]/50 bg-[#18181D] text-[#F4F1EA]'
                  : 'border-white/[0.09] bg-[#141418] text-[#DEDAD2] hover:border-white/[0.18] hover:bg-[#19191F] hover:text-[#F4F1EA]'
              }`}
              title="Open Song Library or paste a YouTube link (Ctrl+K)"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {ytLoading ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#D8A35D]" />
                ) : (
                  <Music
                    className={`h-4 w-4 shrink-0 transition ${
                      activeSong ? 'text-[#D8A35D]' : 'text-[#8A8883] group-hover:text-[#C8C5BE]'
                    }`}
                  />
                )}
                <span className="truncate text-[13.5px] font-medium">
                  {ytLoading && ytProgress
                    ? `${humanizeTranscribeStage(ytProgress.stage)} ${ytProgress.progress}%`
                    : activeSong
                      ? activeSong.name.replace(/\.mid$/i, '')
                      : 'Select a song or paste YouTube URL...'}
                </span>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-[#8A8883] transition-transform duration-200 group-hover:text-[#F4F1EA] ${
                  openMenu === 'songs' ? 'rotate-180 text-[#F4F1EA]' : ''
                }`}
              />
            </button>

            {/* Right: Crisp Typographic Workspace Controls (Zero Floating Dots) + Audio + Zen */}
            <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
              <nav className="hidden items-center gap-1 md:flex">
                <button
                  onClick={() => {
                    setOpenMenu(null);
                    setHarmonyOpen((v) => !v);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition ${
                    harmonyOpen
                      ? 'bg-white/[0.12] text-[#FAF8F4] ring-1 ring-inset ring-white/[0.10]'
                      : 'text-[#A8A59E] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                  }`}
                >
                  Harmony
                </button>
                <button
                  onClick={() => {
                    setOpenMenu(null);
                    setStudioOpen((v) => !v);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition ${
                    studioOpen
                      ? 'bg-white/[0.12] text-[#FAF8F4] ring-1 ring-inset ring-white/[0.10]'
                      : 'text-[#A8A59E] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                  }`}
                >
                  Studio
                </button>
                <button
                  onClick={() => setKeyboardPlayEnabled((v) => !v)}
                  aria-pressed={keyboardPlayEnabled}
                  title={
                    keyboardPlayEnabled
                      ? `Computer Keyboard: ON (Z–M, Q–P, Space = Sustain, [ / ] = Octave ${keyboardOctaveShift >= 0 ? `+${keyboardOctaveShift}` : keyboardOctaveShift})`
                      : 'Toggle computer keyboard piano input'
                  }
                  className={`rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition ${
                    keyboardPlayEnabled
                      ? 'bg-white/[0.12] text-[#FAF8F4] ring-1 ring-inset ring-white/[0.10]'
                      : 'text-[#A8A59E] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                  }`}
                >
                  Keyboard
                </button>
                <button
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      showChordHud: prev.showChordHud === false ? true : false,
                    }))
                  }
                  aria-pressed={settings.showChordHud !== false}
                  title="Toggle live chord display"
                  className={`rounded-lg px-3 py-1.5 text-[13.5px] font-medium transition ${
                    settings.showChordHud !== false
                      ? 'bg-white/[0.12] text-[#FAF8F4] ring-1 ring-inset ring-white/[0.10]'
                      : 'text-[#A8A59E] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                  }`}
                >
                  Chords
                </button>
              </nav>

              <div className="mx-1.5 hidden h-4 w-px bg-white/[0.10] md:block" />

              {sustainActive && (
                <span className="mr-1 rounded border border-[#D8A35D]/40 bg-[#D8A35D]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#E4B676]">
                  PED
                </span>
              )}

              <button
                onClick={toggleAudio}
                className={`rounded-lg p-2 transition ${
                  audioEnabled
                    ? 'text-[#DEDAD2] hover:bg-white/[0.07] hover:text-[#FAF8F4]'
                    : 'text-[#6A6863] hover:bg-white/[0.07] hover:text-[#A8A59E]'
                }`}
                title={audioEnabled ? 'Mute piano audio' : 'Unmute piano audio'}
              >
                {audioEnabled ? (
                  <Volume2 className="h-4 w-4" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>

              <button
                onClick={() => setOpenMenu((m) => (m === 'sound' ? null : 'sound'))}
                className={`hidden items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium transition sm:flex ${
                  openMenu === 'sound'
                    ? 'bg-white/[0.11] text-[#F4F1EA]'
                    : 'text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                }`}
              >
                <span className="max-w-[165px] truncate">
                  {soundPreset === 'grand'
                    ? sampleStatus === 'loading'
                      ? 'Loading Yamaha...'
                      : 'Yamaha C5 Grand'
                    : soundPreset === 'steinway'
                      ? sampleStatus === 'loading'
                        ? 'Loading Steinway...'
                        : 'Steinway Grand'
                      : soundPreset === 'sf2'
                        ? sf2Info?.name || 'SoundFont (.sf2)'
                        : soundPreset === 'epiano'
                          ? 'E-Piano'
                          : soundPreset === 'synth'
                            ? 'Synth'
                            : 'Warm Pad'}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 opacity-60 transition-transform duration-200 ${
                    openMenu === 'sound' ? 'rotate-180 opacity-100' : ''
                  }`}
                />
              </button>

              <button
                onClick={() => {
                  setOpenMenu(null);
                  setSettings((prev) => ({ ...prev, zenMode: true }));
                }}
                className="rounded-lg p-2 text-[#9A9892] transition hover:bg-white/[0.07] hover:text-[#F4F1EA]"
                title="Zen Mode (Hide UI · Press Esc to restore)"
              >
                <EyeOff className="h-4 w-4" />
              </button>
            </div>
          </div>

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

          {/* Subtle Click-Away Backdrop for Popovers & Command Studio */}
          {openMenu !== null && (
            <div
              onClick={() => setOpenMenu(null)}
              className={`fixed inset-0 top-[54px] z-30 animate-fade-in ${
                openMenu === 'songs' ? 'bg-black/55 backdrop-blur-[3px]' : 'bg-transparent'
              }`}
            />
          )}

          {/* Hardware MIDI Popover (Left) */}
          {openMenu === 'midi' && (
            <div className="animate-slide-down fixed left-4 top-[62px] z-40 w-72 rounded-xl border border-white/[0.10] bg-[#121216]/96 p-4 shadow-[0_24px_64px_rgba(0,0,0,0.82)] backdrop-blur-2xl">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
                  MIDI Input
                </span>
                <span className="font-mono text-[12px] text-[#B8B5AE]">
                  {latencyMs !== null ? `${latencyMs} ms` : '0 ms'}
                </span>
              </div>
              {midiSupported ? (
                <>
                  <div className="space-y-1">
                    <button
                      onClick={() => {
                        setSelectedDevice('all');
                        midiEngine.setSelectedDevice('all');
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium transition ${
                        selectedDevice === 'all'
                          ? 'bg-white/[0.10] text-[#F4F1EA]'
                          : 'text-[#B0ADA6] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                      }`}
                    >
                      <span>{devices.length > 0 ? 'All Devices' : 'Waiting for MIDI device'}</span>
                      {selectedDevice === 'all' && <Check className="h-4 w-4 text-[#D8A35D]" />}
                    </button>
                    {devices.map((d) => (
                      <button
                        key={d.id}
                        onClick={() => {
                          setSelectedDevice(d.id);
                          midiEngine.setSelectedDevice(d.id);
                          setOpenMenu(null);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium transition ${
                          selectedDevice === d.id
                            ? 'bg-white/[0.10] text-[#F4F1EA]'
                            : 'text-[#B0ADA6] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                        }`}
                      >
                        <span className="truncate">{d.name}</span>
                        {selectedDevice === d.id && (
                          <Check className="h-4 w-4 shrink-0 text-[#D8A35D]" />
                        )}
                      </button>
                    ))}
                  </div>

                  {/* Hardware / Virtual MIDI Output (Drive Keyscape, Pianoteq, Garritan CFX via loopMIDI or Digital Piano) */}
                  <div className="mt-3.5 border-t border-white/[0.07] pt-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
                        MIDI Output (VST / Piano)
                      </span>
                      {selectedOutput !== 'none' && (
                        <span className="font-mono text-[11px] text-emerald-400">Active</span>
                      )}
                    </div>
                    <div className="max-h-36 space-y-1 overflow-y-auto">
                      <button
                        onClick={() => {
                          setSelectedOutput('none');
                          midiEngine.setSelectedOutput('none');
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                          selectedOutput === 'none'
                            ? 'bg-white/[0.10] text-[#F4F1EA]'
                            : 'text-[#B0ADA6] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                        }`}
                      >
                        <span>Disabled (Built-in Audio)</span>
                        {selectedOutput === 'none' && <Check className="h-3.5 w-3.5 text-[#D8A35D]" />}
                      </button>
                      {outputDevices.map((out) => (
                        <button
                          key={out.id}
                          onClick={() => {
                            setSelectedOutput(out.id);
                            midiEngine.setSelectedOutput(out.id);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                            selectedOutput === out.id
                              ? 'bg-emerald-500/[0.14] text-emerald-200 ring-1 ring-inset ring-emerald-400/25'
                              : 'text-[#B0ADA6] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                          }`}
                        >
                          <span className="truncate">{out.name}</span>
                          {selectedOutput === out.id && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                          )}
                        </button>
                      ))}
                    </div>
                    {outputDevices.length === 0 && (
                      <p className="mt-1.5 px-1 text-[11.5px] leading-relaxed text-[#7A7873]">
                        Connect a digital piano or virtual MIDI port (e.g. loopMIDI) to drive external VSTs like Garritan CFX, Keyscape, or Pianoteq.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-[13px] text-rose-400" title={midiError}>
                  Web MIDI is not supported in this browser
                </p>
              )}
              <div className="mt-3 border-t border-white/[0.07] pt-2.5">
                <button
                  onClick={() => {
                    midiEngine.panic();
                    audioEngine.stopAll();
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[13px] text-[#A8A59E] transition hover:bg-white/[0.05] hover:text-[#F4F1EA]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Panic — Release Stuck Notes</span>
                </button>
              </div>
            </div>
          )}

          {/* Calm, Zero-Clutter Song & YouTube Card (Single Smart Input + Progressive Disclosure) */}
          {openMenu === 'songs' && (
            <div className="animate-modal-reveal fixed left-1/2 top-[76px] z-40 w-[580px] max-w-[94vw] -translate-x-1/2 overflow-hidden rounded-2xl border border-white/[0.11] bg-[#111115]/98 shadow-[0_32px_96px_rgba(0,0,0,0.88)] backdrop-blur-2xl">
              {/* Zone 1: One Unified Smart Input (Search Songs OR Paste YouTube Link) */}
              <form onSubmit={(e) => void handleTranscribeYoutube(e)}>
                <div className="flex items-center gap-3 border-b border-white/[0.07] px-5 py-4">
                  {isYoutubeUrl || ytLoading ? (
                    <Youtube className="h-5 w-5 shrink-0 text-[#E5484D]" />
                  ) : (
                    <Search className="h-[18px] w-[18px] shrink-0 text-[#7A7873]" />
                  )}
                  <input
                    type="text"
                    autoFocus
                    value={ytUrl}
                    onChange={(e) => {
                      setYtUrl(e.target.value);
                      if (ytError) setYtError(null);
                    }}
                    placeholder="Search songs or paste YouTube URL..."
                    disabled={ytLoading}
                    className="min-w-0 flex-1 bg-transparent text-[15px] text-[#F4F1EA] placeholder:text-[#72706B] outline-none"
                  />

                  {(isYoutubeUrl || ytLoading) && (
                    <button
                      type="submit"
                      disabled={ytLoading || !isYoutubeUrl}
                      className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#EFECE6] px-4 py-1.5 text-[13.5px] font-semibold text-[#0B0B0D] transition hover:bg-white disabled:opacity-45"
                    >
                      {ytLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowRight className="h-4 w-4" />
                      )}
                      <span>{ytLoading ? 'Transcribing...' : 'Transcribe'}</span>
                    </button>
                  )}

                  {!ytLoading && ytUrl.trim() ? (
                    <button
                      type="button"
                      onClick={() => {
                        setYtUrl('');
                        setYtError(null);
                      }}
                      className="rounded-lg p-1.5 text-[#8A8883] transition hover:bg-white/[0.07] hover:text-[#F4F1EA]"
                      title="Clear"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setOpenMenu(null)}
                      className="rounded-lg p-1.5 text-[#7A7873] transition hover:bg-white/[0.07] hover:text-[#F4F1EA]"
                      title="Close (Esc)"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Progressive Disclosure: AI Mode Options appear ONLY when a YouTube URL is pasted */}
                {isYoutubeUrl && !ytLoading && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.02] px-5 py-2.5">
                    <span className="text-[13px] text-[#8A8883]">Audio Source</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          ['piano_vocal', 'Piano + Vocal', 'Remove vocals and keep full 88-key piano'],
                          ['piano_band', 'Full Band', 'Isolate piano stem from full band mix'],
                          ['solo_piano', 'Solo Piano', 'Transcribe directly from solo piano audio'],
                        ] as const
                      ).map(([id, label, tip]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setYtMode(id)}
                          title={tip}
                          className={`rounded-lg px-3 py-1 text-[13px] font-medium transition ${
                            ytMode === id
                              ? 'bg-white/[0.12] text-[#F4F1EA] ring-1 ring-inset ring-white/[0.10]'
                              : 'text-[#9A9892] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Live AI Transcription Progress Rail */}
                {ytLoading && ytProgress && (
                  <div className="border-b border-white/[0.07] bg-[#141419] px-5 py-3.5">
                    <div className="mb-2 flex items-center justify-between gap-3 text-[13.5px]">
                      <span className="truncate text-[#E5E2DA]">
                        {humanizeTranscribeStage(ytProgress.stage)}
                      </span>
                      <span className="shrink-0 font-mono text-[13px] font-medium text-[#E4B676]">
                        {ytProgress.progress}%
                      </span>
                    </div>
                    <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/[0.09]">
                      <div
                        className="h-full rounded-full bg-[#D8A35D] transition-all duration-300"
                        style={{ width: `${ytProgress.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {ytError && (
                  <div className="border-b border-rose-500/20 bg-rose-500/[0.06] px-5 py-2.5 text-[13px] text-rose-300">
                    {ytError}
                  </div>
                )}
              </form>

              {/* Zone 2 & 3: Flush-Left Song List + Quiet Single-Line Footer */}
              <SongLibrarySection
                activeSongId={activeLibrarySongId}
                hasActiveSong={Boolean(activeSong)}
                searchQuery={isYoutubeUrl ? '' : ytUrl}
                refreshKey={libraryRefreshKey}
                disabled={ytLoading}
                onSelectLibrarySong={handleSelectLibrarySong}
                onRetranscribeYoutube={(url, mode) => {
                  setYtUrl(url);
                  setYtMode(mode);
                  void runYoutubeTranscribe(url, mode, true);
                }}
                onUploadMidiClick={() => {
                  setOpenMenu(null);
                  fileInputRef.current?.click();
                }}
                onSwitchFreePlay={handleSwitchFreePlay}
              />
            </div>
          )}

          {/* Audio Engine Popover (Right) */}
          {openMenu === 'sound' && (
            <div className="animate-slide-down fixed right-4 top-[62px] z-40 w-[296px] rounded-xl border border-white/[0.10] bg-[#121216]/96 p-4 shadow-[0_24px_64px_rgba(0,0,0,0.82)] backdrop-blur-2xl">
              <div className="mb-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
                Concert Sound Engine
              </div>
              <div className="mb-3 space-y-1">
                {(
                  [
                    { id: 'grand', label: 'Yamaha C5 Concert Grand', sub: '5-Layer Multi-Velocity + Pedal' },
                    { id: 'steinway', label: 'Steinway Concert Grand', sub: '4-Layer 48kHz Multi-Velocity' },
                    { id: 'epiano', label: 'Electric Piano', sub: '' },
                    { id: 'synth', label: 'Synth Lead', sub: '' },
                    { id: 'pad', label: 'Warm Pad', sub: '' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      unlockAudio();
                      handlePresetChange(p.id);
                      setOpenMenu(null);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition ${
                      soundPreset === p.id
                        ? 'bg-white/[0.10] text-[#F4F1EA]'
                        : 'text-[#B0ADA6] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-medium">{p.label}</div>
                      {p.sub && (
                        <div className="truncate text-[11.5px] text-[#8A8883]">{p.sub}</div>
                      )}
                    </div>
                    {soundPreset === p.id && <Check className="h-4 w-4 shrink-0 text-[#D8A35D]" />}
                  </button>
                ))}
              </div>

              {/* Studio Custom SoundFont (.sf2) Section (e.g. Yamaha CFX Studio Grand .sf2) */}
              <div className="mb-3 border-t border-white/[0.07] pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
                    Custom SoundFont (.sf2)
                  </span>
                  {sf2Loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D8A35D]" />}
                </div>

                {sf2Info && (
                  <div className="mb-2 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        unlockAudio();
                        handlePresetChange('sf2');
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition ${
                        soundPreset === 'sf2'
                          ? 'bg-[#D8A35D]/18 text-[#FAF8F4] ring-1 ring-inset ring-[#D8A35D]/40'
                          : 'bg-white/[0.04] text-[#D2CFC8] hover:bg-white/[0.08]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium">{sf2Info.name}</div>
                        <div className="truncate text-[11px] text-[#9A9892]">
                          {sf2Info.presets.length} {sf2Info.presets.length === 1 ? 'preset' : 'presets'} loaded
                        </div>
                      </div>
                      {soundPreset === 'sf2' && <Check className="h-4 w-4 shrink-0 text-[#D8A35D]" />}
                    </button>

                    {sf2Info.presets.length > 1 && (
                      <select
                        value={sf2Info.activePresetIndex}
                        onChange={(e) => {
                          audioEngine.setSoundFontPreset(Number(e.target.value));
                          handlePresetChange('sf2');
                        }}
                        className="w-full rounded-lg border border-white/[0.10] bg-[#16161B] px-2.5 py-1.5 text-[12.5px] text-[#EAE7E0] outline-none focus:border-[#D8A35D]/50"
                        title="Select SoundFont preset"
                      >
                        {sf2Info.presets.map((pr) => (
                          <option key={pr.index} value={pr.index}>
                            {pr.bank}:{pr.preset} — {pr.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={sf2Loading}
                  onClick={() => sf2InputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/[0.10] bg-white/[0.04] px-3 py-2 text-[13px] font-medium text-[#DEDAD2] transition hover:border-white/[0.20] hover:bg-white/[0.08] hover:text-[#FAF8F4] disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{sf2Info ? 'Replace .sf2 SoundFont' : 'Import .sf2 (Yamaha CFX, etc.)'}</span>
                </button>
                {sf2Error && (
                  <p className="mt-1.5 text-[12px] text-rose-400">{sf2Error}</p>
                )}
              </div>

              <div className="border-t border-white/[0.07] pt-3">
                <div className="mb-2 flex justify-between text-[13px] text-[#B0ADA6]">
                  <span>Piano Volume</span>
                  <span className="font-mono text-[#F4F1EA]">{Math.round(volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  className="minimal-slider-light w-full"
                />
              </div>
            </div>
          )}
        </header>
      )}

      {/* Editorial Live Chord HUD (when sheet music is hidden or playing free) */}
      {!settings.zenMode && !sheetOpen && settings.showChordHud !== false && chord && (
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

      {/* Zen Mode Restore Button */}
      {settings.zenMode && (
        <button
          onClick={() => setSettings((prev) => ({ ...prev, zenMode: false }))}
          className="group fixed right-4 top-4 z-50 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-zinc-950/70 text-zinc-300 opacity-40 shadow-[0_4px_20px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-all duration-200 hover:scale-105 hover:border-white/30 hover:bg-zinc-900/90 hover:text-white hover:opacity-100 hover:shadow-[0_0_20px_rgba(255,255,255,0.12)] active:scale-95"
          title="Show Menu (Esc)"
          aria-label="Show Menu (Esc)"
        >
          <Eye className="h-4 w-4 transition-transform duration-200 group-hover:scale-110" />
        </button>
      )}

      {/* Theme & Design Studio Drawer */}
      {!settings.zenMode && (
        <ThemeStudioPanel
          open={studioOpen}
          onClose={handleCloseStudio}
          settings={settings}
          onChange={setSettings}
          reverbMix={reverbMix}
          onReverbChange={handleReverbChange}
          onResetDefaults={handleResetDefaults}
        />
      )}

      {/* Sheet Music (VexFlow Grand Staff) Panel — with Docked YouTube Video on the far left */}
      <SheetMusicPanel
        open={sheetOpen}
        zenMode={settings.zenMode}
        onClose={handleToggleSheet}
        song={activeSong}
        currentTimeMs={playerState.currentTimeMs}
        getCurrentTimeMs={getPlayerTimeMs}
        onSeek={handleSeek}
        rightOccupied={studioOpen}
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
        leftSlot={
          <FloatingYoutubePlayer
            ref={ytPlayerRef}
            open={ytPlayerOpen}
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

      {/* Harmony Lab / Advanced Chord Progression Manual */}
      {!settings.zenMode && (
        <HarmonyManualPanel
          open={harmonyOpen}
          onClose={handleCloseHarmony}
          liveChord={chord}
          onAuditionChord={handleAuditionChord}
          onLoadProgression={handleLoadProgression}
          onPlaySequence={handlePlaySequence}
        />
      )}
    </div>
  );
}

export default App;
