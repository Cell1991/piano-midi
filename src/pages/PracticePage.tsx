import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Key,
  ListNumbers,
  MusicNotes,
  PianoKeys,
  Stack,
} from '@phosphor-icons/react';
import { MidiEngine } from '../engine/MidiEngine';
import { ParsedMidiFile } from '../types/midi';
import {
  HandMode,
  PIANO_NOTION_EXERCISES_15,
  SCALES_AND_ARPEGGIOS_24,
  buildBookArpeggioSequence,
  buildBookExerciseSequence,
  buildBookScaleSequence,
  chordVoicingsToParsedMidi,
  practiceStepsToParsedMidi,
  resolveBookChord,
} from '../engine/PianoNotionEngine';
import { KeyHighlight } from '../components/PianoNotionKeyboard';
import { ScalePracticeView, ScalesChapter } from './practice/ScalesChapter';
import { ChordsChapter } from './practice/ChordsChapter';
import { ExerciseDirection, ExercisesChapter } from './practice/ExercisesChapter';
import { KeySigsChapter } from './practice/KeySigsChapter';

interface PracticePageProps {
  midiEngine: MidiEngine;
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
  onLoadParsedMidi: (parsed: ParsedMidiFile) => void;
}

type ChapterId = 'scales' | 'chords' | 'exercises' | 'keysigs';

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

    const handleJumpToScale = useCallback((scaleId: string) => {
      setSelectedScaleId(scaleId);
      setScaleView('scale');
      setChapter('scales');
    }, []);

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
            className="relative flex flex-wrap items-center gap-0.5 rounded-full bg-[#ECEAE4] p-1 ring-1 ring-inset ring-black/[0.05]"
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
          {chapter === 'scales' && (
            <ScalesChapter
              scaleFilter={scaleFilter}
              onScaleFilterChange={setScaleFilter}
              filteredScales={filteredScales}
              currentScale={currentScale}
              onSelectScaleId={setSelectedScaleId}
              scaleView={scaleView}
              onScaleViewChange={setScaleView}
              octaves={octaves}
              onOctavesChange={setOctaves}
              handMode={handMode}
              onHandModeChange={setHandMode}
              clampedBpm={clampedBpm}
              onBpmChange={setBpm}
              isPlayingDemo={isPlayingDemo}
              onToggleDemo={handleToggleDemo}
              onSendToPianoRoll={handleSendToPianoRoll}
              activeTableData={activeTableData}
              scalePracticeSteps={scalePracticeSteps}
              activeStepIndex={activeStepIndex}
              keyboardConfig={keyboardConfig}
              liveNotes={liveNotes}
              onAuditionChord={onAuditionChord}
            />
          )}

          {chapter === 'chords' && (
            <ChordsChapter
              selectedChordRootId={selectedChordRootId}
              onSelectChordRootId={setSelectedChordRootId}
              selectedChordQualityId={selectedChordQualityId}
              onSelectChordQualityId={setSelectedChordQualityId}
              resolvedChord={resolvedChord}
              activeVoicing={activeVoicing}
              selectedVoicingIdx={selectedVoicingIdx}
              onSelectVoicingIdx={setSelectedVoicingIdx}
              handMode={handMode}
              onHandModeChange={setHandMode}
              isPlayingDemo={isPlayingDemo}
              onToggleDemo={handleToggleDemo}
              onSendToPianoRoll={handleSendToPianoRoll}
              keyboardConfig={keyboardConfig}
              liveNotes={liveNotes}
              onAuditionChord={onAuditionChord}
            />
          )}

          {chapter === 'exercises' && (
            <ExercisesChapter
              currentExercise={currentExercise}
              onSelectExerciseId={setSelectedExerciseId}
              exerciseDirection={exerciseDirection}
              onExerciseDirectionChange={setExerciseDirection}
              exerciseKeyId={exerciseKeyId}
              onExerciseKeyIdChange={setExerciseKeyId}
              majorKeys12={MAJOR_KEYS_12}
              exerciseKeyEntry={exerciseKeyEntry}
              handMode={handMode}
              onHandModeChange={setHandMode}
              clampedBpm={clampedBpm}
              onBpmChange={setBpm}
              isPlayingDemo={isPlayingDemo}
              onToggleDemo={handleToggleDemo}
              onSendToPianoRoll={handleSendToPianoRoll}
              exerciseBar1Notes={exerciseBar1Notes}
              activeExerciseSteps={activeExerciseSteps}
              activeStepIndex={activeStepIndex}
              keyboardConfig={keyboardConfig}
              liveNotes={liveNotes}
              onAuditionChord={onAuditionChord}
            />
          )}

          {chapter === 'keysigs' && <KeySigsChapter onJumpToScale={handleJumpToScale} />}
        </div>
      </div>
    );
  }
);
PracticePage.displayName = 'PracticePage';
