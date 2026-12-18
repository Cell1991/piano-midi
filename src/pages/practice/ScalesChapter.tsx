import React from 'react';
import { PianoKeys, Play, Stop } from '@phosphor-icons/react';
import {
  ArpeggioInversionKey,
  BookScaleKeyEntry,
  HandMode,
  PracticeStep,
} from '../../engine/PianoNotionEngine';
import { KeyHighlight, PianoNotionKeyboard } from '../../components/PianoNotionKeyboard';
import { SequenceGrandStaff } from '../../components/PianoNotionNotation';
import { GallerySlider } from '../../components/ui/StudioControls';
import { ResponsiveSidebarDrawer } from '../../components/ui/ResponsiveSidebarDrawer';

export type ScalePracticeView = 'scale' | ArpeggioInversionKey;

export interface ScalesChapterProps {
  scaleFilter: 'all' | 'major' | 'minor';
  onScaleFilterChange: (filter: 'all' | 'major' | 'minor') => void;
  filteredScales: BookScaleKeyEntry[];
  currentScale: BookScaleKeyEntry;
  onSelectScaleId: (id: string) => void;
  scaleView: ScalePracticeView;
  onScaleViewChange: (view: ScalePracticeView) => void;
  octaves: 1 | 2;
  onOctavesChange: (oct: 1 | 2) => void;
  handMode: HandMode;
  onHandModeChange: (mode: HandMode) => void;
  clampedBpm: number;
  onBpmChange: (bpm: number) => void;
  isPlayingDemo: boolean;
  onToggleDemo: () => void;
  onSendToPianoRoll: () => void;
  activeTableData: {
    notes: string[];
    rhFingers: number[];
    lhFingers: number[];
  };
  scalePracticeSteps: PracticeStep[];
  activeStepIndex: number;
  keyboardConfig: {
    startMidi: number;
    endMidi: number;
    highlights: KeyHighlight[];
  };
  liveNotes: number[];
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
}

export const ScalesChapter: React.FC<ScalesChapterProps> = React.memo(
  ({
    scaleFilter,
    onScaleFilterChange,
    filteredScales,
    currentScale,
    onSelectScaleId,
    scaleView,
    onScaleViewChange,
    octaves,
    onOctavesChange,
    handMode,
    onHandModeChange,
    clampedBpm,
    onBpmChange,
    isPlayingDemo,
    onToggleDemo,
    onSendToPianoRoll,
    activeTableData,
    scalePracticeSteps,
    activeStepIndex,
    keyboardConfig,
    liveNotes,
    onAuditionChord,
  }) => (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <ResponsiveSidebarDrawer
        title="Scales & Arpeggios"
        triggerLabel="Browse Scales"
        activeSummary={currentScale.title}
        desktopWidthClass="w-[268px]"
      >
        {(close) => (
          <>
            <div className="border-b border-black/[0.07] p-3">
              <div className="grid grid-cols-3 gap-0.5 rounded-full bg-[#E6E4DD] p-0.5">
                {(['all', 'major', 'minor'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => onScaleFilterChange(f)}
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
                      onClick={() => {
                        onSelectScaleId(item.id);
                        close();
                      }}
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
                          <div className="text-[11px] text-[#85837C]">{item.enharmonicAlias}</div>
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
          </>
        )}
      </ResponsiveSidebarDrawer>

      <main className="gallery-scroll min-w-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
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
                onClick={onToggleDemo}
                className={`flex h-9.5 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition active:scale-[0.98] ${
                  isPlayingDemo
                    ? 'bg-[#9A5B13] text-white'
                    : 'bg-[#161614] text-white hover:bg-[#2C2C29]'
                }`}
              >
                {isPlayingDemo ? <Stop size={14} weight="fill" /> : <Play size={14} weight="fill" />}
                <span>{isPlayingDemo ? 'Stop' : 'Play demo'}</span>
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
                  onClick={() => onScaleViewChange(m.id)}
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
                    onClick={() => onOctavesChange(oct)}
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
                    min={50}
                    max={140}
                    step={2}
                    value={clampedBpm}
                    onValueChange={onBpmChange}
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
                  onClick={() => onScaleViewChange(arp.inversion)}
                  className={`rounded-2xl p-4 text-left transition ${
                    isCurrent
                      ? 'bg-white shadow-[inset_3px_0_0_0_#9A5B13,0_1px_3px_rgba(22,22,20,0.08),0_0_0_1px_rgba(22,22,20,0.12)]'
                      : 'gallery-card hover:-translate-y-[1px]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#161614]">{arp.label}</span>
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
    </div>
  )
);
ScalesChapter.displayName = 'ScalesChapter';
