import React, { useState } from 'react';
import { ArrowRight, Maximize2, Play } from 'lucide-react';
import { ChordGuidance, HarmonyChord, HarmonyMove } from '../engine/HarmonyEngine';

interface HarmonyMapGraphProps {
  guidance: ChordGuidance;
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
  onLoadProgression: (title: string, chords: HarmonyChord[]) => void;
  onSelectRootName: (rootName: string) => void;
  onOpenFullscreen?: () => void;
}

interface RadialNode {
  id: string;
  chord: HarmonyChord;
  kind: 'approach' | 'upgrade' | 'destination';
  move: HarmonyMove;
  angleDeg: number;
}

export const HarmonyMapGraph: React.FC<HarmonyMapGraphProps> = ({
  guidance,
  onAuditionChord,
  onLoadProgression,
  onSelectRootName,
  onOpenFullscreen,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const centerChord: HarmonyChord =
    guidance.upgrades[0]?.chords[0] ?? {
      symbol: guidance.rootName,
      roman: 'I',
      role: 'Center',
      midiNotes: [60, 64, 67],
      durationBeats: 4,
    };

  // Evenly distribute 8 nodes at 45° intervals so they NEVER overlap
  const nodes: RadialNode[] = [];
  const approaches = guidance.approaches.slice(0, 3);
  const upgrades = guidance.upgrades.slice(0, 2);
  const destinations = guidance.destinations.slice(0, 3);

  const approachAngles = [135, 180, 225];
  approaches.forEach((m, i) => {
    const ch = m.chords.length > 2 ? m.chords[1] : m.chords[0];
    nodes.push({
      id: `app-${i}`,
      chord: ch,
      kind: 'approach',
      move: m,
      angleDeg: approachAngles[i],
    });
  });

  const upgradeAngles = [-90, 90];
  upgrades.forEach((m, i) => {
    nodes.push({
      id: `upg-${i}`,
      chord: m.chords[0],
      kind: 'upgrade',
      move: m,
      angleDeg: upgradeAngles[i],
    });
  });

  const destAngles = [-45, 0, 45];
  destinations.forEach((m, i) => {
    const ch = m.chords[m.chords.length - 1];
    nodes.push({
      id: `dst-${i}`,
      chord: ch,
      kind: 'destination',
      move: m,
      angleDeg: destAngles[i],
    });
  });

  const cx = 260;
  const cy = 200;
  const ringR = 148;

  const extractRootFromSymbol = (sym: string): string => {
    const m = sym.match(/^([A-G][#b]?)/);
    return m ? m[1] : guidance.rootName;
  };

  const allMoves = [...approaches, ...destinations];

  return (
    <div className="grid h-full grid-cols-1 items-center gap-6 lg:grid-cols-12">
      {/* Left: Spacious Circular Radial Chord Graph */}
      <div className="flex h-full flex-col justify-center lg:col-span-5 lg:border-r lg:border-white/[0.07] lg:pr-6">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[13px] text-zinc-400">
            Click node to audition · Click <strong className="text-zinc-200">↗</strong> to switch root
          </span>
          {onOpenFullscreen && (
            <button
              onClick={onOpenFullscreen}
              className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/15"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Fullscreen</span>
            </button>
          )}
        </div>

        <div className="flex flex-1 items-center justify-center">
          <svg viewBox="0 0 520 400" className="mx-auto h-full max-h-[360px] w-full select-none">
            {/* Subtle concentric orbit ring */}
            <circle
              cx={cx}
              cy={cy}
              r={ringR}
              fill="none"
              stroke="rgba(250,250,250,0.08)"
              strokeDasharray="4 5"
            />

            {/* Radial spokes */}
            {nodes.map((n) => {
              const rad = (n.angleDeg * Math.PI) / 180;
              const nx = cx + Math.cos(rad) * ringR;
              const ny = cy + Math.sin(rad) * ringR;
              const active = hoveredId === n.id;

              return (
                <line
                  key={`line-${n.id}`}
                  x1={cx}
                  y1={cy}
                  x2={nx}
                  y2={ny}
                  stroke={active ? '#fafafa' : 'rgba(250,250,250,0.16)'}
                  strokeWidth={active ? 2.4 : 1.3}
                />
              );
            })}

            {/* Center Circle Node */}
            <g
              onClick={() => onAuditionChord(centerChord.midiNotes, 1000)}
              className="cursor-pointer"
            >
              <circle cx={cx} cy={cy} r={46} fill="#fafafa" />
              <text
                x={cx}
                y={cy - 2}
                textAnchor="middle"
                fontSize="18"
                fontWeight={800}
                fill="#09090b"
              >
                {centerChord.symbol}
              </text>
              <text
                x={cx}
                y={cy + 16}
                textAnchor="middle"
                fontSize="11"
                fontWeight={600}
                fill="#52525b"
              >
                Root Chord
              </text>
            </g>

            {/* Outer Circular Nodes (41px+ clear gap between every node) */}
            {nodes.map((n) => {
              const rad = (n.angleDeg * Math.PI) / 180;
              const nx = cx + Math.cos(rad) * ringR;
              const ny = cy + Math.sin(rad) * ringR;
              const active = hoveredId === n.id;

              const strokeColor = active
                ? '#fafafa'
                : n.kind === 'destination'
                  ? 'rgba(250,250,250,0.34)'
                  : 'rgba(250,250,250,0.16)';

              return (
                <g
                  key={n.id}
                  transform={`translate(${nx}, ${ny})`}
                  onMouseEnter={() => setHoveredId(n.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className="cursor-pointer"
                >
                  <circle
                    r={36}
                    fill={active ? '#27272a' : '#121216'}
                    stroke={strokeColor}
                    strokeWidth={active ? 2 : 1.4}
                    onClick={() => onAuditionChord(n.chord.midiNotes, 950)}
                  />
                  <text
                    y={-2}
                    textAnchor="middle"
                    fontSize="14"
                    fontWeight={700}
                    fill="#fafafa"
                    onClick={() => onAuditionChord(n.chord.midiNotes, 950)}
                  >
                    {n.chord.symbol}
                  </text>
                  <text
                    y={14}
                    textAnchor="middle"
                    fontSize="10.5"
                    fill="#a1a1aa"
                    onClick={() => onAuditionChord(n.chord.midiNotes, 950)}
                  >
                    {n.chord.roman}
                  </text>
                  {/* Expand button */}
                  <g
                    transform="translate(24, -26)"
                    onClick={() =>
                      onSelectRootName(extractRootFromSymbol(n.chord.symbol))
                    }
                  >
                    <circle
                      r={10}
                      fill="#18181b"
                      stroke="rgba(255,255,255,0.24)"
                    />
                    <text y={3.5} textAnchor="middle" fontSize="11" fill="#fafafa">
                      ↗
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Right: Flat Architectural 2-Column Progression List (No Card Boxes) */}
      <div className="flex h-full flex-col justify-center lg:col-span-7">
        <div className="mb-3 flex items-center justify-between border-b border-white/[0.07] pb-2">
          <span className="text-sm font-semibold text-zinc-200">
            Progressions from {guidance.rootName}
          </span>
          <span className="text-xs text-zinc-500">Click chord to audition · Click Play to practice</span>
        </div>

        <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
          {allMoves.map((move) => (
            <div
              key={move.title}
              className="flex flex-col justify-between border-b border-white/[0.06] py-3"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-semibold text-zinc-100">
                  {move.technique}
                </span>
                <button
                  onClick={() => onLoadProgression(move.title, move.chords)}
                  className="flex shrink-0 items-center gap-1 rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-950 transition hover:bg-white"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>Play</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {move.chords.map((ch, idx) => (
                  <React.Fragment key={`${ch.symbol}-${idx}`}>
                    <button
                      onClick={() => onAuditionChord(ch.midiNotes, 900)}
                      className="rounded-md bg-white/[0.06] px-2.5 py-1 text-[13px] font-semibold text-zinc-100 transition hover:bg-white/[0.15]"
                    >
                      {ch.symbol}
                    </button>
                    {idx < move.chords.length - 1 && (
                      <ArrowRight className="h-3.5 w-3.5 text-zinc-600" />
                    )}
                  </React.Fragment>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
