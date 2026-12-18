import React from 'react';
import { KEY_SIGNATURES_TABLE, THEORETICAL_SCALES_NOTE } from '../../engine/PianoNotionEngine';
import { KeySignatureBadgeSvg } from '../../components/PianoNotionNotation';

export interface KeySigsChapterProps {
  onJumpToScale: (scaleId: string) => void;
}

export const KeySigsChapter: React.FC<KeySigsChapterProps> = React.memo(({ onJumpToScale }) => (
  <main className="gallery-scroll flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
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
          <div key={section.type} className="gallery-card overflow-hidden rounded-2xl">
            <div className="border-b border-black/[0.07] bg-[#F7F6F2] px-5 py-3 text-[13px] font-semibold text-[#161614]">
              {section.title}
            </div>
            <div className="divide-y divide-black/[0.05] overflow-x-auto">
              {rows.map((row) => (
                <div
                  key={`${row.accidentalType}-${row.count}`}
                  className="grid min-w-[600px] grid-cols-[148px_52px_1fr_1fr_1.4fr] items-center gap-3 px-5 py-2.5 text-[14px]"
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
                      if (row.majorScaleId) onJumpToScale(row.majorScaleId);
                    }}
                    className="w-fit rounded-lg px-2.5 py-1 text-left font-medium text-[#161614] transition hover:bg-[#9A5B13]/[0.09] hover:text-[#854D0E]"
                  >
                    {row.majorName}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (row.minorScaleId) onJumpToScale(row.minorScaleId);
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
));
KeySigsChapter.displayName = 'KeySigsChapter';
