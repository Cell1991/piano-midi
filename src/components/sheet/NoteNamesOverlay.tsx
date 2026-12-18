import React from 'react';
import { NoteLabel } from './useSheetPlayhead';

export interface NoteNamesOverlayProps {
  scoreWidth: number;
  noteLabels: NoteLabel[];
  systemHeight?: number;
}

export const NoteNamesOverlay = React.memo<NoteNamesOverlayProps>(
  ({ scoreWidth, noteLabels, systemHeight = 384 }) => {
    if (scoreWidth <= 0 || noteLabels.length === 0) return null;
    return (
      <svg
        className="pointer-events-none absolute left-0 top-0"
        width={scoreWidth}
        height={systemHeight}
        aria-hidden="true"
      >
        {noteLabels.map((nl, idx) => {
          const hasAcc = nl.isAccidental;
          const isDouble = nl.accidental.length >= 2;
          const h = nl.compact ? 13 : 14.5;
          const w = isDouble
            ? nl.compact
              ? 24
              : 26
            : hasAcc
              ? nl.compact
                ? 20
                : 22.5
              : nl.compact
                ? 15
                : 17;
          const rx = h / 2;
          return (
            <g
              key={idx}
              transform={`translate(${nl.x.toFixed(1)}, ${nl.y.toFixed(1)})`}
              opacity={nl.isTied ? 0.44 : 1}
            >
              <rect
                x={-w / 2}
                y={-h / 2}
                width={w}
                height={h}
                rx={rx}
                fill={hasAcc ? '#B45D18' : '#18181D'}
                stroke="#faf8f5"
                strokeWidth={1.6}
              />
              <text
                x={0}
                y={0.4}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={hasAcc ? (nl.compact ? 9 : 9.8) : nl.compact ? 9.8 : 10.5}
                fontWeight={700}
                fontFamily="Inter, 'Segoe UI', system-ui, sans-serif"
                fill="#FFFFFF"
                letterSpacing={hasAcc ? '-0.02em' : '0'}
              >
                {nl.letter}
                {hasAcc && (
                  <tspan fontSize={nl.compact ? 7.8 : 8.5} dx="0.3" dy="-0.5">
                    {nl.accidental}
                  </tspan>
                )}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }
);
NoteNamesOverlay.displayName = 'NoteNamesOverlay';
