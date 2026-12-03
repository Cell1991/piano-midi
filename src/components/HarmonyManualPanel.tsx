import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Download,
  Lock,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { ChordResult } from '../types/midi';
import { midiNoteToName, pitchClassNameToIndex } from '../engine/ChordDetector';
import {
  HarmonyChord,
  HarmonyMove,
  exportChordsToMidiBytes,
  getAdvancedProgressions,
  getChordGuidance,
} from '../engine/HarmonyEngine';
import {
  ARPEGGIO_PATTERNS,
  PIANO_TECHNIQUES,
  SCALES_CATALOG,
  SCALE_CATEGORIES,
  ScaleCategory,
  buildScaleMidiNotes,
  getRootName,
} from '../engine/ScaleAndTechniqueEngine';
import { HarmonyMapGraph } from './HarmonyMapGraph';
import { FullscreenHarmonyMap } from './FullscreenHarmonyMap';

interface HarmonyManualPanelProps {
  open: boolean;
  onClose: () => void;
  liveChord: ChordResult | null;
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
  onLoadProgression: (title: string, chords: HarmonyChord[]) => void;
  onPlaySequence: (title: string, midiNotes: number[], stepMs?: number) => void;
}

const ROOT_KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

type TabId = 'map' | 'branching' | 'blueprints' | 'scales' | 'techniques' | 'builder';

