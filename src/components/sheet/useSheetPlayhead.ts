import React, { useCallback, useEffect, useRef } from 'react';
import { QuantizedMeasure } from '../../engine/SheetMusicQuantizer';
import { ParsedMidiFile } from '../../types/midi';

export interface NoteAnchor {
  timeMs: number;
  x: number;
}

export interface GlowNote {
  timeMs: number;
  endTimeMs: number;
  el: SVGElement;
}

export interface NoteLabel {
  x: number;
  y: number;
  letter: string;
  accidental: string;
  isAccidental: boolean;
  isTied: boolean;
  compact?: boolean;
}

export interface GlissandoLabel {
  x: number;
  y: number;
  angleDeg: number;
}

export interface RomanLabel {
  x: number;
  y: number;
  text: string;
}

export interface MeasureGeometry {
  measureIndex: number;
  x: number;
  noteStartX: number;
  width: number;
  startTimeMs: number;
  endTimeMs: number;
  anchors: NoteAnchor[];
  glowNotes: GlowNote[];
  /** Pre-built interpolation points [start, ...anchors, end] to avoid per-frame allocations */
  interpPts?: { t: number; x: number }[];
  nextStartX?: number;
}

export function findMeasureGeoByTime(geos: MeasureGeometry[], timeMs: number): MeasureGeometry {
  let lo = 0;
  let hi = geos.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const g = geos[mid];
    if (timeMs < g.startTimeMs) {
      hi = mid - 1;
    } else if (timeMs > g.endTimeMs) {
      lo = mid + 1;
    } else {
      return g;
    }
  }
  return lo <= 0 ? geos[0] : geos[Math.min(lo, geos.length - 1)];
}

export function findMeasureGeoByX(
  geos: MeasureGeometry[],
  contentX: number
): MeasureGeometry | null {
  let lo = 0;
  let hi = geos.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const g = geos[mid];
    if (contentX < g.x) {
      hi = mid - 1;
    } else if (contentX > g.x + g.width) {
      lo = mid + 1;
    } else {
      return g;
    }
  }
  return geos[Math.max(0, Math.min(geos.length - 1, lo))] ?? null;
}

