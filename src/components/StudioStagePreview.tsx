import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MidiEngine } from '../engine/MidiEngine';
import { MidiPlayer } from '../engine/MidiPlayer';
import { detectChord } from '../engine/ChordDetector';
import { ChordResult, ParsedMidiFile, ParsedMidiNote, VisualizerSettings } from '../types/midi';
import { VisualizerCanvas } from './VisualizerCanvas';

interface StudioStagePreviewProps {
  liveMidiEngine: MidiEngine;
  settings: VisualizerSettings;
  onUnlockAudio: () => void;
  keyboardPlayEnabled: boolean;
  keyboardOctaveShift: number;
  demoPlaying: boolean;
  demoSoundEnabled: boolean;
}

/**
 * Builds a serene, expressive 4-bar conservatory showcase piece (Cmaj9 → Am9 → D9#11 → G13 → Cmaj9)
 * spanning white keys, black keys, and varied velocities so every palette swatch, glow,
 * corner radius, particle effect, and the Live Chord HUD can be previewed instantaneously.
 */
function createShowcaseMidiFile(): ParsedMidiFile {
  const raw: [number, number, number, number][] = [
    // Bar 1: Cmaj9 rising arpeggio (0–2000ms)
    [48, 0, 1850, 74],
    [55, 160, 1680, 72],
    [60, 320, 1520, 82],
    [64, 480, 1360, 88],
    [67, 640, 1200, 92],
    [71, 800, 1040, 96],
    [74, 980, 880, 104],
    [76, 1240, 620, 90],
    [74, 1540, 360, 76],

    // Bar 2: Am9 → D9(#11) with black keys F#, C#, G# (2000–4000ms)
    [45, 2000, 1000, 78],
    [52, 2140, 860, 74],
    [60, 2280, 720, 84],
    [64, 2420, 580, 90],
    [67, 2560, 440, 94],
    [71, 2700, 320, 98],
    // D9(#11) — vivid black keys (F#, G#/Ab, C#)
    [50, 3000, 950, 86],
    [54, 3120, 830, 88],
    [60, 3240, 710, 92],
    [64, 3360, 590, 96],
    [66, 3480, 470, 108],
    [68, 3620, 340, 102],
    [73, 3760, 220, 94],

    // Bar 3: Dm9 → G13(b9) with Bb, Eb, Ab (4000–6000ms)
    [50, 4000, 980, 76],
    [57, 4150, 830, 72],
    [60, 4300, 680, 82],
    [65, 4450, 530, 88],
    [69, 4600, 380, 94],
    [72, 4760, 240, 84],
    // G13(b9)
    [43, 5000, 960, 92],
    [53, 5140, 820, 84],
    [59, 5260, 700, 88],
    [64, 5380, 580, 96],
    [68, 5500, 460, 110],
    [70, 5660, 320, 98],
    [63, 5800, 190, 82],

    // Bar 4: Resolving Cmaj9 grand roll (6000–8000ms)
    [48, 6000, 1750, 88],
    [55, 6100, 1650, 84],
    [62, 6200, 1550, 88],
    [64, 6300, 1450, 94],
    [67, 6400, 1350, 100],
    [71, 6500, 1250, 106],
    [76, 6620, 1120, 112],
    [79, 6820, 920, 98],
    [74, 7180, 560, 72],
    [72, 7480, 380, 64],
  ];

  const notes: ParsedMidiNote[] = raw
    .map(([note, startTimeMs, durationMs, velocity]) => ({
      note,
      startTimeMs,
      durationMs,
      endTimeMs: startTimeMs + durationMs,
      velocity,
      channel: 0,
      track: note >= 60 ? 0 : 1,
    }))
    .sort((a, b) => a.startTimeMs - b.startTimeMs);

  return {
    name: 'Studio Live Showcase',
    durationMs: 8000,
    bpm: 120,
    timeSignature: [4, 4],
    tracks: 2,
    notes,
    pedalEvents: [
      { startTimeMs: 0, endTimeMs: 1920 },
      { startTimeMs: 2000, endTimeMs: 2940 },
      { startTimeMs: 3000, endTimeMs: 3940 },
      { startTimeMs: 4000, endTimeMs: 4940 },
      { startTimeMs: 5000, endTimeMs: 5940 },
      { startTimeMs: 6000, endTimeMs: 7850 },
    ],
  };
}