export const HarmonyManualPanel: React.FC<HarmonyManualPanelProps> = React.memo(({
  open,
  onClose,
  liveChord,
  onAuditionChord,
  onLoadProgression,
  onPlaySequence,
}) => {
  const [tab, setTab] = useState<TabId>('map');
  const [fullscreenMap, setFullscreenMap] = useState(false);
  const [scaleCategory, setScaleCategory] = useState<ScaleCategory>('modes8');
  const [selectedRootPc, setSelectedRootPc] = useState<number>(0); // C
  const [lockRoot, setLockRoot] = useState<boolean>(false);
  const [customChain, setCustomChain] = useState<HarmonyChord[]>([]);

  // Follow live MIDI chord root unless locked
  useEffect(() => {
    if (!lockRoot && liveChord && liveChord.root) {
      setSelectedRootPc(pitchClassNameToIndex(liveChord.root));
    }
  }, [liveChord, lockRoot]);

  const guidance = useMemo(
    () => getChordGuidance(selectedRootPc, liveChord?.quality ?? 'Major'),
    [selectedRootPc, liveChord?.quality]
  );

  const blueprints = useMemo(
    () => getAdvancedProgressions(selectedRootPc),
    [selectedRootPc]
  );

  if (!open) return null;

  const handleDownloadMidi = (title: string, chords: HarmonyChord[]) => {
    if (chords.length === 0) return;
    const bytes = exportChordsToMidiBytes(chords, 100);
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy.buffer], { type: 'audio/midi' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[^a-zA-Z0-9_-]+/g, '_')}.mid`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderMoveCard = (move: HarmonyMove) => (
    <div
      key={move.title}
      className="border-b border-white/[0.07] py-3.5 last:border-b-0"
    >
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <div>
          <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            {move.technique}
          </span>
          <h4 className="mt-0.5 text-[13px] font-semibold text-zinc-100">{move.title}</h4>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={() => onLoadProgression(move.title, move.chords)}
            className="flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10 hover:text-white"
            title="Play and show sheet music"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Play</span>
          </button>
          <button
            onClick={() => handleDownloadMidi(move.title, move.chords)}
            className="rounded-md p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            title="Export as .mid file"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <p className="mb-2.5 text-xs leading-relaxed text-zinc-400">{move.description}</p>

      <div className="flex flex-wrap items-center gap-1.5">
        {move.chords.map((ch, idx) => (
          <React.Fragment key={`${ch.symbol}-${idx}`}>
            <button
              onClick={() => onAuditionChord(ch.midiNotes, 900)}
              className="group flex items-baseline gap-1.5 rounded-md bg-white/[0.04] px-2.5 py-1 text-left hover:bg-white/[0.1]"
              title="Click to audition chord and view keys"
            >
              <span className="text-xs font-semibold text-zinc-100">{ch.symbol}</span>
              <span className="text-[11px] text-zinc-500">{ch.roman}</span>
            </button>
            {idx < move.chords.length - 1 && (
              <ArrowRight className="h-3 w-3 text-zinc-600" />
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  );

  return (
    <aside className="fixed inset-x-0 top-[54px] bottom-[23vh] z-30 flex flex-col overflow-hidden border-b border-white/[0.08] bg-[#0c0c0e]/98 text-zinc-100">
      {/* Row 1: Title + Clean Segmented Tabs + Lock / Close */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-6 py-2.5">
        <div className="flex items-center gap-3">
          <BookOpen className="h-4 w-4 text-zinc-300" />
          <h2 className="text-[15px] font-semibold tracking-tight text-zinc-50">Harmony Lab</h2>
          <div className="hidden h-4 w-px bg-white/10 sm:block" />
          <div className="hidden items-center gap-2 text-[13px] sm:flex">
            <span className="text-zinc-500">Playing:</span>
            {liveChord ? (
              <span className="rounded-md bg-zinc-100 px-2.5 py-0.5 font-semibold text-zinc-950">
                {liveChord.name}
              </span>
            ) : (
              <span className="text-zinc-400">Waiting for MIDI...</span>
            )}
          </div>
        </div>

        {/* Center: Clean Pill Tabs (No underlines) */}
        <nav className="flex items-center gap-1 overflow-x-auto minimal-scroll">
          {[
            { id: 'map', label: 'Circle Map' },
            { id: 'branching', label: 'Branching' },
            { id: 'blueprints', label: 'Progressions' },
            { id: 'scales', label: 'Scales & Modes' },
            { id: 'techniques', label: 'Techniques' },
            { id: 'builder', label: `MIDI Builder (${customChain.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as TabId)}
              className={`shrink-0 rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition ${
                tab === t.id
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setLockRoot((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-medium transition ${
              lockRoot
                ? 'border-white/25 bg-white/10 text-zinc-100'
                : 'border-white/10 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
            }`}
            title="Lock root key instead of following live MIDI"
          >
            {lockRoot ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            <span>{lockRoot ? 'Locked' : 'Follow MIDI'}</span>
          </button>

          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            title="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Row 2: Dedicated Spacious Key Selector Bar */}
      <div className="flex items-center justify-center gap-3 border-b border-white/[0.06] bg-[#09090b]/60 px-6 py-2">
        <span className="shrink-0 text-xs font-medium text-zinc-400">Root Key:</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {ROOT_KEYS.map((k, idx) => {
            const isAccidental = k.includes('#') || k.includes('b');
            const active = selectedRootPc === idx;
            return (
              <button
                key={k}
                onClick={() => {
                  setSelectedRootPc(idx);
                  setLockRoot(true);
                }}
                className={`min-w-[42px] rounded-lg px-3 py-1 text-sm font-semibold transition ${
                  active
                    ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                    : isAccidental
                      ? 'bg-white/[0.03] text-zinc-400 hover:bg-white/[0.1] hover:text-white'
                      : 'bg-white/[0.07] text-zinc-200 hover:bg-white/[0.14] hover:text-white'
                }`}
              >
                {k}
              </button>
            );
          })}
        </div>
      </div>

      {/* Content */}
      <div
        className={`mx-auto w-full flex-1 px-6 ${
          tab === 'map'
            ? 'max-w-[1440px] overflow-y-auto py-3 lg:overflow-hidden minimal-scroll'
            : 'max-w-7xl space-y-5 overflow-y-auto py-4 minimal-scroll'
        }`}
      >
        {tab === 'map' && (
          <HarmonyMapGraph
            guidance={guidance}
            onAuditionChord={onAuditionChord}
            onLoadProgression={onLoadProgression}
            onSelectRootName={(rootName) => {
              setSelectedRootPc(pitchClassNameToIndex(rootName));
              setLockRoot(true);
            }}
            onOpenFullscreen={() => setFullscreenMap(true)}
          />
        )}

        {tab === 'branching' && (
          <>
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Sparkles className="h-3.5 w-3.5 text-amber-200" />
                <span>1. Upgrade {guidance.rootName} Voicings (Reharm)</span>
              </h3>
              <div className="space-y-2.5">{guidance.upgrades.map(renderMoveCard)}</div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                2. Approaches Into {guidance.rootName}
              </h3>
              <div className="space-y-2.5">{guidance.approaches.map(renderMoveCard)}</div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                3. Next Chord Destinations
              </h3>
              <div className="space-y-2.5">{guidance.destinations.map(renderMoveCard)}</div>
            </div>
          </>
        )}

        {tab === 'blueprints' && (
          <div className="divide-y divide-white/[0.07]">
            {blueprints.map((bp) => (
              <div key={bp.id} className="py-4 first:pt-0">
                <div className="mb-1 flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                      {bp.style}
                    </span>
                    <h4 className="mt-0.5 text-[13px] font-semibold text-zinc-100">{bp.name}</h4>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => onLoadProgression(bp.name, bp.chords)}
                      className="flex items-center gap-1 rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-950 hover:bg-white"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      <span>Play &amp; Score</span>
                    </button>
                    <button
                      onClick={() => handleDownloadMidi(bp.name, bp.chords)}
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                      title="Export .mid"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="mb-2.5 text-xs text-zinc-400">{bp.description}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {bp.chords.map((ch, idx) => (
                    <React.Fragment key={`${ch.symbol}-${idx}`}>
                      <button
                        onClick={() => onAuditionChord(ch.midiNotes, 900)}
                        className="flex items-baseline gap-1.5 rounded-md bg-white/[0.04] px-2.5 py-1 text-left hover:bg-white/[0.1]"
                      >
                        <span className="text-xs font-semibold text-zinc-100">{ch.symbol}</span>
                        <span className="text-[11px] text-zinc-500">{ch.roman}</span>
                      </button>
                      {idx < bp.chords.length - 1 && (
                        <ArrowRight className="h-3 w-3 text-zinc-600" />
                      )}
                    </React.Fragment>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'scales' && (
          <div className="space-y-4">
            {/* Category Filter */}
            <div className="flex flex-wrap gap-1.5">
              {SCALE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setScaleCategory(cat.id)}
                  className={`rounded-lg border px-2.5 py-1 text-[10px] font-medium transition ${
                    scaleCategory === cat.id
                      ? 'border-zinc-200/40 bg-zinc-100 text-zinc-950'
                      : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-white'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="space-y-2.5">
              {SCALES_CATALOG.filter((s) => s.category === scaleCategory).map((scale) => {
                const midiNotes = buildScaleMidiNotes(selectedRootPc, scale.intervals, 4);
                const noteNames = midiNotes.map((n) => midiNoteToName(n).replace(/\d+$/, ''));
                const rootLabel = getRootName(selectedRootPc);

                return (
                  <div
                    key={scale.id}
                    className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5"
                  >
                    <div className="mb-1 flex items-start justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-zinc-100">
                          {rootLabel} {scale.name}
                        </h4>
                        <span className="font-mono text-[10px] text-amber-200/90">
                          {scale.formula}
                        </span>
                      </div>
                      <button
                        onClick={() =>
                          onPlaySequence(`${rootLabel} ${scale.name}`, midiNotes, 240)
                        }
                        className="flex shrink-0 items-center gap-1 rounded-lg bg-zinc-100 px-2.5 py-1 text-[10px] font-semibold text-zinc-950 transition hover:bg-white"
                      >
                        <Play className="h-2.5 w-2.5 fill-current" />
                        <span>Play Scale</span>
                      </button>
                    </div>

                    <p className="mb-1.5 text-[11px] text-zinc-400">{scale.mood}</p>
                    <div className="mb-2 text-[10px] text-zinc-500">
                      Use with: <span className="text-zinc-300">{scale.useWithChords}</span>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {noteNames.map((n, i) => (
                        <button
                          key={`${scale.id}-${i}`}
                          onClick={() => onAuditionChord([midiNotes[i]], 450)}
                          className="rounded border border-white/10 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200 hover:border-amber-200/40"
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'techniques' && (
          <div className="space-y-5">
            {/* Arpeggios */}
            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Arpeggio Patterns (Key {getRootName(selectedRootPc)})
              </h3>
              <div className="space-y-2.5">
                {ARPEGGIO_PATTERNS.map((arp) => {
                  const notes = buildScaleMidiNotes(selectedRootPc, arp.intervals, 4);
                  return (
                    <div
                      key={arp.id}
                      className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5"
                    >
                      <div className="mb-1 flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-semibold text-zinc-100">{arp.name}</h4>
                          <span className="font-mono text-[10px] text-amber-200/90">
                            {arp.formula}
                          </span>
                        </div>
                        <button
                          onClick={() =>
                            onPlaySequence(
                              `${getRootName(selectedRootPc)} ${arp.name}`,
                              notes,
                              190
                            )
                          }
                          className="flex shrink-0 items-center gap-1 rounded-lg bg-zinc-100 px-2.5 py-1 text-[10px] font-semibold text-zinc-950 transition hover:bg-white"
                        >
                          <Play className="h-2.5 w-2.5 fill-current" />
                          <span>Play</span>
                        </button>
                      </div>
                      <p className="text-[11px] text-zinc-400">{arp.description}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Piano Techniques Manual */}
            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Pro Piano Techniques
              </h3>
              <div className="space-y-3">
                {PIANO_TECHNIQUES.map((tech) => {
                  const chords: HarmonyChord[] = tech.chordSequenceIntervals.map((ivs, i) => ({
                    symbol: `Step ${i + 1}`,
                    roman: tech.level,
                    role: tech.title,
                    midiNotes: buildScaleMidiNotes(selectedRootPc, ivs, 3),
                    durationBeats: 2,
                  }));

                  return (
                    <div
                      key={tech.id}
                      className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-zinc-100">{tech.title}</h4>
                        <span className="rounded bg-amber-200/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                          {tech.level}
                        </span>
                      </div>
                      <p className="mb-2 text-[11px] leading-relaxed text-zinc-300">
                        {tech.summary}
                      </p>
                      <ul className="mb-3 space-y-1 pl-3 text-[11px] text-zinc-400 list-disc">
                        {tech.steps.map((st, idx) => (
                          <li key={idx}>{st}</li>
                        ))}
                      </ul>
                      <button
                        onClick={() => onLoadProgression(tech.title, chords)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-100 hover:text-zinc-950"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        <span>{tech.exampleLabel}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {tab === 'builder' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5 text-xs">
              <p className="mb-2.5 text-zinc-400">
                Play chords on your MIDI keyboard and click below to add them to your progression, then play or export as a <code className="text-zinc-200">.mid</code> file.
              </p>
              <button
                disabled={!liveChord || liveChord.midiNotes.length === 0}
                onClick={() => {
                  if (!liveChord) return;
                  setCustomChain((prev) => [
                    ...prev,
                    {
                      symbol: liveChord.name,
                      roman: liveChord.quality,
                      role: 'Captured MIDI',
                      midiNotes: [...liveChord.midiNotes],
                      durationBeats: 2,
                    },
                  ]);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-100 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>
                  {liveChord
                    ? `Capture Chord (${liveChord.name})`
                    : 'Play a chord on keyboard first'}
                </span>
              </button>
            </div>

            {customChain.length > 0 && (
              <>
                <div className="flex flex-wrap gap-2">
                  {customChain.map((ch, idx) => (
                    <div
                      key={`${ch.symbol}-${idx}`}
                      className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-zinc-900 px-2.5 py-1.5"
                    >
                      <button
                        onClick={() => onAuditionChord(ch.midiNotes, 800)}
                        className="text-xs font-semibold text-zinc-100 hover:text-amber-200"
                      >
                        {ch.symbol}
                      </button>
                      <button
                        onClick={() =>
                          setCustomChain((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-zinc-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={() => onLoadProgression('Custom MIDI Progression', customChain)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/15"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>Play &amp; Score</span>
                  </button>
                  <button
                    onClick={() => handleDownloadMidi('Custom_Progression', customChain)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-200/90 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-200"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export .mid</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <FullscreenHarmonyMap
        open={fullscreenMap}
        onClose={() => setFullscreenMap(false)}
        guidance={guidance}
        liveChord={liveChord}
        selectedRootPc={selectedRootPc}
        lockRoot={lockRoot}
        onToggleLock={() => setLockRoot((v) => !v)}
        onSelectRootPc={(pc) => {
          setSelectedRootPc(pc);
          setLockRoot(true);
        }}
        onAuditionChord={onAuditionChord}
        onLoadProgression={(title, chords) => {
          setFullscreenMap(false);
          onLoadProgression(title, chords);
        }}
      />
    </aside>
  );
});
HarmonyManualPanel.displayName = 'HarmonyManualPanel';
