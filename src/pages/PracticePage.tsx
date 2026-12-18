import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDownRight,
  ArrowUpRight,
  Hand,
  Key,
  ListNumbers,
  MusicNotes,
  PianoKeys,
  Play,
  SpeakerHigh,
  Stack,
  Stop,
} from '@phosphor-icons/react';
import { MidiEngine } from '../engine/MidiEngine';
import { ParsedMidiFile } from '../types/midi';
import {
  ArpeggioInversionKey,
  CHORD_QUALITIES_20,
  CHORD_ROOTS_17,
  ChordPageGroup,
  HandMode,
  KEY_SIGNATURES_TABLE,
  PIANO_NOTION_EXERCISES_15,
  SCALES_AND_ARPEGGIOS_24,
  THEORETICAL_SCALES_NOTE,
  buildBookArpeggioSequence,
  buildBookExerciseSequence,
  buildBookScaleSequence,
  chordVoicingsToParsedMidi,
  practiceStepsToParsedMidi,
  resolveBookChord,
} from '../engine/PianoNotionEngine';
import { KeyHighlight, PianoNotionKeyboard } from '../components/PianoNotionKeyboard';
import {
  ChordVoicingsStaff,
  ExerciseGrandStaff,
  KeySignatureBadgeSvg,
  SequenceGrandStaff,
} from '../components/PianoNotionNotation';
import { GallerySlider } from '../components/ui/StudioControls';
import { GallerySelect } from '../components/GallerySelect';

interface PracticePageProps {
  midiEngine: MidiEngine;
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
  onLoadParsedMidi: (parsed: ParsedMidiFile) => void;
}

type ChapterId = 'scales' | 'chords' | 'exercises' | 'keysigs';
type ScalePracticeView = 'scale' | ArpeggioInversionKey;
type ExerciseDirection = 'ascending' | 'descending' | 'full';

const CHORD_GROUPS: { id: ChordPageGroup; label: string }[] = [
  { id: 'triads', label: 'Triads & dim7' },
  { id: 'sus_sixth', label: 'Sus, ♭5 & 6th' },
  { id: 'sevenths', label: '7th & 7♭9' },
  { id: 'extended', label: '9th · 11th · 13th' },
];

const MAJOR_KEYS_12 = SCALES_AND_ARPEGGIOS_24.filter((k) => k.mode === 'major');

/**
 * Dedicated full-screen conservatory technique page powered by
 * Bobby Cyr — "Piano Notion: The Complete Guide to Playing Piano" (112 pp.).
 */
