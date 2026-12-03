import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  Lock,
  Play,
  RotateCcw,
  Unlock,
  X,
} from 'lucide-react';
import { ChordResult } from '../types/midi';
import { midiNoteToName, pitchClassNameToIndex } from '../engine/ChordDetector';
import {
  ChordGuidance,
  HarmonyChord,
  HarmonyMove,
  exportChordsToMidiBytes,
} from '../engine/HarmonyEngine';

interface FullscreenHarmonyMapProps {
  open: boolean;
  onClose: () => void;
  guidance: ChordGuidance;
  liveChord: ChordResult | null;
  selectedRootPc: number;
  lockRoot: boolean;
  onToggleLock: () => void;
  onSelectRootPc: (pc: number) => void;
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
  onLoadProgression: (title: string, chords: HarmonyChord[]) => void;
}

interface RadialItem {
  id: string;
  chord: HarmonyChord;
  kind: 'approach' | 'upgrade' | 'destination';
  move: HarmonyMove;
  angleDeg: number;
  ringR: number;
  radius: number;
}

const ROOT_KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export const FullscreenHarmonyMap: React.FC<FullscreenHarmonyMapProps> = ({
  open,
  onClose,
  guidance,
  liveChord,
  selectedRootPc,
  lockRoot,
  onToggleLock,
  onSelectRootPc,
  onAuditionChord,
  onLoadProgression,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [journey, setJourney] = useState<HarmonyChord[]>([]);
  const [previewNotes, setPreviewNotes] = useState<number[]>([]);

  if (!open) return null;

  const centerChord: HarmonyChord =
    guidance.upgrades[0]?.chords[0] ?? {
      symbol: guidance.rootName,
      roman: 'I',
      role: 'Center',
      midiNotes: [60, 64, 67],
      durationBeats: 4,
    };

  const approaches = guidance.approaches.slice(0, 4);
  const upgrades = guidance.upgrades.slice(0, 3);
  const destinations = guidance.destinations.slice(0, 3);

  const cx = 600;
  const cy = 310;

  const radialItems: RadialItem[] = [];

  // Approaches on the left arc (non-overlapping angles)
  const approachAngles = [135, 162, 189, 216];
  approaches.forEach((move, i) => {
    const ch = move.chords.length > 2 ? move.chords[1] : move.chords[0];
    radialItems.push({
      id: `app-${i}`,
      chord: ch,
      kind: 'approach',
      move,
      angleDeg: approachAngles[i],
      ringR: 245,
      radius: 46,
    });
  });

  // Upgrades on the top arc
  const upgradeAngles = [-118, -90, -62];
  upgrades.forEach((move, i) => {
    radialItems.push({
      id: `upg-${i}`,
      chord: move.chords[0],
      kind: 'upgrade',
      move,
      angleDeg: upgradeAngles[i],
      ringR: 205,
      radius: 42,
    });
  });

  // Destinations on the right arc
  const destAngles = [-32, 0, 32];
  destinations.forEach((move, i) => {
    const ch = move.chords[move.chords.length - 1];
    radialItems.push({
      id: `dst-${i}`,
      chord: ch,
      kind: 'destination',
      move,
      angleDeg: destAngles[i],
      ringR: 245,
      radius: 46,
    });
  });

  const extractRootFromSymbol = (sym: string): string => {
    const m = sym.match(/^([A-G][#b]?)/);
    return m ? m[1] : guidance.rootName;
  };

  const handleAuditionAndShow = (ch: HarmonyChord) => {
    setPreviewNotes(ch.midiNotes);
    onAuditionChord(ch.midiNotes, 1000);
  };

  const handleExpandToChord = (ch: HarmonyChord) => {
    setJourney((prev) => [...prev, ch]);
    setPreviewNotes(ch.midiNotes);
    onAuditionChord(ch.midiNotes, 800);
    onSelectRootPc(pitchClassNameToIndex(extractRootFromSymbol(ch.symbol)));
  };

  const handleDownloadJourney = () => {
    if (journey.length === 0) return;
    const bytes = exportChordsToMidiBytes(journey, 100);
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy.buffer], { type: 'audio/midi' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Harmonic_Journey_${guidance.rootName}.mid`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hoveredItem = radialItems.find((item) => item.id === hoveredId) ?? null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#09090b] text-zinc-100"
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(250,250,250,0.025) 1px, transparent 1px), linear-gradient(to bottom, rgba(250,250,250,0.025) 1px, transparent 1px)',
        backgroundSize: '32px 32px',
      }}
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] bg-[#09090b]/95 px-6 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <span className="text-base font-semibold tracking-tight text-zinc-50">
            Harmonic Constellation
          </span>
          <span className="text-xs text-zinc-500">·</span>
          <span className="text-[13px] text-zinc-400">
            Click node to audition · Click path to play · Click ↗ to switch root
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-full border border-white/[0.08] bg-white/[0.03] p-1">
            {ROOT_KEYS.map((k, idx) => (
              <button
                key={k}
                onClick={() => onSelectRootPc(idx)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  selectedRootPc === idx
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <button
            onClick={onToggleLock}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              lockRoot
                ? 'border-white/25 bg-white/10 text-white'
                : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {lockRoot ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            <span>{lockRoot ? 'Locked' : 'Follow MIDI'}</span>
          </button>

          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.03] text-zinc-400 transition hover:bg-white/10 hover:text-white"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Circular Radial Constellation */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
        <svg viewBox="0 0 1200 620" className="h-full max-h-[660px] w-full max-w-[1260px] select-none">
          {/* Subtle section labels in outer corners */}
          <text x={150} y={48} textAnchor="middle" fontSize="11" fontWeight={600} letterSpacing="0.1em" fill="#71717a">
            APPROACHES
          </text>
          <text x={cx} y={34} textAnchor="middle" fontSize="11" fontWeight={600} letterSpacing="0.1em" fill="#a1a1aa">
            VOICINGS
          </text>
          <text x={1050} y={48} textAnchor="middle" fontSize="11" fontWeight={600} letterSpacing="0.1em" fill="#e4e4e7">
            DESTINATIONS
          </text>

          {/* Concentric dashed orbit rings */}
          <circle
            cx={cx}
            cy={cy}
            r={205}
            fill="none"
            stroke="rgba(250,250,250,0.05)"
            strokeDasharray="4 5"
          />
          <circle
            cx={cx}
            cy={cy}
            r={245}
            fill="none"
            stroke="rgba(250,250,250,0.08)"
            strokeDasharray="4 5"
          />

          {/* Radial spokes (drawn behind nodes) */}
          {radialItems.map((item) => {
            const rad = (item.angleDeg * Math.PI) / 180;
            const nx = cx + Math.cos(rad) * item.ringR;
            const ny = cy + Math.sin(rad) * item.ringR;
            const active = hoveredId === item.id;

            return (
              <g
                key={`spoke-${item.id}`}
                onMouseEnter={() => setHoveredId(item.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onLoadProgression(item.move.title, item.move.chords)}
                className="cursor-pointer"
              >
                {/* Invisible wider hit-target for easy clicking */}
                <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="transparent" strokeWidth={18} />
                <line
                  x1={cx}
                  y1={cy}
                  x2={nx}
                  y2={ny}
                  stroke={active ? '#fafafa' : 'rgba(250,250,250,0.16)'}
                  strokeWidth={active ? 2.5 : 1.4}
                />
              </g>
            );
          })}

          {/* Center Circle */}
          <g onClick={() => handleAuditionAndShow(centerChord)} className="cursor-pointer">
            <circle cx={cx} cy={cy} r={66} fill="#fafafa" />
            <text x={cx} y={cy - 2} textAnchor="middle" fontSize="22" fontWeight={800} fill="#09090b">
              {centerChord.symbol}
            </text>
            <text x={cx} y={cy + 20} textAnchor="middle" fontSize="11.5" fontWeight={600} fill="#52525b">
              Click to audition
            </text>
          </g>

          {/* Outer Radial Circles */}
          {radialItems.map((item) => {
            const rad = (item.angleDeg * Math.PI) / 180;
            const nx = cx + Math.cos(rad) * item.ringR;
            const ny = cy + Math.sin(rad) * item.ringR;
            const active = hoveredId === item.id;

            const strokeColor = active
              ? '#fafafa'
              : item.kind === 'destination'
                ? 'rgba(250,250,250,0.34)'
                : 'rgba(250,250,250,0.18)';

            return (
              <g
                key={item.id}
                transform={`translate(${nx}, ${ny})`}
                onMouseEnter={() => setHoveredId(item.id)}
                onMouseLeave={() => setHoveredId(null)}
                className="cursor-pointer"
              >
                <circle
                  r={item.radius}
                  fill={active ? '#27272a' : '#121216'}
                  stroke={strokeColor}
                  strokeWidth={active ? 2.2 : 1.5}
                  onClick={() => handleAuditionAndShow(item.chord)}
                />
                <text
                  y={-2}
                  textAnchor="middle"
                  fontSize="16"
                  fontWeight={700}
                  fill="#fafafa"
                  onClick={() => handleAuditionAndShow(item.chord)}
                >
                  {item.chord.symbol}
                </text>
                <text
                  y={16}
                  textAnchor="middle"
                  fontSize="11"
                  fill="#a1a1aa"
                  onClick={() => handleAuditionAndShow(item.chord)}
                >
                  {item.chord.roman}
                </text>

                {/* Expand & add to journey button */}
                <g
                  transform={`translate(${item.radius * 0.68}, ${-item.radius * 0.68})`}
                  onClick={() => handleExpandToChord(item.chord)}
                >
                  <circle r={12} fill="#18181b" stroke="rgba(255,255,255,0.28)" />
                  <text y={4} textAnchor="middle" fontSize="12" fill="#fafafa">
                    ↗
                  </text>
                </g>
              </g>
            );
          })}
        </svg>

        {/* Subtle hovered progression caption */}
        {hoveredItem && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-[#121216]/95 px-4 py-1.5 text-xs text-zinc-200">
            <span className="font-semibold text-white">{hoveredItem.move.technique}</span>
            <span className="mx-2 text-zinc-500">·</span>
            <span className="text-zinc-300">
              {hoveredItem.move.chords.map((c) => c.symbol).join(' → ')}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Minimalist Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.08] bg-[#09090b]/95 px-6 py-3">
        <div className="flex items-center gap-3 text-[13px]">
          <span className="text-zinc-500">Chord Notes</span>
          {previewNotes.length > 0 ? (
            <span className="font-mono text-zinc-100">
              {previewNotes.map(midiNoteToName).join(' · ')}
            </span>
          ) : liveChord ? (
            <span className="font-mono text-zinc-200">{liveChord.notes.join(' · ')}</span>
          ) : (
            <span className="text-zinc-500">Click a chord on the map or play MIDI</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-zinc-500">Path ({journey.length})</span>
          {journey.length > 0 ? (
            <>
              <div className="flex max-w-md items-center gap-1 overflow-x-auto minimal-scroll">
                {journey.map((j, i) => (
                  <span
                    key={i}
                    className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-xs text-zinc-200"
                  >
                    {j.symbol}
                  </span>
                ))}
              </div>
              <button
                onClick={() => onLoadProgression(`Journey (${guidance.rootName})`, journey)}
                className="flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-white"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>Play</span>
              </button>
              <button
                onClick={handleDownloadJourney}
                className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-zinc-200 hover:bg-white/10"
              >
                <Download className="h-3 w-3" />
                <span>.mid</span>
              </button>
              <button
                onClick={() => setJourney([])}
                className="rounded-full p-1.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                title="Clear"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <span className="text-[13px] text-zinc-500">Click ↗ on a chord to build a progression</span>
          )}
        </div>
      </footer>
    </div>,
    document.body
  );
};