/**
 * Real-time interactive preview of the actual PiaMid VisualizerCanvas stage,
 * complete with looping falling-notes showcase, live MIDI/keyboard mirroring,
 * clickable piano keys, OBS transparency backdrop, and Live Chord HUD.
 */
export const StudioStagePreview: React.FC<StudioStagePreviewProps> = React.memo(
  ({
    liveMidiEngine,
    settings,
    onUnlockAudio,
    keyboardPlayEnabled,
    keyboardOctaveShift,
    demoPlaying,
    demoSoundEnabled,
  }) => {
    const previewEngine = useMemo(() => new MidiEngine(), []);
    const previewPlayer = useMemo(() => new MidiPlayer(previewEngine), [previewEngine]);
    const showcaseSong = useMemo(() => createShowcaseMidiFile(), []);

    const [previewChord, setPreviewChord] = useState<ChordResult | null>(null);
    const demoSoundRef = useRef(demoSoundEnabled);
    demoSoundRef.current = demoSoundEnabled;
    const isMirroringRef = useRef(false);
    const soundingNotesRef = useRef<Set<number>>(new Set());

    // Load looping showcase song into isolated preview player
    useEffect(() => {
      previewPlayer.loadSong(showcaseSong);
      previewPlayer.setMode('playalong');
      previewPlayer.setLoopRange(0, showcaseSong.durationMs);
      return () => {
        previewPlayer.stop();
        previewEngine.panic();
      };
    }, [previewPlayer, previewEngine, showcaseSong]);

    // Toggle demo playback cleanly
    useEffect(() => {
      if (demoPlaying) {
        previewPlayer.play();
      } else {
        previewPlayer.pause();
        previewEngine.panic();
        // Release any demo-triggered audio notes on the live sound engine
        if (soundingNotesRef.current.size > 0) {
          const now = performance.now();
          soundingNotesRef.current.forEach((n) => {
            liveMidiEngine.triggerNoteOff(n, now, 'keyboard');
          });
          soundingNotesRef.current.clear();
        }
      }
    }, [demoPlaying, previewPlayer, previewEngine, liveMidiEngine]);

    // Silence any lingering demo audio notes if user mutes demo sound
    useEffect(() => {
      if (!demoSoundEnabled && soundingNotesRef.current.size > 0) {
        const now = performance.now();
        soundingNotesRef.current.forEach((n) => {
          liveMidiEngine.triggerNoteOff(n, now, 'keyboard');
        });
        soundingNotesRef.current.clear();
      }
    }, [demoSoundEnabled, liveMidiEngine]);

    // Bridge pointer clicks & optional demo audio -> liveMidiEngine, AND liveMidiEngine -> previewEngine
    useEffect(() => {
      let chordTimer: number | null = null;

      const scheduleChordUpdate = () => {
        if (chordTimer !== null) return;
        chordTimer = window.setTimeout(() => {
          chordTimer = null;
          const active: number[] = [];
          for (let n = 0; n < 128; n++) {
            if (previewEngine.keyVelocities[n] > 0 || previewEngine.sustainedNotes[n] === 1) {
              active.push(n);
            }
          }
          const detected = detectChord(active);
          setPreviewChord((prev) => {
            if (prev === null && detected === null) return prev;
            if (
              prev !== null &&
              detected !== null &&
              prev.name === detected.name &&
              prev.notes.length === detected.notes.length
            ) {
              return prev;
            }
            return detected;
          });
        }, 28);
      };

      // Preview canvas clicks & optional demo audio -> real AudioEngine via liveMidiEngine
      const unsubPreviewOn = previewEngine.onNoteOn((note, vel, ts, source) => {
        scheduleChordUpdate();
        if (isMirroringRef.current) return;
        if (source === 'pointer') {
          onUnlockAudio();
          liveMidiEngine.triggerNoteOn(note, vel, ts, 'pointer');
        } else if (source === 'player' && demoSoundRef.current) {
          onUnlockAudio();
          soundingNotesRef.current.add(note);
          liveMidiEngine.triggerNoteOn(note, Math.min(115, vel), ts, 'keyboard');
        }
      });

      const unsubPreviewOff = previewEngine.onNoteOff((note, ts, source) => {
        scheduleChordUpdate();
        if (isMirroringRef.current) return;
        if (source === 'pointer') {
          liveMidiEngine.triggerNoteOff(note, ts, 'pointer');
        } else if (source === 'player' && soundingNotesRef.current.has(note)) {
          soundingNotesRef.current.delete(note);
          liveMidiEngine.triggerNoteOff(note, ts, 'keyboard');
        }
      });

      // Mirror real MIDI hardware / computer keyboard / Test Chord into preview canvas
      const unsubLiveOn = liveMidiEngine.onNoteOn((note, vel, ts, source) => {
        if (source === 'pointer' || soundingNotesRef.current.has(note)) return;
        isMirroringRef.current = true;
        try {
          previewEngine.triggerNoteOn(note, vel, ts, 'midi');
        } finally {
          isMirroringRef.current = false;
        }
      });

      const unsubLiveOff = liveMidiEngine.onNoteOff((note, ts, source) => {
        if (source === 'pointer') return;
        isMirroringRef.current = true;
        try {
          previewEngine.triggerNoteOff(note, ts, 'midi');
        } finally {
          isMirroringRef.current = false;
        }
      });

      return () => {
        if (chordTimer !== null) window.clearTimeout(chordTimer);
        unsubPreviewOn();
        unsubPreviewOff();
        unsubLiveOn();
        unsubLiveOff();
        if (soundingNotesRef.current.size > 0) {
          const now = performance.now();
          soundingNotesRef.current.forEach((n) => {
            liveMidiEngine.triggerNoteOff(n, now, 'keyboard');
          });
          soundingNotesRef.current.clear();
        }
      };
    }, [previewEngine, liveMidiEngine, onUnlockAudio]);

    const isWideRange = settings.keyRange === '76' || settings.keyRange === '88';

    return (
      <div
        className={`relative h-full min-h-[240px] w-full overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(22,22,20,0.16),0_16px_40px_-14px_rgba(22,22,20,0.28)] transition-[max-width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isWideRange ? 'max-w-[980px]' : 'max-w-[740px]'
        }`}
        style={
          settings.customTheme.transparentBg
            ? {
                backgroundColor: '#18181b',
                backgroundImage:
                  'linear-gradient(45deg, #222227 25%, transparent 25%), linear-gradient(-45deg, #222227 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #222227 75%), linear-gradient(-45deg, transparent 75%, #222227 75%)',
                backgroundSize: '18px 18px',
                backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0px',
              }
            : { backgroundColor: settings.customTheme.background }
        }
      >
        {/* Real 60fps PiaMid Stage Canvas */}
        <VisualizerCanvas
          midiEngine={previewEngine}
          midiPlayer={previewPlayer}
          settings={settings}
          song={demoPlaying ? showcaseSong : null}
          onUnlockAudio={onUnlockAudio}
          keyboardPlayEnabled={keyboardPlayEnabled}
          keyboardOctaveShift={keyboardOctaveShift}
          compact={true}
        />

        {/* Real Live Chord HUD Preview (toggles directly with Live Chord HUD switch!) */}
        {settings.showChordHud !== false && previewChord && (
          <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-3">
            <div className="flex items-baseline gap-2 rounded-full border border-white/[0.11] bg-[#0B0B0D]/80 px-3.5 py-1 backdrop-blur-xl">
              <span className="font-editorial text-[19px] leading-none text-[#F4F3EF]">
                {previewChord.name}
              </span>
              <span className="text-[11px] text-[#B8B5AE]">{previewChord.quality}</span>
              <span className="hidden font-mono text-[10.5px] text-[#9A9892] sm:inline">
                {previewChord.notes.join(' · ')}
              </span>
            </div>
          </div>
        )}
      </div>
    );
  }
);
StudioStagePreview.displayName = 'StudioStagePreview';
