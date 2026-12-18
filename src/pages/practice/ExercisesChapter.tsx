import React from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ListNumbers,
  PianoKeys,
  Play,
  Stop,
} from '@phosphor-icons/react';
import {
  BookExerciseDef,
  BookScaleKeyEntry,
  HandMode,
  PIANO_NOTION_EXERCISES_15,
  PracticeStep,
} from '../../engine/PianoNotionEngine';
import { KeyHighlight, PianoNotionKeyboard } from '../../components/PianoNotionKeyboard';
import { ExerciseGrandStaff } from '../../components/PianoNotionNotation';
import { GallerySlider } from '../../components/ui/StudioControls';
import { GallerySelect } from '../../components/GallerySelect';
import { ResponsiveSidebarDrawer } from '../../components/ui/ResponsiveSidebarDrawer';

export type ExerciseDirection = 'ascending' | 'descending' | 'full';

export interface ExercisesChapterProps {
  currentExercise: BookExerciseDef;
  onSelectExerciseId: (id: number) => void;
  exerciseDirection: ExerciseDirection;
  onExerciseDirectionChange: (dir: ExerciseDirection) => void;
  exerciseKeyId: string;
  onExerciseKeyIdChange: (id: string) => void;
  majorKeys12: BookScaleKeyEntry[];
  exerciseKeyEntry: BookScaleKeyEntry;
  handMode: HandMode;
  onHandModeChange: (mode: HandMode) => void;
  clampedBpm: number;
  onBpmChange: (bpm: number) => void;
  isPlayingDemo: boolean;
  onToggleDemo: () => void;
  onSendToPianoRoll: () => void;
  exerciseBar1Notes: PracticeStep[];
  activeExerciseSteps: PracticeStep[];
  activeStepIndex: number;
  keyboardConfig: {
    startMidi: number;
    endMidi: number;
    highlights: KeyHighlight[];
  };
  liveNotes: number[];
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
}

export const ExercisesChapter: React.FC<ExercisesChapterProps> = React.memo(
  ({
    currentExercise,
    onSelectExerciseId,
    exerciseDirection,
    onExerciseDirectionChange,
    exerciseKeyId,
    onExerciseKeyIdChange,
    majorKeys12,
    exerciseKeyEntry,
    handMode,
    onHandModeChange,
    clampedBpm,
    onBpmChange,
    isPlayingDemo,
    onToggleDemo,
    onSendToPianoRoll,
    exerciseBar1Notes,
    activeExerciseSteps,
    activeStepIndex,
    keyboardConfig,
    liveNotes,
    onAuditionChord,
  }) => (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <ResponsiveSidebarDrawer
        title="15 Finger Drills"
        triggerLabel="Browse Drills"
        activeSummary={currentExercise.title}
        desktopWidthClass="w-[268px]"
      >
        {(close) => (
          <>
            <div className="border-b border-black/[0.07] px-4 py-3">
              <div className="text-[13px] font-semibold text-[#161614]">15 Finger Drills</div>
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
                      onClick={() => {
                        onSelectExerciseId(ex.id);
                        close();
                      }}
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
          </>
        )}
      </ResponsiveSidebarDrawer>

      <main className="gallery-scroll min-w-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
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
                onClick={onToggleDemo}
                className={`flex h-9.5 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition active:scale-[0.98] ${
                  isPlayingDemo
                    ? 'bg-[#9A5B13] text-white'
                    : 'bg-[#161614] text-white hover:bg-[#2C2C29]'
                }`}
              >
                {isPlayingDemo ? <Stop size={14} weight="fill" /> : <Play size={14} weight="fill" />}
                <span>{isPlayingDemo ? 'Stop' : 'Play drill'}</span>
              </button>

              <button
                type="button"
                onClick={onSendToPianoRoll}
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
                  onClick={() => onExerciseDirectionChange(id)}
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
                  onChange={onExerciseKeyIdChange}
                  ariaLabel="Exercise Key"
                  className="min-w-[84px]"
                  options={majorKeys12.map((k) => ({ value: k.id, label: k.title }))}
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
                    onClick={() => onHandModeChange(h.id)}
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
                    onValueChange={onBpmChange}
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
            <div className="overflow-x-auto">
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
    </div>
  )
);
ExercisesChapter.displayName = 'ExercisesChapter';
