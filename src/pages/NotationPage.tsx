import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  CheckCircle,
  MagnifyingGlass,
  SpeakerHigh,
  Stop,
  XCircle,
} from '@phosphor-icons/react';
import {
  ALL_GARDNER_READ_LESSONS,
  GARDNER_READ_MODULES,
} from '../engine/GardnerReadManual';
import { GardnerReadFigure } from '../components/GardnerReadNotationExamples';
import { ResponsiveSidebarDrawer } from '../components/ui/ResponsiveSidebarDrawer';

interface NotationPageProps {
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
}

/**
 * Dedicated full-screen monograph & engraving reference page for
 * Gardner Read — "Music Notation: A Manual of Modern Practice" (2nd Ed., 26 Chapters).
 */
export const NotationPage: React.FC<NotationPageProps> = React.memo(({ onAuditionChord }) => {
  const [selectedLessonId, setSelectedLessonId] = useState<string>('clefs-ledger-octaves');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isPlayingDemo, setIsPlayingDemo] = useState<boolean>(false);
  const demoTimerRef = useRef<number | null>(null);
  const demoRunIdRef = useRef<number>(0);
  const mainScrollRef = useRef<HTMLElement | null>(null);

  const stopDemo = useCallback(() => {
    demoRunIdRef.current++;
    if (demoTimerRef.current !== null) {
      window.clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    setIsPlayingDemo(false);
  }, []);

  useEffect(() => () => stopDemo(), [stopDemo]);

  const activeIndex = useMemo(() => {
    const idx = ALL_GARDNER_READ_LESSONS.findIndex((l) => l.id === selectedLessonId);
    return idx >= 0 ? idx : 0;
  }, [selectedLessonId]);

  const activeLesson = ALL_GARDNER_READ_LESSONS[activeIndex];
  const prevLesson = activeIndex > 0 ? ALL_GARDNER_READ_LESSONS[activeIndex - 1] : null;
  const nextLesson =
    activeIndex + 1 < ALL_GARDNER_READ_LESSONS.length
      ? ALL_GARDNER_READ_LESSONS[activeIndex + 1]
      : null;

  const filteredModules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return GARDNER_READ_MODULES;
    return GARDNER_READ_MODULES.map((mod) => ({
      ...mod,
      lessons: mod.lessons.filter(
        (l) =>
          l.title.toLowerCase().includes(q) ||
          l.subtitle.toLowerCase().includes(q) ||
          l.chaptersLabel.toLowerCase().includes(q) ||
          l.summary.toLowerCase().includes(q) ||
          l.rules.some(
            (r) =>
              r.title.toLowerCase().includes(q) ||
              r.rule.toLowerCase().includes(q)
          )
      ),
    })).filter((mod) => mod.lessons.length > 0);
  }, [searchQuery]);

  const selectLesson = useCallback(
    (lessonId: string) => {
      stopDemo();
      setSelectedLessonId(lessonId);
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [stopDemo]
  );

  const handlePlayDemo = useCallback(() => {
    if (isPlayingDemo) {
      stopDemo();
      return;
    }
    const seq = activeLesson.audioDemo;
    if (!seq || seq.length === 0) return;
    const runId = ++demoRunIdRef.current;
    setIsPlayingDemo(true);
    const step = (idx: number) => {
      if (demoRunIdRef.current !== runId) return;
      if (idx >= seq.length) {
        setIsPlayingDemo(false);
        return;
      }
      const cur = seq[idx];
      onAuditionChord(cur.midi, Math.max(90, Math.round(cur.durationMs * 0.9)));
      demoTimerRef.current = window.setTimeout(() => step(idx + 1), cur.durationMs);
    };
    step(0);
  }, [isPlayingDemo, stopDemo, activeLesson, onAuditionChord]);

  return (
    <div className="fixed inset-x-0 bottom-0 top-[56px] z-20 flex flex-col overflow-hidden bg-[#F9F8F6] text-[#161614] lg:flex-row">
      {/* Left Archival Curriculum Rail (6 Modules / 26 Chapters) */}
      <ResponsiveSidebarDrawer
        title="Music Notation Chapters"
        triggerLabel="Chapters"
        activeSummary={activeLesson.title}
        desktopWidthClass="w-[292px]"
      >
        {(close) => (
          <>
            <div className="border-b border-black/[0.07] px-4 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.06)] ring-1 ring-inset ring-black/[0.08]">
                  <BookOpenText size={16} weight="duotone" />
                </div>
                <div className="min-w-0">
                  <h1 className="font-editorial text-[21px] font-medium leading-none text-[#161614]">
                    Music Notation
                  </h1>
                  <p className="mt-1 truncate text-[12px] text-[#6B6963]">
                    Gardner Read · 26 Chapters · 500 pp.
                  </p>
                </div>
              </div>

              <div className="relative mt-3.5">
                <MagnifyingGlass
                  size={14}
                  weight="regular"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#85837C]"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search rules, symbols, chapters..."
                  className="h-9 w-full rounded-lg bg-white pl-8.5 pr-3 text-[13px] text-[#161614] placeholder-[#8E8C85] shadow-[0_1px_2px_rgba(22,22,20,0.04)] ring-1 ring-inset ring-black/[0.09] outline-none transition focus:ring-[#161614]/35"
                />
              </div>
            </div>

            <div className="gallery-scroll flex-1 space-y-5 overflow-y-auto px-3 py-4">
              {filteredModules.length === 0 ? (
                <div className="px-2 py-8 text-center text-[13px] text-[#787670]">
                  No matching chapters or notation rules.
                </div>
              ) : (
                filteredModules.map((mod) => (
                  <div key={mod.id}>
                    <div className="mb-1.5 flex items-baseline justify-between px-2.5">
                      <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#787670]">
                        {mod.title}
                      </span>
                      <span className="font-mono text-[10.5px] text-[#918F88]">
                        {mod.pagesRange}
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      {mod.lessons.map((lesson) => {
                        const active = lesson.id === activeLesson.id;
                        return (
                          <button
                            key={lesson.id}
                            type="button"
                            onClick={() => {
                              selectLesson(lesson.id);
                              close();
                            }}
                            className={`w-full rounded-lg px-3 py-2 text-left transition ${
                              active
                                ? 'bg-white text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_1px_2px_rgba(22,22,20,0.06),0_0_0_1px_rgba(22,22,20,0.07)]'
                                : 'text-[#4A4945] hover:bg-black/[0.04] hover:text-[#161614]'
                            }`}
                          >
                            <div className={`text-[13px] leading-snug ${active ? 'font-semibold' : 'font-medium'}`}>
                              {lesson.title}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between font-mono text-[11px] text-[#85837C]">
                              <span>{lesson.chaptersLabel}</span>
                              <span>{lesson.pageRange}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </ResponsiveSidebarDrawer>

      {/* Main Editorial Reading Stage */}
      <main
        ref={mainScrollRef}
        className="gallery-scroll min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-10 lg:py-8"
      >
        <div className="mx-auto max-w-[880px] space-y-7 pb-14">
          {/* Lesson Hero Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.08] pb-6">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px]">
                <span className="rounded-md bg-[#9A5B13]/[0.09] px-2 py-0.5 font-semibold text-[#854D0E]">
                  {activeLesson.chaptersLabel}
                </span>
                <span className="text-[#6B6963]">
                  Gardner Read · {activeLesson.pageRange}
                </span>
                <span className="text-[#C8C6BE]">·</span>
                <span className="text-[#787670]">
                  Lesson {activeIndex + 1} of {ALL_GARDNER_READ_LESSONS.length}
                </span>
              </div>
              <h2 className="mt-2.5 font-editorial text-[40px] font-normal leading-[1.12] text-[#161614]">
                {activeLesson.title}
              </h2>
              <p className="mt-2 text-[15px] leading-relaxed text-[#5A5853]">
                {activeLesson.subtitle}
              </p>
            </div>

            {activeLesson.audioDemo && activeLesson.audioDemo.length > 0 && (
              <button
                type="button"
                onClick={handlePlayDemo}
                className={`flex h-10 shrink-0 items-center gap-2 rounded-full px-4.5 text-[13.5px] font-medium transition active:scale-[0.98] ${
                  isPlayingDemo
                    ? 'bg-[#9A5B13] text-white shadow-[0_2px_8px_rgba(154,91,19,0.28)]'
                    : 'bg-[#161614] text-white shadow-[0_1px_3px_rgba(22,22,20,0.22)] hover:bg-[#2C2C29]'
                }`}
              >
                {isPlayingDemo ? (
                  <Stop size={15} weight="fill" />
                ) : (
                  <SpeakerHigh size={16} weight="regular" />
                )}
                <span>
                  {isPlayingDemo
                    ? 'Stop audio'
                    : activeLesson.audioLabel ?? 'Hear example'}
                </span>
              </button>
            )}
          </div>

          {/* Overview Paragraph */}
          <p className="max-w-[70ch] text-[15.5px] leading-[1.74] text-[#33322E]">
            {activeLesson.summary}
          </p>

          {/* Live Engraved VexFlow 5 + Bravura SMuFL Plate */}
          {activeLesson.figureId && (
            <GardnerReadFigure
              figureId={activeLesson.figureId}
              caption={activeLesson.figureCaption}
            />
          )}

          {/* Authoritative Engraving Rules */}
          <section className="space-y-3.5">
            <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
              Engraving Principles &amp; Standard Practice
            </h3>
            <div className="space-y-3.5">
              {activeLesson.rules.map((r) => (
                <article
                  key={r.title}
                  className="gallery-card rounded-2xl p-6"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-[16px] font-semibold tracking-[-0.01em] text-[#161614]">
                      {r.title}
                    </h4>
                    <span className="font-mono text-[11.5px] font-medium text-[#854D0E]">
                      {r.citation}
                    </span>
                  </div>
                  <p className="mt-2.5 text-[14.5px] leading-[1.7] text-[#4A4945]">
                    {r.rule}
                  </p>
                  {(r.doExample || r.dontExample) && (
                    <div className="mt-4 grid grid-cols-1 divide-y divide-black/[0.06] overflow-hidden rounded-xl border border-black/[0.07] bg-[#F7F6F2] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                      {r.doExample && (
                        <div className="px-4 py-3 text-[13.5px] leading-[1.6] text-[#2B2A27]">
                          <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-[#166534]">
                            <CheckCircle size={15} weight="fill" className="shrink-0 text-[#15803D]" />
                            <span>Standard practice</span>
                          </div>
                          <div>{r.doExample}</div>
                        </div>
                      )}
                      {r.dontExample && (
                        <div className="px-4 py-3 text-[13.5px] leading-[1.6] text-[#2B2A27]">
                          <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-[#9F1239]">
                            <XCircle size={15} weight="fill" className="shrink-0 text-[#BE123C]" />
                            <span>Avoid</span>
                          </div>
                          <div>{r.dontExample}</div>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>

          {/* Verbatim Gardner Read Reference Table */}
          {activeLesson.table && (
            <section className="gallery-card overflow-hidden rounded-2xl">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-black/[0.07] bg-[#F7F6F2] px-5 py-3.5">
                <span className="text-[14px] font-semibold text-[#161614]">
                  {activeLesson.table.title}
                </span>
                <span className="font-mono text-[11.5px] text-[#787670]">
                  {activeLesson.table.citation}
                </span>
              </div>
              <div className="gallery-scroll overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-black/[0.07] bg-[#FAF9F6] text-[11px] uppercase tracking-[0.07em] text-[#787670]">
                      {activeLesson.table.headers.map((h) => (
                        <th key={h} className="px-5 py-2.5 font-semibold">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06]">
                    {activeLesson.table.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="transition-colors hover:bg-[#FAF9F6]">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`px-5 py-3 align-top leading-relaxed ${
                              cIdx === 0
                                ? 'font-medium text-[#161614]'
                                : 'text-[#4A4945]'
                            }`}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Active PiaMid Engine Integration Note */}
          {activeLesson.piamidAppliedNote && (
            <div className="flex items-start gap-3 rounded-xl border border-black/[0.08] bg-[#F3F2EE] px-5 py-4 text-[13.5px] leading-[1.65] text-[#3B3A36]">
              <CheckCircle
                size={18}
                weight="fill"
                className="mt-0.5 shrink-0 text-[#9A5B13]"
              />
              <div>
                <span className="font-semibold text-[#161614]">
                  Active in PiaMid Engraving Engine —{' '}
                </span>
                {activeLesson.piamidAppliedNote}
              </div>
            </div>
          )}

          {/* Bottom Previous / Next Lesson Navigation */}
          <div className="flex items-center justify-between gap-4 border-t border-black/[0.08] pt-6">
            {prevLesson ? (
              <button
                type="button"
                onClick={() => selectLesson(prevLesson.id)}
                className="gallery-card group flex items-center gap-3 rounded-xl px-4.5 py-3 text-left transition hover:-translate-y-[1px]"
              >
                <ArrowLeft
                  size={16}
                  weight="regular"
                  className="text-[#787670] transition group-hover:-translate-x-0.5 group-hover:text-[#161614]"
                />
                <div>
                  <div className="font-mono text-[11px] text-[#787670]">Previous lesson</div>
                  <div className="text-[13.5px] font-medium text-[#161614]">{prevLesson.title}</div>
                </div>
              </button>
            ) : (
              <div />
            )}

            {nextLesson ? (
              <button
                type="button"
                onClick={() => selectLesson(nextLesson.id)}
                className="gallery-card group flex items-center gap-3 rounded-xl px-4.5 py-3 text-right transition hover:-translate-y-[1px]"
              >
                <div>
                  <div className="font-mono text-[11px] text-[#787670]">Next lesson</div>
                  <div className="text-[13.5px] font-medium text-[#161614]">{nextLesson.title}</div>
                </div>
                <ArrowRight
                  size={16}
                  weight="regular"
                  className="text-[#787670] transition group-hover:translate-x-0.5 group-hover:text-[#161614]"
                />
              </button>
            ) : (
              <div />
            )}
          </div>
        </div>
      </main>
    </div>
  );
});
NotationPage.displayName = 'NotationPage';