export function findMeasureIndexByTime(measures: QuantizedMeasure[], timeMs: number): number {
  if (measures.length === 0) return -1;
  let lo = 0;
  let hi = measures.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const m = measures[mid];
    if (timeMs < m.startTimeMs) {
      hi = mid - 1;
    } else if (timeMs >= m.endTimeMs) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

export interface UseSheetPlayheadParams {
  open: boolean;
  song: ParsedMidiFile | null;
  measureGeos: MeasureGeometry[];
  isPlaying: boolean;
  currentTimeMs: number;
  getCurrentTimeMs?: () => number;
  onSeek: (ms: number) => void;
  focusPlayheadKey: number;
  youtubeOpen: boolean;
  rightOccupied: boolean;
}

export function useSheetPlayhead({
  open,
  song,
  measureGeos,
  isPlaying,
  currentTimeMs,
  getCurrentTimeMs,
  onSeek,
  focusPlayheadKey,
  youtubeOpen,
  rightOccupied,
}: UseSheetPlayheadParams) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingPaperRef = useRef(false);
  const pendingSeekMsRef = useRef<number | null>(null);
  const seekRafRef = useRef<number>(0);
  const edgePanVelRef = useRef<number>(0);
  const edgePanRafRef = useRef<number>(0);
  const lastDragClientXRef = useRef<number>(0);
  const wheelTargetScrollRef = useRef<number | null>(null);
  const wheelRafRef = useRef<number>(0);
  const autoScrollTargetRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef<number>(0);
  const autoFollowRef = useRef<boolean>(true);
  const isProgrammaticScrollRef = useRef<boolean>(false);
  const programmaticScrollUntilRef = useRef<number>(0);
  const lastManualScrollIntentRef = useRef<number>(0);
  const isDraggingScrollbarRef = useRef<boolean>(false);
  const lastHighlightXRef = useRef<number>(-1);
  const currentTimeRef = useRef(currentTimeMs);
  currentTimeRef.current = currentTimeMs;
  const activeNoteElsRef = useRef<Set<SVGElement>>(new Set());
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  // Reset scroll animations & re-enable auto-follow whenever song changes
  useEffect(() => {
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
    if (wheelRafRef.current) {
      cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = 0;
    }
    autoScrollTargetRef.current = null;
    wheelTargetScrollRef.current = null;
    autoFollowRef.current = true;
    lastHighlightXRef.current = -1;
    programmaticScrollUntilRef.current = performance.now() + 800;
    if (scrollRef.current) {
      isProgrammaticScrollRef.current = true;
      scrollRef.current.scrollLeft = 0;
      requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    }
  }, [song]);

  // Guard browser scroll-clamp events during YouTube / Studio panel width transitions (300ms)
  useEffect(() => {
    programmaticScrollUntilRef.current = Math.max(
      programmaticScrollUntilRef.current,
      performance.now() + 500
    );
  }, [youtubeOpen, rightOccupied, open]);

  // Cleanup any active rAF loops on unmount
  useEffect(() => {
    return () => {
      if (seekRafRef.current) cancelAnimationFrame(seekRafRef.current);
      if (edgePanRafRef.current) cancelAnimationFrame(edgePanRafRef.current);
      if (wheelRafRef.current) cancelAnimationFrame(wheelRafRef.current);
      if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current);
    };
  }, []);

  // High-FPS (60-240Hz) rAF loop driving Playhead GPU transform, active measure highlight,
  // glowing active noteheads, and smooth page-turn scroll directly via DOM refs with ZERO React re-renders.
  const pausedSyncTimeMs = isPlaying ? null : currentTimeMs;

  useEffect(() => {
    if (!open || measureGeos.length === 0) return;

    lastHighlightXRef.current = -1;

    let cancelled = false;
    let rafId = 0;
    const setScrollSafe = (el: HTMLDivElement, left: number) => {
      isProgrammaticScrollRef.current = true;
      programmaticScrollUntilRef.current = performance.now() + 260;
      el.scrollLeft = left;
      requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    };

    const smoothScrollTo = (scroller: HTMLDivElement, targetLeft: number) => {
      const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      const clamped = Math.max(0, Math.min(maxScroll, Math.round(targetLeft)));
      if (Math.abs(scroller.scrollLeft - clamped) <= 2) {
        setScrollSafe(scroller, clamped);
        autoScrollTargetRef.current = null;
        return;
      }
      if (autoScrollTargetRef.current === clamped && autoScrollRafRef.current) {
        return;
      }
      if (autoScrollRafRef.current) {
        cancelAnimationFrame(autoScrollRafRef.current);
        autoScrollRafRef.current = 0;
      }

      autoScrollTargetRef.current = clamped;
      const startLeft = scroller.scrollLeft;
      const startTime = performance.now();
      const durationMs = 220;

      const step = (now: number) => {
        const el = scrollRef.current;
        if (
          !el ||
          !autoFollowRef.current ||
          isScrubbingPaperRef.current ||
          wheelRafRef.current
        ) {
          autoScrollTargetRef.current = null;
          autoScrollRafRef.current = 0;
          return;
        }
        const t = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - (1 - t) * (1 - t) * (1 - t);
        setScrollSafe(el, startLeft + (clamped - startLeft) * eased);
        if (t >= 1) {
          setScrollSafe(el, clamped);
          autoScrollTargetRef.current = null;
          autoScrollRafRef.current = 0;
          return;
        }
        autoScrollRafRef.current = requestAnimationFrame(step);
      };
      autoScrollRafRef.current = requestAnimationFrame(step);
    };

    const updatePosition = () => {
      if (cancelled) return;
      const timeMs = getCurrentTimeMs ? getCurrentTimeMs() : currentTimeRef.current;
      const first = measureGeos[0];
      let targetX = first.noteStartX;
      let activeGeo = first;

      if (timeMs > first.startTimeMs) {
        const last = measureGeos[measureGeos.length - 1];
        if (timeMs > last.endTimeMs) {
          targetX = last.x + last.width - 8;
          activeGeo = last;
        } else {
          const g = findMeasureGeoByTime(measureGeos, timeMs);
          activeGeo = g;
          const nextStart = g.nextStartX ?? g.x + g.width - 8;
          const pts = g.interpPts;
          if (pts && pts.length >= 2) {
            let segFound = false;
            for (let p = 0; p < pts.length - 1; p++) {
              const a = pts[p];
              const b = pts[p + 1];
              if (timeMs >= a.t && timeMs <= b.t) {
                const ratio = (timeMs - a.t) / Math.max(1, b.t - a.t);
                targetX = a.x + ratio * (b.x - a.x);
                segFound = true;
                break;
              }
            }
            if (!segFound) targetX = nextStart;
          } else {
            const progress =
              (timeMs - g.startTimeMs) / Math.max(1, g.endTimeMs - g.startTimeMs);
            targetX = g.noteStartX + progress * Math.max(20, nextStart - g.noteStartX);
          }
        }
      }

      // Highlight active notehead(s) at current time using each note's own duration
      const nextActiveEls = new Set<SVGElement>();
      const glowNotes = activeGeo.glowNotes;
      for (let i = 0; i < glowNotes.length; i++) {
        const gn = glowNotes[i];
        const activeEnd = Math.max(gn.timeMs + 45, gn.endTimeMs - 15);
        if (timeMs >= gn.timeMs - 20 && timeMs < activeEnd) {
          nextActiveEls.add(gn.el);
        }
      }
      if (activeNoteElsRef.current.size > 0 || nextActiveEls.size > 0) {
        for (const prevEl of activeNoteElsRef.current) {
          if (!nextActiveEls.has(prevEl)) {
            prevEl.classList.remove('sheet-note-active');
          }
        }
        for (const nextEl of nextActiveEls) {
          if (!activeNoteElsRef.current.has(nextEl)) {
            nextEl.classList.add('sheet-note-active');
          }
        }
        activeNoteElsRef.current = nextActiveEls;
      }

      if (!isScrubbingPaperRef.current) {
        if (playheadRef.current) {
          playheadRef.current.style.transform = `translate3d(${targetX}px, 0, 0)`;
        }
        if (highlightRef.current && lastHighlightXRef.current !== activeGeo.x) {
          lastHighlightXRef.current = activeGeo.x;
          highlightRef.current.style.transform = `translate3d(${activeGeo.x}px, 0, 0)`;
          highlightRef.current.style.width = `${activeGeo.width}px`;
        }

        const scroller = scrollRef.current;
        if (scroller && autoFollowRef.current && !wheelRafRef.current) {
          const effectiveLeft = autoScrollTargetRef.current ?? scroller.scrollLeft;
          const effectiveRight = effectiveLeft + scroller.clientWidth;
          if (targetX > effectiveRight - 64 || targetX < effectiveLeft) {
            smoothScrollTo(scroller, Math.max(0, activeGeo.x - 36));
          }
        }
      }

      if (isPlaying && !cancelled) {
        rafId = requestAnimationFrame(updatePosition);
      }
    };

    updatePosition();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [open, measureGeos, isPlaying, getCurrentTimeMs, pausedSyncTimeMs]);

  const warpToPlayhead = useCallback(
    (overrideTimeMs?: number) => {
      const scroller = scrollRef.current;
      if (!scroller || measureGeos.length === 0) return;

      if (wheelRafRef.current) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = 0;
      }
      if (autoScrollRafRef.current) {
        cancelAnimationFrame(autoScrollRafRef.current);
        autoScrollRafRef.current = 0;
      }
      wheelTargetScrollRef.current = null;
      autoScrollTargetRef.current = null;
      autoFollowRef.current = true;

      const timeMs =
        overrideTimeMs !== undefined
          ? overrideTimeMs
          : getCurrentTimeMs
            ? getCurrentTimeMs()
            : currentTimeRef.current;
      const first = measureGeos[0];
      let activeGeo = first;
      let targetX = first.noteStartX;

      if (timeMs > first.startTimeMs) {
        const last = measureGeos[measureGeos.length - 1];
        if (timeMs > last.endTimeMs) {
          activeGeo = last;
          targetX = last.x + last.width - 8;
        } else {
          activeGeo = findMeasureGeoByTime(measureGeos, timeMs);
          const nextStart = activeGeo.nextStartX ?? activeGeo.x + activeGeo.width - 8;
          const progress =
            (timeMs - activeGeo.startTimeMs) /
            Math.max(1, activeGeo.endTimeMs - activeGeo.startTimeMs);
          targetX =
            activeGeo.noteStartX + progress * Math.max(20, nextStart - activeGeo.noteStartX);
        }
      }

      if (playheadRef.current) {
        playheadRef.current.style.transform = `translate3d(${targetX}px, 0, 0)`;
      }
      if (highlightRef.current && lastHighlightXRef.current !== activeGeo.x) {
        lastHighlightXRef.current = activeGeo.x;
        highlightRef.current.style.transform = `translate3d(${activeGeo.x}px, 0, 0)`;
        highlightRef.current.style.width = `${activeGeo.width}px`;
      }

      const viewLeft = scroller.scrollLeft;
      const viewRight = viewLeft + scroller.clientWidth;
      if (targetX < viewLeft + 16 || targetX > viewRight - 64) {
        isProgrammaticScrollRef.current = true;
        programmaticScrollUntilRef.current = performance.now() + 260;
        const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
        scroller.scrollLeft = Math.max(0, Math.min(maxScroll, Math.round(activeGeo.x - 40)));
        requestAnimationFrame(() => {
          isProgrammaticScrollRef.current = false;
        });
      }
    },
    [measureGeos, getCurrentTimeMs]
  );

  // Warp sheet scroll immediately back to the orange playhead when triggered via Space / Arrow keys
  useEffect(() => {
    if (!focusPlayheadKey || !open || measureGeos.length === 0) return;
    warpToPlayhead();
  }, [focusPlayheadKey, open, measureGeos, warpToPlayhead]);

  const scheduleSeek = useCallback((targetMs: number) => {
    pendingSeekMsRef.current = targetMs;
    if (!seekRafRef.current) {
      seekRafRef.current = requestAnimationFrame(() => {
        seekRafRef.current = 0;
        const ms = pendingSeekMsRef.current;
        pendingSeekMsRef.current = null;
        if (ms !== null) {
          onSeekRef.current(ms);
        }
      });
    }
  }, []);

  const flushPendingSeek = useCallback(() => {
    if (seekRafRef.current) {
      cancelAnimationFrame(seekRafRef.current);
      seekRafRef.current = 0;
    }
    const ms = pendingSeekMsRef.current;
    pendingSeekMsRef.current = null;
    if (ms !== null) {
      onSeekRef.current(ms);
    }
  }, []);

  const stopEdgePan = useCallback(() => {
    edgePanVelRef.current = 0;
    if (edgePanRafRef.current) {
      cancelAnimationFrame(edgePanRafRef.current);
      edgePanRafRef.current = 0;
    }
  }, []);

  const seekFromScoreClientX = useCallback(
    (clientX: number, immediateSeek = false) => {
      if (!scrollRef.current || measureGeos.length === 0) return;
      const scroller = scrollRef.current;
      const rect = scroller.getBoundingClientRect();
      lastDragClientXRef.current = clientX;

      // Smooth rAF edge-pan when dragging near left/right edge
      const edgeZone = 52;
      const localX = clientX - rect.left;
      if (isScrubbingPaperRef.current) {
        if (localX > rect.width - edgeZone) {
          edgePanVelRef.current = Math.min(26, (localX - (rect.width - edgeZone)) * 0.42);
        } else if (localX < edgeZone) {
          edgePanVelRef.current = -Math.min(26, (edgeZone - localX) * 0.42);
        } else {
          edgePanVelRef.current = 0;
        }

        if (edgePanVelRef.current !== 0 && !edgePanRafRef.current) {
          const stepPan = () => {
            if (!isScrubbingPaperRef.current || edgePanVelRef.current === 0 || !scrollRef.current) {
              edgePanRafRef.current = 0;
              return;
            }
            scrollRef.current.scrollLeft += edgePanVelRef.current;
            seekFromScoreClientX(lastDragClientXRef.current, false);
            edgePanRafRef.current = requestAnimationFrame(stepPan);
          };
          edgePanRafRef.current = requestAnimationFrame(stepPan);
        }
      }

      const lastGeo = measureGeos[measureGeos.length - 1];
      const contentX = Math.max(
        measureGeos[0].noteStartX,
        Math.min(lastGeo.x + lastGeo.width - 8, localX + scroller.scrollLeft)
      );

      const g = findMeasureGeoByX(measureGeos, contentX);
      if (!g) return;
      const nextStart = g.nextStartX ?? g.x + g.width - 8;
      const span = Math.max(20, nextStart - g.noteStartX);
      const ratio = Math.max(0, Math.min(1, (contentX - g.noteStartX) / span));
      const targetMs = g.startTimeMs + ratio * (g.endTimeMs - g.startTimeMs);

      if (playheadRef.current) {
        playheadRef.current.style.transform = `translate3d(${contentX}px, 0, 0)`;
      }
      if (highlightRef.current && lastHighlightXRef.current !== g.x) {
        lastHighlightXRef.current = g.x;
        highlightRef.current.style.transform = `translate3d(${g.x}px, 0, 0)`;
        highlightRef.current.style.width = `${g.width}px`;
      }

      if (immediateSeek) {
        pendingSeekMsRef.current = null;
        onSeekRef.current(targetMs);
      } else {
        scheduleSeek(targetMs);
      }
    },
    [measureGeos, scheduleSeek]
  );

  const handleScoreWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
      if (Math.abs(e.deltaX) > 0) {
        autoFollowRef.current = false;
        if (autoScrollRafRef.current) {
          cancelAnimationFrame(autoScrollRafRef.current);
          autoScrollRafRef.current = 0;
        }
        autoScrollTargetRef.current = null;
      }
      return;
    }
    autoFollowRef.current = false;
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
    autoScrollTargetRef.current = null;
    const scroller = e.currentTarget;
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const base = wheelTargetScrollRef.current ?? scroller.scrollLeft;
    wheelTargetScrollRef.current = Math.max(0, Math.min(maxScroll, base + e.deltaY * 1.35));

    if (!wheelRafRef.current) {
      let floatScroll = scroller.scrollLeft;
      const animateWheel = () => {
        const el = scrollRef.current;
        const target = wheelTargetScrollRef.current;
        if (!el || target === null || isScrubbingPaperRef.current) {
          wheelTargetScrollRef.current = null;
          wheelRafRef.current = 0;
          return;
        }
        const diff = target - floatScroll;
        if (Math.abs(diff) < 1) {
          isProgrammaticScrollRef.current = true;
          el.scrollLeft = target;
          requestAnimationFrame(() => {
            isProgrammaticScrollRef.current = false;
          });
          wheelTargetScrollRef.current = null;
          wheelRafRef.current = 0;
          return;
        }
        floatScroll += diff * 0.3;
        isProgrammaticScrollRef.current = true;
        el.scrollLeft = floatScroll;
        requestAnimationFrame(() => {
          isProgrammaticScrollRef.current = false;
        });
        wheelRafRef.current = requestAnimationFrame(animateWheel);
      };
      wheelRafRef.current = requestAnimationFrame(animateWheel);
    }
  }, []);

  const guardProgrammaticScroll = useCallback((durationMs: number) => {
    programmaticScrollUntilRef.current = Math.max(
      programmaticScrollUntilRef.current,
      performance.now() + durationMs
    );
  }, []);

  return {
    scrollRef,
    playheadRef,
    highlightRef,
    isScrubbingPaperRef,
    autoFollowRef,
    isProgrammaticScrollRef,
    programmaticScrollUntilRef,
    lastManualScrollIntentRef,
    isDraggingScrollbarRef,
    pendingSeekMsRef,
    wheelRafRef,
    wheelTargetScrollRef,
    autoScrollRafRef,
    autoScrollTargetRef,
    warpToPlayhead,
    scheduleSeek,
    flushPendingSeek,
    stopEdgePan,
    seekFromScoreClientX,
    handleScoreWheel,
    guardProgrammaticScroll,
  };
}
