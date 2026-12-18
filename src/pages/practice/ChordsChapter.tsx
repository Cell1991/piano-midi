import React from 'react';
import { Hand, PianoKeys, Play, SpeakerHigh, Stop } from '@phosphor-icons/react';
import {
  CHORD_QUALITIES_20,
  CHORD_ROOTS_17,
  ChordPageGroup,
  HandMode,
  ResolvedBookChord,
  ResolvedChordVoicing,
} from '../../engine/PianoNotionEngine';
import { KeyHighlight, PianoNotionKeyboard } from '../../components/PianoNotionKeyboard';
import { ChordVoicingsStaff } from '../../components/PianoNotionNotation';
import { ResponsiveSidebarDrawer } from '../../components/ui/ResponsiveSidebarDrawer';

const CHORD_GROUPS: { id: ChordPageGroup; label: string }[] = [
  { id: 'triads', label: 'Triads & dim7' },
  { id: 'sus_sixth', label: 'Sus, ♭5 & 6th' },
  { id: 'sevenths', label: '7th & 7♭9' },
  { id: 'extended', label: '9th · 11th · 13th' },
];

export interface ChordsChapterProps {
  selectedChordRootId: string;
  onSelectChordRootId: (id: string) => void;
  selectedChordQualityId: string;
  onSelectChordQualityId: (id: string) => void;
  resolvedChord: ResolvedBookChord;
  activeVoicing: ResolvedChordVoicing;
  selectedVoicingIdx: number;
  onSelectVoicingIdx: (idx: number) => void;
  handMode: HandMode;
  onHandModeChange: (mode: HandMode) => void;
  isPlayingDemo: boolean;
  onToggleDemo: () => void;
  onSendToPianoRoll: () => void;
  keyboardConfig: {
    startMidi: number;
    endMidi: number;
    highlights: KeyHighlight[];
  };
  liveNotes: number[];
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
}

export const ChordsChapter: React.FC<ChordsChapterProps> = React.memo(
  ({
    selectedChordRootId,
    onSelectChordRootId,
    selectedChordQualityId,
    onSelectChordQualityId,
    resolvedChord,
    activeVoicing,
    selectedVoicingIdx,
    onSelectVoicingIdx,
    handMode,
    onHandModeChange,
    isPlayingDemo,
    onToggleDemo,
    onSendToPianoRoll,
    keyboardConfig,
    liveNotes,
    onAuditionChord,
  }) => (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <ResponsiveSidebarDrawer
        title="Chords (340)"
        triggerLabel="Browse Chords"
        activeSummary={resolvedChord.displayName}
        desktopWidthClass="w-[268px]"
      >
        {(close) => (
          <>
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
                      onClick={() => onSelectChordRootId(r.id)}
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
                              onClick={() => {
                                onSelectChordQualityId(q.id);
                                close();
                              }}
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
          </>
        )}
      </ResponsiveSidebarDrawer>

      <main className="gallery-scroll min-w-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        <div className="mx-auto w-full max-w-[1040px] space-y-5 pb-8">
          {/* Chord Hero Header */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-baseline gap-3">
                <h2 className="font-editorial text-[38px] font-normal leading-none text-[#161614]">
                  {resolvedChord.displayName}
                </h2>
                {resolvedChord.altName && (
                  <span className="text-[16px] text-[#787670]">| {resolvedChord.altName}</span>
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
                onClick={onToggleDemo}
                className={`flex h-9.5 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition active:scale-[0.98] ${
                  isPlayingDemo
                    ? 'bg-[#9A5B13] text-white'
                    : 'gallery-card text-[#161614] hover:bg-[#FAF9F6]'
                }`}
              >
                {isPlayingDemo ? <Stop size={14} weight="fill" /> : <Play size={14} weight="fill" />}
                <span>{isPlayingDemo ? 'Stop' : 'Cycle inversions'}</span>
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

          {/* Inversion / 2-Hand Voicing Selector + Hands Toggle */}
          <div className="gallery-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {resolvedChord.voicings.map((v, idx) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    onSelectVoicingIdx(idx);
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
    </div>
  )
);
ChordsChapter.displayName = 'ChordsChapter';