export const PracticePage: React.FC<PracticePageProps> = React.memo(
  ({ midiEngine, onAuditionChord, onLoadParsedMidi }) => {
    const [chapter, setChapter] = useState<ChapterId>('scales');
    const [handMode, setHandMode] = useState<HandMode>('both');
    const [bpm, setBpm] = useState<number>(88);

    // Chapter 1: Scales & Arpeggios (24 keys, pp. 4–27)
    const [scaleFilter, setScaleFilter] = useState<'all' | 'major' | 'minor'>('all');
    const [selectedScaleId, setSelectedScaleId] = useState<string>('c-major');
    const [scaleView, setScaleView] = useState<ScalePracticeView>('scale');
    const [octaves, setOctaves] = useState<1 | 2>(2);

    // Chapter 2: Chords (340 chords, pp. 28–95)
    const [selectedChordRootId, setSelectedChordRootId] = useState<string>('C');
    const [selectedChordQualityId, setSelectedChordQualityId] = useState<string>('maj');
    const [selectedVoicingIdx, setSelectedVoicingIdx] = useState<number>(0);

    // Chapter 3: Exercises (15 drills, pp. 96–110)
    const [selectedExerciseId, setSelectedExerciseId] = useState<number>(1);
    const [exerciseDirection, setExerciseDirection] = useState<ExerciseDirection>('ascending');
    const [exerciseKeyId, setExerciseKeyId] = useState<string>('c-major');

    // Interactive Step Demo Playback state
    const [isPlayingDemo, setIsPlayingDemo] = useState<boolean>(false);
    const [activeStepIndex, setActiveStepIndex] = useState<number>(-1);
    const demoTimerRef = useRef<number | null>(null);
    const demoRunIdRef = useRef<number>(0);

    // Live MIDI / Computer Keyboard pressed notes
    const [liveNotes, setLiveNotes] = useState<number[]>([]);

    const stopDemo = useCallback(() => {
      demoRunIdRef.current++;
      if (demoTimerRef.current !== null) {
        window.clearTimeout(demoTimerRef.current);
        demoTimerRef.current = null;
      }
      setIsPlayingDemo(false);
      setActiveStepIndex(-1);
    }, []);

    useEffect(() => {
      const pressed = new Set<number>();
      const unsubOn = midiEngine.onNoteOn((note, _vel, _ts, source) => {
        if (source === 'midi' || source === 'keyboard') {
          pressed.add(note);
          setLiveNotes(Array.from(pressed));
        }
      });
      const unsubOff = midiEngine.onNoteOff((note, _ts, source) => {
        if (source === 'midi' || source === 'keyboard') {
          pressed.delete(note);
          setLiveNotes(Array.from(pressed));
        }
      });
      return () => {
        unsubOn();
        unsubOff();
        stopDemo();
      };
    }, [midiEngine, stopDemo]);

    useEffect(() => {
      stopDemo();
    }, [
      chapter,
      selectedScaleId,
      scaleView,
      octaves,
      selectedChordRootId,
      selectedChordQualityId,
      selectedExerciseId,
      exerciseDirection,
      exerciseKeyId,
      stopDemo,
    ]);

    useEffect(() => {
      setSelectedVoicingIdx(0);
    }, [selectedChordRootId, selectedChordQualityId]);

    const filteredScales = useMemo(() => {
      if (scaleFilter === 'all') return SCALES_AND_ARPEGGIOS_24;
      return SCALES_AND_ARPEGGIOS_24.filter((s) => s.mode === scaleFilter);
    }, [scaleFilter]);

    const currentScale = useMemo(
      () => SCALES_AND_ARPEGGIOS_24.find((s) => s.id === selectedScaleId) ?? SCALES_AND_ARPEGGIOS_24[0],
      [selectedScaleId]
    );

    const scalePracticeSteps = useMemo(() => {
      if (scaleView === 'scale') {
        return buildBookScaleSequence(currentScale, octaves);
      }
      return buildBookArpeggioSequence(currentScale, scaleView, octaves);
    }, [currentScale, scaleView, octaves]);

    const resolvedChord = useMemo(
      () => resolveBookChord(selectedChordRootId, selectedChordQualityId),
      [selectedChordRootId, selectedChordQualityId]
    );
    const activeVoicing =
      resolvedChord.voicings[Math.min(selectedVoicingIdx, resolvedChord.voicings.length - 1)] ??
      resolvedChord.voicings[0];

    const currentExercise = useMemo(
      () =>
        PIANO_NOTION_EXERCISES_15.find((e) => e.id === selectedExerciseId) ??
        PIANO_NOTION_EXERCISES_15[0],
      [selectedExerciseId]
    );

    const exerciseKeyEntry = useMemo(
      () => MAJOR_KEYS_12.find((k) => k.id === exerciseKeyId) ?? MAJOR_KEYS_12[0],
      [exerciseKeyId]
    );

    const exerciseBundle = useMemo(
      () => buildBookExerciseSequence(currentExercise, exerciseKeyId),
      [currentExercise, exerciseKeyId]
    );

    const activeExerciseSteps = useMemo(() => {
      if (exerciseDirection === 'ascending') return exerciseBundle.ascending;
      if (exerciseDirection === 'descending') return exerciseBundle.descending;
      return exerciseBundle.all;
    }, [exerciseBundle, exerciseDirection]);

    const effectiveMaxBpm = chapter === 'exercises' ? currentExercise.tempoMax : 140;
    const effectiveMinBpm = chapter === 'exercises' ? currentExercise.tempoMin : 50;
    const clampedBpm = Math.max(effectiveMinBpm, Math.min(effectiveMaxBpm, bpm));

    const handleToggleDemo = useCallback(() => {
      if (isPlayingDemo) {
        stopDemo();
        return;
      }

      const runId = ++demoRunIdRef.current;
      setIsPlayingDemo(true);

      if (chapter === 'chords') {
        const voicings = resolvedChord.voicings;
        const stepMs = Math.round((60000 / clampedBpm) * 1.6);
        const playVoicingIdx = (idx: number) => {
          if (demoRunIdRef.current !== runId) return;
          if (idx >= voicings.length) {
            setIsPlayingDemo(false);
            setActiveStepIndex(-1);
            return;
          }
          setSelectedVoicingIdx(idx);
          setActiveStepIndex(idx);
          const v = voicings[idx];
          const notes =
            handMode === 'rh'
              ? v.rhMidi
              : handMode === 'lh'
                ? v.lhMidi
                : [...v.lhMidi, ...v.rhMidi];
          onAuditionChord(notes, Math.round(stepMs * 0.88));
          demoTimerRef.current = window.setTimeout(() => playVoicingIdx(idx + 1), stepMs);
        };
        playVoicingIdx(0);
        return;
      }

      const steps = chapter === 'scales' ? scalePracticeSteps : activeExerciseSteps;
      const quarterMs = 60000 / clampedBpm;
      const playStep = (idx: number) => {
        if (demoRunIdRef.current !== runId) return;
        if (idx >= steps.length) {
          setIsPlayingDemo(false);
          setActiveStepIndex(-1);
          return;
        }
        const st = steps[idx];
        setActiveStepIndex(idx);
        const notes =
          handMode === 'rh'
            ? [st.rhMidi]
            : handMode === 'lh'
              ? [st.lhMidi]
              : [st.lhMidi, st.rhMidi];
        const stepMs = Math.max(120, Math.round(st.durationBeats * quarterMs));
        onAuditionChord(notes, Math.round(stepMs * 0.88));
        demoTimerRef.current = window.setTimeout(() => playStep(idx + 1), stepMs);
      };
      playStep(0);
    }, [
      isPlayingDemo,
      stopDemo,
      chapter,
      resolvedChord,
      clampedBpm,
      handMode,
      onAuditionChord,
      scalePracticeSteps,
      activeExerciseSteps,
    ]);

    const handleSendToPianoRoll = useCallback(() => {
      stopDemo();
      if (chapter === 'scales') {
        const viewLabel =
          scaleView === 'scale'
            ? `${octaves}-Octave Scale`
            : `${currentScale.arpeggios.find((a) => a.inversion === scaleView)?.label ?? 'Arpeggio'} (${octaves}-Oct)`;
        const parsed = practiceStepsToParsedMidi({
          title: `${currentScale.title} — ${viewLabel}`,
          steps: scalePracticeSteps,
          bpm: clampedBpm,
          handMode,
          timeSignature: [4, 4],
        });
        onLoadParsedMidi(parsed);
        return;
      }
      if (chapter === 'chords') {
        const parsed = chordVoicingsToParsedMidi(resolvedChord, clampedBpm, handMode);
        onLoadParsedMidi(parsed);
        return;
      }
      if (chapter === 'exercises') {
        const dirLabel =
          exerciseDirection === 'full'
            ? 'Full 16 Bars'
            : exerciseDirection === 'ascending'
              ? 'Ascending'
              : 'Descending';
        const parsed = practiceStepsToParsedMidi({
          title: `Piano Notion ${currentExercise.title} (${exerciseKeyEntry.title} · ${dirLabel})`,
          steps: activeExerciseSteps,
          bpm: clampedBpm,
          handMode,
          timeSignature: currentExercise.timeSignature,
        });
        onLoadParsedMidi(parsed);
      }
    }, [
      stopDemo,
      chapter,
      scaleView,
      octaves,
      currentScale,
      scalePracticeSteps,
      clampedBpm,
      handMode,
      onLoadParsedMidi,
      resolvedChord,
      exerciseDirection,
      currentExercise,
      exerciseKeyEntry,
      activeExerciseSteps,
    ]);

    const keyboardConfig = useMemo<{
      startMidi: number;
      endMidi: number;
      highlights: KeyHighlight[];
    }>(() => {
      if (chapter === 'scales') {
        const ascLen =
          scaleView === 'scale' ? (octaves === 1 ? 8 : 15) : octaves === 1 ? 4 : 7;
        const baseSteps = scalePracticeSteps.slice(0, ascLen);
        const highlights: KeyHighlight[] = [];

        baseSteps.forEach((st) => {
          if (handMode === 'both' || handMode === 'rh') {
            highlights.push({ midi: st.rhMidi, hand: 'rh', finger: st.rhFinger });
          }
          if (handMode === 'both' || handMode === 'lh') {
            highlights.push({ midi: st.lhMidi, hand: 'lh', finger: st.lhFinger });
          }
        });

        if (activeStepIndex >= 0 && scalePracticeSteps[activeStepIndex]) {
          const cur = scalePracticeSteps[activeStepIndex];
          if (handMode === 'both' || handMode === 'rh') {
            highlights.push({ midi: cur.rhMidi, hand: 'rh', finger: cur.rhFinger, active: true });
          }
          if (handMode === 'both' || handMode === 'lh') {
            highlights.push({ midi: cur.lhMidi, hand: 'lh', finger: cur.lhFinger, active: true });
          }
        }

        const allMidis = highlights.map((h) => h.midi);
        const lo = allMidis.length > 0 ? Math.min(...allMidis) : 48;
        const hi = allMidis.length > 0 ? Math.max(...allMidis) : 84;
        return {
          startMidi: Math.floor(lo / 12) * 12,
          endMidi: Math.ceil((hi + 1) / 12) * 12,
          highlights,
        };
      }

      if (chapter === 'chords') {
        const highlights: KeyHighlight[] = [];
        if (handMode === 'both' || handMode === 'lh') {
          activeVoicing.lhMidi.forEach((m, i) => {
            highlights.push({
              midi: m,
              hand: 'lh',
              finger: activeVoicing.lhFingers[i],
              active: isPlayingDemo,
            });
          });
        }
        if (handMode === 'both' || handMode === 'rh') {
          activeVoicing.rhMidi.forEach((m, i) => {
            highlights.push({
              midi: m,
              hand: 'rh',
              finger: activeVoicing.rhFingers[i],
              active: isPlayingDemo,
            });
          });
        }
        const allMidis = highlights.map((h) => h.midi);
        const lo = allMidis.length > 0 ? Math.min(...allMidis) : 48;
        const hi = allMidis.length > 0 ? Math.max(...allMidis) : 84;
        return {
          startMidi: Math.max(36, Math.floor(lo / 12) * 12),
          endMidi: Math.min(96, Math.max(Math.floor(lo / 12) * 12 + 36, Math.ceil((hi + 1) / 12) * 12)),
          highlights,
        };
      }

      const notesPerBar = currentExercise.ascRhFingers.length;
      const barStart =
        activeStepIndex >= 0
          ? Math.floor(activeStepIndex / notesPerBar) * notesPerBar
          : 0;
      const barSlice = activeExerciseSteps.slice(barStart, barStart + notesPerBar);
      const highlights: KeyHighlight[] = [];

      barSlice.forEach((st) => {
        if (handMode === 'both' || handMode === 'rh') {
          highlights.push({ midi: st.rhMidi, hand: 'rh', finger: st.rhFinger });
        }
        if (handMode === 'both' || handMode === 'lh') {
          highlights.push({ midi: st.lhMidi, hand: 'lh', finger: st.lhFinger });
        }
      });

      if (activeStepIndex >= 0 && activeExerciseSteps[activeStepIndex]) {
        const cur = activeExerciseSteps[activeStepIndex];
        if (handMode === 'both' || handMode === 'rh') {
          highlights.push({ midi: cur.rhMidi, hand: 'rh', finger: cur.rhFinger, active: true });
        }
        if (handMode === 'both' || handMode === 'lh') {
          highlights.push({ midi: cur.lhMidi, hand: 'lh', finger: cur.lhFinger, active: true });
        }
      }

      return { startMidi: 48, endMidi: 84, highlights };
    }, [
      chapter,
      scaleView,
      octaves,
      scalePracticeSteps,
      handMode,
      activeStepIndex,
      activeVoicing,
      isPlayingDemo,
      currentExercise,
      activeExerciseSteps,
    ]);

    const activeTableData = (() => {
      if (scaleView === 'scale') {
        return {
          notes: currentScale.scaleNotes,
          rhFingers: currentScale.scaleRhFingers,
          lhFingers: currentScale.scaleLhFingers,
        };
      }
      const arp =
        currentScale.arpeggios.find((a) => a.inversion === scaleView) ?? currentScale.arpeggios[0];
      return {
        notes: arp.noteNames,
        rhFingers: arp.rhFingers,
        lhFingers: arp.lhFingers,
      };
    })();

    const exerciseBar1Notes = activeExerciseSteps.slice(0, currentExercise.ascRhFingers.length);

    return (
      <div className="fixed inset-x-0 bottom-0 top-[56px] z-20 flex flex-col overflow-hidden bg-[#F9F8F6] text-[#161614]">
        {/* Sub-Navigation Bar: Piano Notion Title + 4 Book Chapters */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] bg-white px-6 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F3F2EE] text-[#161614] ring-1 ring-inset ring-black/[0.07]">
              <PianoKeys size={16} weight="duotone" />
            </div>
            <div className="flex items-baseline gap-2.5">
              <h1 className="font-editorial text-[22px] font-medium leading-none text-[#161614]">
                Piano Notion
              </h1>
              <span className="hidden text-[12.5px] text-[#787670] md:inline">
                Scales, Arpeggios, Chords
              </span>
            </div>
          </div>

          <nav
            aria-label="Piano Notion chapters"
            className="relative flex items-center gap-0.5 rounded-full bg-[#ECEAE4] p-1 ring-1 ring-inset ring-black/[0.05]"
          >
            {(
              [
                { id: 'scales', label: 'Scales & Arpeggios', icon: MusicNotes },
                { id: 'chords', label: 'Chords (340)', icon: Stack },
                { id: 'exercises', label: '15 Exercises', icon: ListNumbers },
                { id: 'keysigs', label: 'Key Signatures', icon: Key },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = chapter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    stopDemo();
                    setChapter(id);
                  }}
                  className={`relative flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors ${
                    active ? 'text-[#161614]' : 'text-[#5A5853] hover:text-[#161614]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="practice-chapter-pill"
                      transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.78 }}
                      className="absolute inset-0 rounded-full bg-white shadow-[0_1px_2px_rgba(22,22,20,0.08),0_0_0_1px_rgba(22,22,20,0.05)]"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-1.5">
                    <Icon size={14} weight={active ? 'fill' : 'regular'} />
                    <span>{label}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Full-Viewport Practice Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* ============================================================
              CHAPTER 1: SCALES & ARPEGGIOS (24 KEYS, pp. 4–27)
          ============================================================ */}
          {chapter === 'scales' && (
            <>
              <aside className="flex w-[268px] shrink-0 flex-col border-r border-black/[0.07] bg-[#F3F2EE]">
                <div className="border-b border-black/[0.07] p-3">
                  <div className="grid grid-cols-3 gap-0.5 rounded-full bg-[#E6E4DD] p-0.5">
                    {(['all', 'major', 'minor'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setScaleFilter(f)}
                        className={`rounded-full py-1.5 text-[12px] font-medium capitalize transition ${
                          scaleFilter === f
                            ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                            : 'text-[#6B6963] hover:text-[#161614]'
                        }`}
                      >
                        {f === 'all' ? 'All 24' : f}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="gallery-scroll flex-1 overflow-y-auto p-2.5">
                  <div className="space-y-0.5">
                    {filteredScales.map((item) => {
                      const selected = item.id === currentScale.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedScaleId(item.id)}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left transition ${
                            selected
                              ? 'bg-white text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_1px_2px_rgba(22,22,20,0.06),0_0_0_1px_rgba(22,22,20,0.07)]'
                              : 'text-[#4A4945] hover:bg-black/[0.04] hover:text-[#161614]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className={`truncate text-[13.5px] ${selected ? 'font-semibold' : 'font-medium'}`}>
                              {item.title}
                            </div>
                            {item.enharmonicAlias && (
                              <div className="text-[11px] text-[#85837C]">
                                {item.enharmonicAlias}
                              </div>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-[#85837C]">
                            p.{item.page}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </aside>

              <main className="gallery-scroll min-w-0 flex-1 space-y-5 overflow-y-auto px-8 py-7">
                <div className="mx-auto w-full max-w-[1040px] space-y-5 pb-8">
                  {/* Hero Header + Action Controls */}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <h2 className="font-editorial text-[36px] font-normal leading-none text-[#161614]">
                          {currentScale.title}
                        </h2>
                        {currentScale.enharmonicAlias && (
                          <span className="text-[15px] text-[#787670]">
                            ({currentScale.enharmonicAlias})
                          </span>
                        )}
                        <span className="rounded bg-black/[0.05] px-2 py-0.5 font-mono text-[11.5px] text-[#6B6963]">
                          Book p.{currentScale.page}
                        </span>
                      </div>
                      <p className="mt-2 text-[14px] text-[#5A5853]">
                        {currentScale.mode === 'minor'
                          ? 'Harmonic minor scale (raised 7th) & minor arpeggios in all 3 inversions with exact two-hand fingerings.'
                          : 'Major scale & major arpeggios in all 3 inversions with exact two-hand fingerings.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleDemo}
                        className={`flex h-9.5 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition active:scale-[0.98] ${
                          isPlayingDemo
                            ? 'bg-[#9A5B13] text-white'
                            : 'bg-[#161614] text-white hover:bg-[#2C2C29]'
                        }`}
                      >
                        {isPlayingDemo ? (
                          <Stop size={14} weight="fill" />
                        ) : (
                          <Play size={14} weight="fill" />
                        )}
                        <span>{isPlayingDemo ? 'Stop' : 'Play demo'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSendToPianoRoll}
                        className="gallery-card flex h-9.5 items-center gap-2 rounded-full px-4 text-[13px] font-medium text-[#161614] transition hover:bg-[#FAF9F6] active:scale-[0.98]"
                      >
                        <PianoKeys size={15} weight="duotone" className="text-[#9A5B13]" />
                        <span>Practice on Piano Roll</span>
                      </button>
                    </div>
                  </div>

                  {/* Mode Switcher + Hands + Octaves + Tempo */}
                  <div className="gallery-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { id: 'scale', label: 'Scale' },
                          { id: 'root', label: 'Root arpeggio' },
                          { id: 'first', label: '1st inversion' },
                          { id: 'second', label: '2nd inversion' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setScaleView(m.id)}
                          className={`h-8 rounded-full px-3.5 text-[12.5px] font-medium transition ${
                            scaleView === m.id
                              ? 'bg-[#161614] text-white'
                              : 'text-[#5A5853] hover:bg-black/[0.05] hover:text-[#161614]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center rounded-full bg-[#ECEAE4] p-0.5">
                        {([1, 2] as const).map((oct) => (
                          <button
                            key={oct}
                            type="button"
                            onClick={() => setOctaves(oct)}
                            className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                              octaves === oct
                                ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                                : 'text-[#6B6963] hover:text-[#161614]'
                            }`}
                          >
                            {oct} oct
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center rounded-full bg-[#ECEAE4] p-0.5">
                        {(
                          [
                            { id: 'both', label: 'Both' },
                            { id: 'rh', label: 'R.H.' },
                            { id: 'lh', label: 'L.H.' },
                          ] as const
                        ).map((h) => (
                          <button
                            key={h.id}
                            type="button"
                            onClick={() => setHandMode(h.id)}
                            className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                              handMode === h.id
                                ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                                : 'text-[#6B6963] hover:text-[#161614]'
                            }`}
                          >
                            {h.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2.5 text-[12px]">
                        <span className="w-[54px] text-right font-mono font-semibold text-[#161614]">
                          {clampedBpm} BPM
                        </span>
                        <div className="w-24">
                          <GallerySlider
                            min={50}
                            max={140}
                            step={2}
                            value={clampedBpm}
                            onValueChange={setBpm}
                            ariaLabel="Scale tempo in BPM"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Exact Bobby Cyr Fingering Table (1-Octave Core Pattern) */}
                  <div className="gallery-card rounded-2xl px-6 py-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[14.5px]">
                      <span className="font-semibold text-[#3F3E3A]">
                        Exact book fingerings (
                        {scaleView === 'scale'
                          ? '1-octave core pattern'
                          : currentScale.arpeggios.find((a) => a.inversion === scaleView)?.label}
                        )
                      </span>
                      <div className="flex items-center gap-4 text-[13.5px] font-medium">
                        <span className="flex items-center gap-1.5 text-[#9A5B13]">
                          <span className="h-2.5 w-2.5 rounded-full bg-[#B45309]" />
                          R.H. (Right hand)
                        </span>
                        <span className="flex items-center gap-1.5 text-[#1D4ED8]">
                          <span className="h-2.5 w-2.5 rounded-full bg-[#1D4ED8]" />
                          L.H. (Left hand)
                        </span>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse font-mono">
                        <tbody>
                          <tr className="border-b border-black/[0.08]">
                            <td className="w-20 py-2.5 font-sans text-[14px] font-semibold text-[#787670]">
                              Notes
                            </td>
                            {activeTableData.notes.map((n, idx) => (
                              <td
                                key={idx}
                                onClick={() => {
                                  const st = scalePracticeSteps[idx];
                                  if (st) {
                                    onAuditionChord(
                                      handMode === 'rh'
                                        ? [st.rhMidi]
                                        : handMode === 'lh'
                                          ? [st.lhMidi]
                                          : [st.lhMidi, st.rhMidi],
                                      420
                                    );
                                  }
                                }}
                                className="cursor-pointer py-2.5 text-center text-[18px] font-bold text-[#161614] transition hover:text-[#9A5B13]"
                                title="Click to hear note"
                              >
                                {n}
                              </td>
                            ))}
                          </tr>
                          {(handMode === 'both' || handMode === 'rh') && (
                            <tr className="border-b border-black/[0.05]">
                              <td className="py-2.5 font-sans text-[14px] font-semibold text-[#9A5B13]">
                                R.H.
                              </td>
                              {activeTableData.rhFingers.map((f, idx) => (
                                <td key={idx} className="py-2.5 text-center text-[19px] font-bold text-[#9A5B13]">
                                  {f}
                                </td>
                              ))}
                            </tr>
                          )}
                          {(handMode === 'both' || handMode === 'lh') && (
                            <tr>
                              <td className="py-2.5 font-sans text-[14px] font-semibold text-[#1D4ED8]">
                                L.H.
                              </td>
                              {activeTableData.lhFingers.map((f, idx) => (
                                <td key={idx} className="py-2.5 text-center text-[19px] font-bold text-[#1D4ED8]">
                                  {f}
                                </td>
                              ))}
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Hero Engraved VexFlow Grand Staff with Finger Numbers (1–5) */}
                  <SequenceGrandStaff
                    vexKeySpec={currentScale.vexKeySpec}
                    steps={scalePracticeSteps}
                    handMode={handMode}
                    activeStepIndex={activeStepIndex}
                    beamGroupSize={scaleView === 'scale' ? 4 : 3}
                    showAllFingers={true}
                  />

                  {/* Interactive Piano Keyboard with Live R.H./L.H. Finger Badges */}
                  <PianoNotionKeyboard
                    startMidi={keyboardConfig.startMidi}
                    endMidi={keyboardConfig.endMidi}
                    highlights={keyboardConfig.highlights}
                    liveNotes={liveNotes}
                    onKeyClick={(midi) => onAuditionChord([midi], 450)}
                  />

                  {/* Quick All-3-Inversions Arpeggio Reference Strip */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {currentScale.arpeggios.map((arp) => {
                      const isCurrent = scaleView === arp.inversion;
                      return (
                        <button
                          key={arp.inversion}
                          type="button"
                          onClick={() => setScaleView(arp.inversion)}
                          className={`rounded-2xl p-4 text-left transition ${
                            isCurrent
                              ? 'bg-white shadow-[inset_3px_0_0_0_#9A5B13,0_1px_3px_rgba(22,22,20,0.08),0_0_0_1px_rgba(22,22,20,0.12)]'
                              : 'gallery-card hover:-translate-y-[1px]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[13px] font-semibold text-[#161614]">
                              {arp.label}
                            </span>
                            <span className="font-mono text-[12px] text-[#6B6963]">
                              {arp.noteNames.join(' ')}
                            </span>
                          </div>
                          <div className="mt-2 flex items-center justify-between font-mono text-[12px] font-semibold">
                            <span className="text-[#9A5B13]">R.H. {arp.rhFingers.join(' ')}</span>
                            <span className="text-[#1D4ED8]">L.H. {arp.lhFingers.join(' ')}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </main>
            </>
          )}

          {/* ============================================================
              CHAPTER 2: CHORDS (340 CHORDS = 17 ROOTS × 20 TYPES, pp. 28–95)
          ============================================================ */}
          {chapter === 'chords' && (
            <>
              <aside className="flex w-[268px] shrink-0 flex-col border-r border-black/[0.07] bg-[#F3F2EE]">
                {/* 17 Enharmonic Roots Picker */}
                <div className="border-b border-black/[0.07] p-3.5">
                  <div className="mb-2 flex items-center justify-between text-[11.5px] font-medium text-[#787670]">
                    <span>Root note (17 enharmonics)</span>
                    <span className="font-mono">pp. 28–95</span>
                  </div>
                  <div className="grid grid-cols-6 gap-1">
                    {CHORD_ROOTS_17.map((r) => {
                      const active = r.id === selectedChordRootId;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setSelectedChordRootId(r.id)}
                          className={`h-7.5 rounded-lg font-mono text-[12px] font-semibold transition ${
                            active
                              ? 'bg-[#161614] text-white shadow-[0_1px_2px_rgba(22,22,20,0.2)]'
                              : 'bg-white text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#FAF9F6] hover:text-[#161614]'
                          }`}
                        >
                          {r.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 20 Chord Qualities grouped by Book's 4 Pages */}
                <div className="gallery-scroll flex-1 overflow-y-auto p-3">
                  <div className="space-y-4">
                    {CHORD_GROUPS.map((grp) => {
                      const qualities = CHORD_QUALITIES_20.filter((q) => q.group === grp.id);
                      return (
                        <div key={grp.id}>
                          <div className="mb-1.5 px-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#787670]">
                            {grp.label}
                          </div>
                          <div className="grid grid-cols-1 gap-0.5">
                            {qualities.map((q) => {
                              const active = q.id === selectedChordQualityId;
                              const rootLbl = resolvedChord.root.label;
                              return (
                                <button
                                  key={q.id}
                                  type="button"
                                  onClick={() => setSelectedChordQualityId(q.id)}
                                  className={`flex items-center justify-between rounded-lg px-3 py-1.5 text-left transition ${
                                    active
                                      ? 'bg-white text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_1px_2px_rgba(22,22,20,0.06),0_0_0_1px_rgba(22,22,20,0.07)]'
                                      : 'text-[#4A4945] hover:bg-black/[0.04] hover:text-[#161614]'
                                  }`}
                                >
                                  <span className={`text-[13.5px] ${active ? 'font-semibold' : 'font-medium'}`}>
                                    {rootLbl}
                                    {q.suffix}
                                    {q.altSuffix && (
                                      <span className="ml-1.5 text-[11.5px] font-normal text-[#85837C]">
                                        | {rootLbl}
                                        {q.altSuffix}
                                      </span>
                                    )}
                                  </span>
                                  <span className="font-mono text-[11px] text-[#85837C]">
                                    {q.semitones.length}n
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </aside>

              <main className="gallery-scroll min-w-0 flex-1 space-y-5 overflow-y-auto px-8 py-7">
                <div className="mx-auto w-full max-w-[1040px] space-y-5 pb-8">
                  {/* Chord Hero Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-baseline gap-3">
                        <h2 className="font-editorial text-[38px] font-normal leading-none text-[#161614]">
                          {resolvedChord.displayName}
                        </h2>
                        {resolvedChord.altName && (
                          <span className="text-[16px] text-[#787670]">
                            | {resolvedChord.altName}
                          </span>
                        )}
                        <span className="rounded bg-black/[0.05] px-2 py-0.5 font-mono text-[11.5px] text-[#6B6963]">
                          Book p.{resolvedChord.page}
                        </span>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[13.5px]">
                        <span className="font-mono font-semibold tracking-wider text-[#9A5B13]">
                          {resolvedChord.noteNames.join(' · ')}
                        </span>
                        <span className="text-black/15">|</span>
                        <span className="font-mono text-[12.5px] text-[#6B6963]">
                          Formula: {resolvedChord.quality.formulaLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const notes =
                            handMode === 'rh'
                              ? activeVoicing.rhMidi
                              : handMode === 'lh'
                                ? activeVoicing.lhMidi
                                : [...activeVoicing.lhMidi, ...activeVoicing.rhMidi];
                          onAuditionChord(notes, 1100);
                        }}
                        className="flex h-9.5 items-center gap-2 rounded-full bg-[#161614] px-4 text-[13px] font-medium text-white transition hover:bg-[#2C2C29] active:scale-[0.98]"
                      >
                        <SpeakerHigh size={15} weight="regular" />
                        <span>Hear chord</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleToggleDemo}
                        className={`flex h-9.5 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition active:scale-[0.98] ${
                          isPlayingDemo
                            ? 'bg-[#9A5B13] text-white'
                            : 'gallery-card text-[#161614] hover:bg-[#FAF9F6]'
                        }`}
                      >
                        {isPlayingDemo ? (
                          <Stop size={14} weight="fill" />
                        ) : (
                          <Play size={14} weight="fill" />
                        )}
                        <span>{isPlayingDemo ? 'Stop' : 'Cycle inversions'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSendToPianoRoll}
                        className="gallery-card flex h-9.5 items-center gap-2 rounded-full px-4 text-[13px] font-medium text-[#161614] transition hover:bg-[#FAF9F6] active:scale-[0.98]"
                      >
                        <PianoKeys size={15} weight="duotone" className="text-[#9A5B13]" />
                        <span>Practice on Piano Roll</span>
                      </button>
                    </div>
                  </div>

                  {/* Inversion / 2-Hand Voicing Selector + Hands Toggle */}
                  <div className="gallery-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {resolvedChord.voicings.map((v, idx) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => {
                            setSelectedVoicingIdx(idx);
                            const notes =
                              handMode === 'rh'
                                ? v.rhMidi
                                : handMode === 'lh'
                                  ? v.lhMidi
                                  : [...v.lhMidi, ...v.rhMidi];
                            onAuditionChord(notes, 900);
                          }}
                          className={`h-8 rounded-full px-3.5 text-[12.5px] font-medium transition ${
                            idx === selectedVoicingIdx
                              ? 'bg-[#161614] text-white'
                              : 'text-[#5A5853] hover:bg-black/[0.05] hover:text-[#161614]'
                          }`}
                        >
                          {v.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center rounded-full bg-[#ECEAE4] p-0.5">
                      {(
                        [
                          { id: 'both', label: 'Both' },
                          { id: 'rh', label: 'R.H.' },
                          { id: 'lh', label: 'L.H.' },
                        ] as const
                      ).map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() => setHandMode(h.id)}
                          className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                            handMode === h.id
                              ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                              : 'text-[#6B6963] hover:text-[#161614]'
                          }`}
                        >
                          {h.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Engraved Grand Staff showing ALL Inversions / 2-Hand Voicings */}
                  <ChordVoicingsStaff
                    chord={resolvedChord}
                    selectedVoicingIdx={selectedVoicingIdx}
                    handMode={handMode}
                  />

                  {/* Interactive Keyboard with Recommended R.H. & L.H. Fingerings */}
                  <PianoNotionKeyboard
                    startMidi={keyboardConfig.startMidi}
                    endMidi={keyboardConfig.endMidi}
                    highlights={keyboardConfig.highlights}
                    liveNotes={liveNotes}
                    onKeyClick={(midi) => onAuditionChord([midi], 450)}
                  />

                  {/* Recommended Fingering Breakdown + Book p. 1 Pedagogical Note */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="gallery-card rounded-2xl p-5">
                      <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#161614]">
                        <Hand size={16} weight="duotone" className="text-[#9A5B13]" />
                        <span>Recommended fingering — {activeVoicing.label}</span>
                      </div>
                      <div className="mt-3 space-y-2 font-mono text-[13.5px]">
                        {(handMode === 'both' || handMode === 'rh') && (
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-[#9A5B13]">R.H. fingers</span>
                            <span className="font-bold text-[#161614]">
                              {activeVoicing.rhFingers.join(' – ')}
                            </span>
                          </div>
                        )}
                        {(handMode === 'both' || handMode === 'lh') && (
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-[#1D4ED8]">L.H. fingers</span>
                            <span className="font-bold text-[#161614]">
                              {activeVoicing.lhFingers.join(' – ')}
                            </span>
                          </div>
                        )}
                      </div>
                      <p className="mt-3 border-t border-black/[0.06] pt-2.5 text-[12.5px] leading-relaxed text-[#787670]">
                        Piano Notion p. 1: Chord fingerings are flexible and adapt to the surrounding voice leading.
                      </p>
                    </div>

                    <div className="gallery-card rounded-2xl p-5">
                      <div className="text-[13.5px] font-semibold text-[#161614]">
                        {resolvedChord.quality.id === 'm9' || resolvedChord.quality.id === '7b9'
                          ? 'Pop & Jazz vs Classical 9th notation (Book p. 1)'
                          : resolvedChord.quality.isExtendedTwoHand
                            ? 'Practical two-hand voicing guide'
                            : 'Keyboard practice tip'}
                      </div>
                      <p className="mt-2.5 text-[13.5px] leading-[1.68] text-[#52514C]">
                        {resolvedChord.quality.id === 'm9' || resolvedChord.quality.id === '7b9'
                          ? 'In Pop & Jazz (used throughout Piano Notion), min9 is 1–♭3–5–♭7–9 while 7♭9 is 1–3–5–♭7–♭9 (which Classical harmony labels a minor 9th dominant).'
                          : resolvedChord.quality.isExtendedTwoHand
                            ? 'Extended 9th, 11th, and 13th chords are shown first as a full theoretical stack, then as two ergonomic 2-hand split voicings ready for real songs.'
                            : 'Play Root → 1st → 2nd inversion smoothly up and down the keyboard while keeping your wrist relaxed and listening for balanced tone across all voices.'}
                      </p>
                    </div>
                  </div>
                </div>
              </main>
            </>
          )}

          {/* ============================================================
              CHAPTER 3: 15 FINGER INDEPENDENCE EXERCISES (pp. 96–110)
          ============================================================ */}
          {chapter === 'exercises' && (
            <>
              <aside className="flex w-[268px] shrink-0 flex-col border-r border-black/[0.07] bg-[#F3F2EE]">
                <div className="border-b border-black/[0.07] px-4 py-3">
                  <div className="text-[13px] font-semibold text-[#161614]">
                    15 Finger Drills
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[#787670]">
                    Ascend G4→G5 · Descend C5→C4
                  </div>
                </div>
                <div className="gallery-scroll flex-1 overflow-y-auto p-2.5">
                  <div className="space-y-0.5">
                    {PIANO_NOTION_EXERCISES_15.map((ex) => {
                      const active = ex.id === currentExercise.id;
                      return (
                        <button
                          key={ex.id}
                          type="button"
                          onClick={() => setSelectedExerciseId(ex.id)}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left transition ${
                            active
                              ? 'bg-white text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_1px_2px_rgba(22,22,20,0.06),0_0_0_1px_rgba(22,22,20,0.07)]'
                              : 'text-[#4A4945] hover:bg-black/[0.04] hover:text-[#161614]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={`text-[13.5px] ${active ? 'font-semibold' : 'font-medium'}`}>
                                {ex.title}
                              </span>
                              <span className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-[#6B6963]">
                                {ex.timeSignature[0]}/{ex.timeSignature[1]}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11.5px] text-[#85837C]">
                              {ex.rhFormulaAsc}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-[#85837C]">
                            p.{ex.page}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </aside>

              <main className="gallery-scroll min-w-0 flex-1 space-y-5 overflow-y-auto px-8 py-7">
                <div className="mx-auto w-full max-w-[1040px] space-y-5 pb-8">
                  {/* Exercise Hero Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-baseline gap-3">
                        <h2 className="font-editorial text-[36px] font-normal leading-none text-[#161614]">
                          {currentExercise.title}
                        </h2>
                        <span className="font-mono text-[13px] font-semibold text-[#9A5B13]">
                          {currentExercise.timeSignature[0]}/{currentExercise.timeSignature[1]} ·{' '}
                          {currentExercise.tempoBeatLabel} = {currentExercise.tempoMin}–
                          {currentExercise.tempoMax}
                        </span>
                        <span className="rounded bg-black/[0.05] px-2 py-0.5 font-mono text-[11.5px] text-[#6B6963]">
                          Book p.{currentExercise.page}
                        </span>
                      </div>
                      <p className="mt-2 text-[14px] text-[#5A5853]">{currentExercise.focus}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleDemo}
                        className={`flex h-9.5 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition active:scale-[0.98] ${
                          isPlayingDemo
                            ? 'bg-[#9A5B13] text-white'
                            : 'bg-[#161614] text-white hover:bg-[#2C2C29]'
                        }`}
                      >
                        {isPlayingDemo ? (
                          <Stop size={14} weight="fill" />
                        ) : (
                          <Play size={14} weight="fill" />
                        )}
                        <span>{isPlayingDemo ? 'Stop' : 'Play drill'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSendToPianoRoll}
                        className="gallery-card flex h-9.5 items-center gap-2 rounded-full px-4 text-[13px] font-medium text-[#161614] transition hover:bg-[#FAF9F6] active:scale-[0.98]"
                      >
                        <PianoKeys size={15} weight="duotone" className="text-[#9A5B13]" />
                        <span>Practice on Piano Roll</span>
                      </button>
                    </div>
                  </div>

                  {/* Direction + Transpose Key + Hands + Tempo */}
                  <div className="gallery-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { id: 'ascending', label: 'Ascending (G→G)', icon: ArrowUpRight },
                          { id: 'descending', label: 'Descending (C→C)', icon: ArrowDownRight },
                          { id: 'full', label: 'Full 16 bars', icon: ListNumbers },
                        ] as const
                      ).map(({ id, label, icon: Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setExerciseDirection(id)}
                          className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition ${
                            exerciseDirection === id
                              ? 'bg-[#161614] text-white'
                              : 'text-[#5A5853] hover:bg-black/[0.05] hover:text-[#161614]'
                          }`}
                        >
                          <Icon size={14} weight="regular" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#6B6963]">
                        <span>Key</span>
                        <GallerySelect
                          variant="pill"
                          value={exerciseKeyId}
                          onChange={setExerciseKeyId}
                          ariaLabel="Exercise Key"
                          className="min-w-[84px]"
                          options={MAJOR_KEYS_12.map((k) => ({ value: k.id, label: k.title }))}
                        />
                      </div>

                      <div className="flex items-center rounded-full bg-[#ECEAE4] p-0.5">
                        {(
                          [
                            { id: 'both', label: 'Both' },
                            { id: 'rh', label: 'R.H.' },
                            { id: 'lh', label: 'L.H.' },
                          ] as const
                        ).map((h) => (
                          <button
                            key={h.id}
                            type="button"
                            onClick={() => setHandMode(h.id)}
                            className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                              handMode === h.id
                                ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                                : 'text-[#6B6963] hover:text-[#161614]'
                            }`}
                          >
                            {h.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2.5 text-[12px]">
                        <span className="w-[54px] text-right font-mono font-semibold text-[#161614]">
                          {clampedBpm} BPM
                        </span>
                        <div className="w-24">
                          <GallerySlider
                            min={currentExercise.tempoMin}
                            max={currentExercise.tempoMax}
                            step={2}
                            value={clampedBpm}
                            onValueChange={setBpm}
                            ariaLabel="Exercise tempo in BPM"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bar 1 Finger Formula Table */}
                  <div className="gallery-card rounded-2xl px-6 py-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[14.5px]">
                      <span className="font-semibold text-[#3F3E3A]">
                        Bar 1 finger pattern ({exerciseDirection === 'descending' ? 'Descending mirror' : 'Ascending'})
                      </span>
                      <span className="font-mono text-[13px] text-[#787670]">
                        R.H. {currentExercise.rhFormulaAsc} · L.H. {currentExercise.lhFormulaAsc}
                      </span>
                    </div>
                    <table className="w-full border-collapse font-mono">
                      <tbody>
                        <tr className="border-b border-black/[0.08]">
                          <td className="w-20 py-2.5 font-sans text-[14px] font-semibold text-[#787670]">
                            Bar 1
                          </td>
                          {exerciseBar1Notes.map((st, idx) => (
                            <td key={idx} className="py-2.5 text-center text-[18px] font-bold text-[#161614]">
                              {st.noteName}
                            </td>
                          ))}
                        </tr>
                        {(handMode === 'both' || handMode === 'rh') && (
                          <tr className="border-b border-black/[0.05]">
                            <td className="py-2.5 font-sans text-[14px] font-semibold text-[#9A5B13]">
                              R.H.
                            </td>
                            {exerciseBar1Notes.map((st, idx) => (
                              <td key={idx} className="py-2.5 text-center text-[19px] font-bold text-[#9A5B13]">
                                {st.rhFinger}
                              </td>
                            ))}
                          </tr>
                        )}
                        {(handMode === 'both' || handMode === 'lh') && (
                          <tr>
                            <td className="py-2.5 font-sans text-[14px] font-semibold text-[#1D4ED8]">
                              L.H.
                            </td>
                            {exerciseBar1Notes.map((st, idx) => (
                              <td key={idx} className="py-2.5 text-center text-[19px] font-bold text-[#1D4ED8]">
                                {st.lhFinger}
                              </td>
                            ))}
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Engraved Bar 1–2 Grand Staff with Every Finger Number */}
                  <ExerciseGrandStaff
                    exercise={currentExercise}
                    vexKeySpec={exerciseKeyEntry.vexKeySpec}
                    steps={activeExerciseSteps}
                    handMode={handMode}
                    activeStepIndex={activeStepIndex}
                  />

                  {/* Live Animated Keyboard */}
                  <PianoNotionKeyboard
                    startMidi={keyboardConfig.startMidi}
                    endMidi={keyboardConfig.endMidi}
                    highlights={keyboardConfig.highlights}
                    liveNotes={liveNotes}
                    onKeyClick={(midi) => onAuditionChord([midi], 420)}
                  />
                </div>
              </main>
            </>
          )}

          {/* ============================================================
              CHAPTER 4: KEY SIGNATURES & SCALES REFERENCE (Book p. 3)
          ============================================================ */}
          {chapter === 'keysigs' && (
            <main className="gallery-scroll flex-1 overflow-y-auto px-8 py-7">
              <div className="mx-auto w-full max-w-[1040px] space-y-5 pb-8">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-black/[0.08] pb-5">
                  <div>
                    <h2 className="font-editorial text-[36px] font-normal leading-none text-[#161614]">
                      Key Signatures &amp; Scales
                    </h2>
                    <p className="mt-2 text-[14.5px] text-[#5A5853]">
                      Click any Major or Minor key to jump straight to its full Scale &amp; Arpeggio fingerings.
                    </p>
                  </div>
                  <span className="rounded bg-black/[0.05] px-2.5 py-1 font-mono text-[12px] text-[#6B6963]">
                    Book p. 3
                  </span>
                </div>

                {(
                  [
                    { title: 'Natural key (0 accidentals)', type: 'none' },
                    { title: 'Sharp keys — Order of ♯: F, C, G, D, A, E, B', type: 'sharp' },
                    { title: 'Flat keys — Order of ♭: B, E, A, D, G, C, F', type: 'flat' },
                  ] as const
                ).map((section) => {
                  const rows = KEY_SIGNATURES_TABLE.filter((r) => r.accidentalType === section.type);
                  return (
                    <div
                      key={section.type}
                      className="gallery-card overflow-hidden rounded-2xl"
                    >
                      <div className="border-b border-black/[0.07] bg-[#F7F6F2] px-5 py-3 text-[13px] font-semibold text-[#161614]">
                        {section.title}
                      </div>
                      <div className="divide-y divide-black/[0.05]">
                        {rows.map((row) => (
                          <div
                            key={`${row.accidentalType}-${row.count}`}
                            className="grid grid-cols-[148px_52px_1fr_1fr_1.4fr] items-center gap-3 px-5 py-2.5 text-[14px]"
                          >
                            <KeySignatureBadgeSvg vexKeySpec={row.vexKeyMajor} />
                            <span className="font-mono text-[13px] font-semibold text-[#6B6963]">
                              {row.count}
                              {row.accidentalType === 'sharp'
                                ? '♯'
                                : row.accidentalType === 'flat'
                                  ? '♭'
                                  : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                if (row.majorScaleId) {
                                  setSelectedScaleId(row.majorScaleId);
                                  setScaleView('scale');
                                  setChapter('scales');
                                }
                              }}
                              className="w-fit rounded-lg px-2.5 py-1 text-left font-medium text-[#161614] transition hover:bg-[#9A5B13]/[0.09] hover:text-[#854D0E]"
                            >
                              {row.majorName}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (row.minorScaleId) {
                                  setSelectedScaleId(row.minorScaleId);
                                  setScaleView('scale');
                                  setChapter('scales');
                                }
                              }}
                              className="w-fit rounded-lg px-2.5 py-1 text-left font-medium text-[#4A4945] transition hover:bg-[#9A5B13]/[0.09] hover:text-[#854D0E]"
                            >
                              {row.minorName}
                            </button>
                            <span className="font-mono text-[12.5px] text-[#787670]">
                              {row.accidentalsOrder.length > 0 ? row.accidentalsOrder.join(', ') : '—'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

                <div className="rounded-xl border border-black/[0.07] bg-[#F3F2EE] px-5 py-3.5 text-[13px] text-[#5A5853]">
                  <span className="font-semibold text-[#161614]">Scales without key signatures: </span>
                  <span className="font-mono">{THEORETICAL_SCALES_NOTE}</span>
                </div>
              </div>
            </main>
          )}
        </div>
      </div>
    );
  }
);
PracticePage.displayName = 'PracticePage';
