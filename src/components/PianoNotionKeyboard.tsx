import React, { useMemo } from 'react';
import { FingerNum } from '../engine/PianoNotionEngine';

export interface KeyHighlight {
  midi: number;
  hand: 'rh' | 'lh';
  finger?: FingerNum;
  active?: boolean;
  label?: string;
}

interface PianoNotionKeyboardProps {
  /** Lowest MIDI note to display (snapped cleanly to C or F) */
  startMidi?: number;
  /** Highest MIDI note to display (snapped cleanly to B or C) */
  endMidi?: number;
  /** Highlighted keys with hand & finger number badges (1–5) */
  highlights: KeyHighlight[];
  /** Currently pressed live MIDI notes from the user's keyboard */
  liveNotes?: number[];
  /** Audition callback when clicking a piano key directly */
  onKeyClick?: (midi: number) => void;
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const NOTE_LABELS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

function isBlackKey(midi: number): boolean {
  return BLACK_PCS.has(((midi % 12) + 12) % 12);
}

function getBlackKeyAcousticOffset(midi: number): number {
  const pc = ((midi % 12) + 12) % 12;
  if (pc === 1) return -0.05;
  if (pc === 3) return 0.05;
  if (pc === 6) return -0.06;
  if (pc === 10) return 0.06;
  return 0;
}

/**
 * Tactile Conservatory Piano Keyboard styled after Pocket Keys:
 *  - Obsidian keybed with flush ivory white keys and 3D ebony black keys (authentic acoustic spacing)
 *  - Crisp R.H. (warm brass) & L.H. (cobalt sky) finger badges (`1–5`)
 *  - Live playback & MIDI input illumination with click-to-audition keys
 */
export const PianoNotionKeyboard: React.FC<PianoNotionKeyboardProps> = React.memo(
  ({ startMidi = 36, endMidi = 84, highlights, liveNotes = [], onKeyClick }) => {
    const minMidi = useMemo(() => {
      const clamped = Math.max(24, Math.min(60, startMidi));
      return isBlackKey(clamped) ? clamped - 1 : clamped;
    }, [startMidi]);

    const maxMidi = useMemo(() => {
      const clamped = Math.max(minMidi + 23, Math.min(108, endMidi));
      return isBlackKey(clamped) ? clamped + 1 : clamped;
    }, [minMidi, endMidi]);

    const { whiteKeys, blackKeys, totalWhite } = useMemo(() => {
      const whites: { midi: number; index: number }[] = [];
      const blacks: { midi: number; xWhiteIndex: number }[] = [];
      let wIdx = 0;
      for (let m = minMidi; m <= maxMidi; m++) {
        if (!isBlackKey(m)) {
          whites.push({ midi: m, index: wIdx });
          wIdx++;
        } else {
          blacks.push({ midi: m, xWhiteIndex: Math.max(0, wIdx - 1) });
        }
      }
      return { whiteKeys: whites, blackKeys: blacks, totalWhite: Math.max(1, wIdx) };
    }, [minMidi, maxMidi]);

    // Group highlights by MIDI pitch (so if both hands touch same pitch, both badges remain readable)
    const highlightMap = useMemo(() => {
      const map = new Map<number, KeyHighlight[]>();
      for (const h of highlights) {
        const list = map.get(h.midi) ?? [];
        const existingIdx = list.findIndex((x) => x.hand === h.hand);
        if (existingIdx >= 0) {
          if (h.active || !list[existingIdx].active) {
            list[existingIdx] = h;
          }
        } else {
          list.push(h);
        }
        map.set(h.midi, list);
      }
      return map;
    }, [highlights]);

    const liveSet = useMemo(() => new Set(liveNotes), [liveNotes]);

    return (
      <div className="w-full shrink-0 overflow-x-auto rounded-2xl border border-black/[0.12] bg-[#0C0C0F] p-2 shadow-[0_12px_32px_rgba(22,22,20,0.12),inset_0_1px_0_rgba(255,255,255,0.06)] gallery-scroll">
        <div
          className="relative mx-auto flex h-[126px] w-full max-w-[960px] select-none overflow-hidden rounded-b-xl rounded-t-[4px] bg-[#08080A] shadow-[inset_0_2px_6px_rgba(0,0,0,0.65)]"
          style={{ minWidth: `${Math.max(540, totalWhite * 22)}px` }}
          role="img"
          aria-label="Interactive piano keyboard with fingerings"
        >
          {/* Subtle conservatory fallboard rail shadow along top edge */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px] bg-gradient-to-b from-black/55 to-transparent" />

          {/* White Keys */}
          {whiteKeys.map(({ midi }) => {
            const entries = highlightMap.get(midi) ?? [];
            const isLive = liveSet.has(midi);
            const activeEntry = entries.find((e) => e.active);
            const primaryEntry = activeEntry ?? entries[0];
            const isC = midi % 12 === 0;
            const octave = Math.floor(midi / 12) - 1;

            let keySurface =
              'bg-gradient-to-b from-[#FAF8F4] to-[#ECEAE4] hover:from-[#FFFFFF] hover:to-[#F3F1EB]';
            if (isLive && entries.length > 0) {
              keySurface =
                'translate-y-[1.5px] bg-gradient-to-b from-[#D1FAE5] to-[#6EE7B7] shadow-[inset_0_2px_6px_rgba(6,95,70,0.28)]';
            } else if (isLive) {
              keySurface =
                'translate-y-[1.5px] bg-gradient-to-b from-[#F5E0BD] to-[#E5B776] shadow-[inset_0_2px_6px_rgba(120,53,15,0.28)]';
            } else if (activeEntry) {
              keySurface =
                activeEntry.hand === 'rh'
                  ? 'translate-y-[1.5px] bg-gradient-to-b from-[#F6E1BE] to-[#E6B874] shadow-[inset_0_2px_6px_rgba(120,53,15,0.26)]'
                  : 'translate-y-[1.5px] bg-gradient-to-b from-[#D4EAFB] to-[#90C5EC] shadow-[inset_0_2px_6px_rgba(30,58,138,0.24)]';
            } else if (primaryEntry) {
              keySurface =
                primaryEntry.hand === 'rh'
                  ? 'bg-gradient-to-b from-[#FCF5E9] to-[#F3E2C6] hover:from-[#FFF8EE] hover:to-[#F6E7CE]'
                  : 'bg-gradient-to-b from-[#F1F7FD] to-[#DCEBF8] hover:from-[#F6FAFF] hover:to-[#E3EFFA]';
            }

            return (
              <button
                key={midi}
                type="button"
                onClick={() => onKeyClick?.(midi)}
                title={`${NOTE_LABELS[midi % 12]}${octave}`}
                className={`relative flex h-full flex-1 flex-col items-center justify-end border-r border-black/22 pb-1.5 transition-transform duration-75 last:border-r-0 ${keySurface}`}
              >
                {/* C-octave anchor marker (C3, C4, C5) */}
                {isC && entries.length === 0 && (
                  <span className="pointer-events-none font-mono text-[9.5px] font-bold leading-none text-[#8C6D46]">
                    C{octave}
                  </span>
                )}

                {/* Finger Badges (`1–5`) on white key */}
                {entries.length > 0 && (
                  <div className="pointer-events-none flex flex-col-reverse items-center gap-1">
                    {entries.map((entry) => {
                      const isRh = entry.hand === 'rh';
                      const badgeTone = entry.active
                        ? isRh
                          ? 'bg-[#B45309] text-white ring-2 ring-[#FEF3C7]/80 shadow-[0_2px_6px_rgba(180,83,9,0.5)]'
                          : 'bg-[#1D4ED8] text-white ring-2 ring-[#DBEAFE]/80 shadow-[0_2px_6px_rgba(29,78,216,0.5)]'
                        : isRh
                          ? 'bg-[#D8A35D] text-[#1A1206] ring-1 ring-black/25 shadow-[0_1px_2px_rgba(0,0,0,0.25)]'
                          : 'bg-[#3B82B6] text-white ring-1 ring-black/25 shadow-[0_1px_2px_rgba(0,0,0,0.25)]';

                      return (
                        <span
                          key={`${midi}-${entry.hand}`}
                          className={`flex items-center justify-center rounded-full font-mono font-bold leading-none ${
                            entry.active ? 'h-[19px] w-[19px] text-[11px]' : 'h-[17px] w-[17px] text-[10px]'
                          } ${badgeTone}`}
                        >
                          {entry.finger !== undefined ? (
                            entry.finger
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </button>
            );
          })}

          {/* Black Keys positioned with authentic acoustic spacing */}
          {blackKeys.map(({ midi, xWhiteIndex }) => {
            const entries = highlightMap.get(midi) ?? [];
            const isLive = liveSet.has(midi);
            const activeEntry = entries.find((e) => e.active);
            const primaryEntry = activeEntry ?? entries[0];
            const octave = Math.floor(midi / 12) - 1;

            const leftPct = ((xWhiteIndex + 1 + getBlackKeyAcousticOffset(midi)) / totalWhite) * 100;
            const widthPct = (0.64 / totalWhite) * 100;

            let blackSurface =
              'bg-gradient-to-b from-[#2A2A32] via-[#17171C] to-[#0D0D11] shadow-[0_4px_8px_rgba(0,0,0,0.55),inset_0_-2px_2px_rgba(255,255,255,0.08)] hover:from-[#353540] hover:to-[#15151C]';
            if (isLive && entries.length > 0) {
              blackSurface =
                'bg-gradient-to-b from-[#34D399] to-[#059669] shadow-[0_2px_8px_rgba(16,185,129,0.5)] ring-1 ring-[#A7F3D0]/70';
            } else if (isLive) {
              blackSurface =
                'bg-gradient-to-b from-[#D8A35D] to-[#9A5B13] shadow-[0_2px_8px_rgba(216,163,93,0.45)] ring-1 ring-[#F3D19C]/60';
            } else if (activeEntry) {
              blackSurface =
                activeEntry.hand === 'rh'
                  ? 'bg-gradient-to-b from-[#D8A35D] to-[#9A5B13] shadow-[0_2px_8px_rgba(216,163,93,0.45)] ring-1 ring-[#F3D19C]/60'
                  : 'bg-gradient-to-b from-[#60A5FA] to-[#1D4ED8] shadow-[0_2px_8px_rgba(59,130,246,0.45)] ring-1 ring-[#BFDBFE]/60';
            } else if (primaryEntry) {
              blackSurface =
                primaryEntry.hand === 'rh'
                  ? 'bg-gradient-to-b from-[#4B3A23] via-[#2C2215] to-[#18120B] shadow-[0_4px_8px_rgba(0,0,0,0.55)] ring-1 ring-[#D8A35D]/40'
                  : 'bg-gradient-to-b from-[#253B52] via-[#172636] to-[#0D1620] shadow-[0_4px_8px_rgba(0,0,0,0.55)] ring-1 ring-[#6EA8D0]/40';
            }

            return (
              <button
                key={midi}
                type="button"
                onClick={() => onKeyClick?.(midi)}
                title={`${NOTE_LABELS[midi % 12]}${octave}`}
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  transform: `translateX(-50%)${isLive || activeEntry ? ' translateY(1.5px)' : ''}`,
                }}
                className={`absolute top-0 z-10 flex h-[60%] flex-col items-center justify-end rounded-b-[5px] pb-1.5 transition-colors duration-75 ${blackSurface}`}
              >
                {entries.length > 0 && (
                  <div className="pointer-events-none flex flex-col-reverse items-center gap-0.5">
                    {entries.map((entry) => {
                      const isRh = entry.hand === 'rh';
                      const badgeTone = entry.active
                        ? isRh
                          ? 'bg-[#FEF3C7] text-[#78350F] shadow-[0_1px_4px_rgba(0,0,0,0.45)]'
                          : 'bg-[#DBEAFE] text-[#1E3A8A] shadow-[0_1px_4px_rgba(0,0,0,0.45)]'
                        : isRh
                          ? 'bg-[#E5B776] text-[#1A1206] ring-1 ring-black/40'
                          : 'bg-[#60A5FA] text-[#0A192F] ring-1 ring-black/40';

                      return (
                        <span
                          key={`${midi}-${entry.hand}`}
                          className={`flex items-center justify-center rounded-full font-mono font-bold leading-none ${
                            entry.active ? 'h-[16px] w-[16px] text-[9.5px]' : 'h-[14px] w-[14px] text-[9px]'
                          } ${badgeTone}`}
                        >
                          {entry.finger !== undefined ? (
                            entry.finger
                          ) : (
                            <span className="h-1 w-1 rounded-full bg-current" />
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
);
PianoNotionKeyboard.displayName = 'PianoNotionKeyboard';
