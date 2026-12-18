import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowSquareOut,
  Pause,
  Play,
  SpeakerHigh,
  SpeakerSlash,
} from '@phosphor-icons/react';

export type AudioSourceMode = 'piano' | 'youtube' | 'both';

export interface FloatingYoutubePlayerHandle {
  play: () => void;
  pause: () => void;
  seekToSeconds: (sec: number) => void;
  getCurrentTimeSec: () => number | null;
  isVideoPlaying: () => boolean;
  isReady: () => boolean;
}

interface FloatingYoutubePlayerProps {
  open: boolean;
  backgroundKeepAlive?: boolean;
  videoId: string | null;
  isPlaying: boolean;
  playbackRate: number;
  audioSourceMode: AudioSourceMode;
  initialSeekSec?: number;
  onChangeAudioSourceMode: (mode: AudioSourceMode) => void;
  onYtPlayStateChange: (playing: boolean) => void;
  onYtTimeSync: (ytTimeSec: number, forceJump?: boolean) => void;
  onTogglePlayPause: () => void;
  onSkipSeconds: (deltaSec: number) => void;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (vol: number) => void;
  getVolume: () => number;
  setPlaybackRate: (rate: number) => void;
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  cueVideoById: (videoId: string, startSeconds?: number) => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId?: string;
      width?: number | string;
      height?: number | string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTPlayerInstance }) => void;
        onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void;
        onError?: (ev: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

type YTWindow = Window & {
  YT?: YTNamespace;
  onYouTubeIframeAPIReady?: () => void;
};

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYoutubeIframeApi(): Promise<YTNamespace> {
  const w = window as YTWindow;
  if (w.YT && typeof w.YT.Player === 'function') {
    return Promise.resolve(w.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevCallback = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      if (w.YT && typeof w.YT.Player === 'function') {
        resolve(w.YT);
      } else {
        ytApiPromise = null;
        reject(new Error('YouTube IFrame API failed to initialize'));
      }
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube Player API'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

const DOCKED_WIDTH_STORAGE_KEY = 'piamid_yt_docked_width_v1';
const MIN_DOCKED_WIDTH = 390;
const MAX_DOCKED_WIDTH = 660;
// White sheet music paper is 382px tall (370px + 8px padding + 4px scrollbar).
// Top bar (36px) + Bottom bar (52px) + framed video py-1.5 (12px) = 100px -> Video height = 282px -> exact 16:9 width = 502px + 20px px-2.5 + 8px splitter = 530px!
const IDEAL_16_9_DOCKED_WIDTH = 530;

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

function getResponsiveMaxWidth(): number {
  if (typeof window === 'undefined') return MAX_DOCKED_WIDTH;
  // Always keep at least ~52% of screen width for the white sheet music paper
  return Math.max(MIN_DOCKED_WIDTH, Math.min(MAX_DOCKED_WIDTH, Math.floor(window.innerWidth * 0.48)));
}

function getInitialDockedWidth(): number {
  const maxW = getResponsiveMaxWidth();
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(DOCKED_WIDTH_STORAGE_KEY);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= MIN_DOCKED_WIDTH) {
          return Math.min(maxW, Math.round(parsed));
        }
      }
    } catch {
      // ignore
    }
  }
  return Math.min(maxW, IDEAL_16_9_DOCKED_WIDTH);
}

export const FloatingYoutubePlayer = forwardRef<
  FloatingYoutubePlayerHandle,
  FloatingYoutubePlayerProps
>(
  (
    {
      open,
      backgroundKeepAlive = false,
      videoId,
      isPlaying,
      playbackRate,
      audioSourceMode,
      initialSeekSec = 0,
      onChangeAudioSourceMode,
      onYtPlayStateChange,
      onYtTimeSync,
      onTogglePlayPause,
      onSkipSeconds,
    },
    ref
  ) => {
    const mountHostRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const readyRef = useRef(false);
    const currentVideoIdRef = useRef<string | null>(null);
    const pendingSeekRef = useRef<number | null>(null);
    const pendingPlayRef = useRef<boolean | null>(null);
    const suppressEchoUntilRef = useRef<number>(0);
    // Anchored 60fps clock predictor: avoids 250ms stale getCurrentTime() pull-back jitter
    const clockAnchorRef = useRef<{ ytSec: number; perfMs: number; lastRawSec: number } | null>(null);
    // Post-seek guard: ignores stale pre-seek getCurrentTime() while YouTube fetches the new timestamp
    const seekGuardRef = useRef<{ fromSec: number; targetSec: number; expiresAt: number } | null>(null);

    const isSeekSettled = (
      rawT: number,
      guard: { fromSec: number; targetSec: number; expiresAt: number },
      now: number
    ): boolean => {
      if (now >= guard.expiresAt) return true;
      const seekDist = Math.abs(guard.targetSec - guard.fromSec);
      if (seekDist < 0.25) return true;
      // Adaptive tolerance so short 1-bar backward loops never release early on stale pre-seek frames
      const tol = Math.min(0.65, Math.max(0.28, seekDist * 0.32));
      if (Math.abs(rawT - guard.targetSec) <= tol) return true;
      if (
        guard.targetSec < guard.fromSec &&
        rawT < guard.targetSec &&
        guard.targetSec - rawT <= 1.25
      ) {
        return true;
      }
      return false;
    };

    const onPlayStateRef = useRef(onYtPlayStateChange);
    onPlayStateRef.current = onYtPlayStateChange;
    const onTimeSyncRef = useRef(onYtTimeSync);
    onTimeSyncRef.current = onYtTimeSync;
    const audioModeRef = useRef(audioSourceMode);
    audioModeRef.current = audioSourceMode;
    const playbackRateRef = useRef(playbackRate);
    playbackRateRef.current = playbackRate;
    const initialSeekSecRef = useRef(initialSeekSec);
    initialSeekSecRef.current = initialSeekSec;
    const isPlayingPropRef = useRef(isPlaying);
    isPlayingPropRef.current = isPlaying;

    const [dockedWidth, setDockedWidth] = useState<number>(getInitialDockedWidth);
    const dockedWidthRef = useRef(dockedWidth);
    dockedWidthRef.current = dockedWidth;

    const [shouldRender, setShouldRender] = useState<boolean>(
      (open || backgroundKeepAlive) && !!videoId
    );
    const [animOpen, setAnimOpen] = useState<boolean>(open && !!videoId);

    useEffect(() => {
      if (open && videoId) {
        setShouldRender(true);
        let raf2 = 0;
        const raf1 = requestAnimationFrame(() => {
          raf2 = requestAnimationFrame(() => {
            setAnimOpen(true);
          });
        });
        return () => {
          cancelAnimationFrame(raf1);
          if (raf2) cancelAnimationFrame(raf2);
        };
      } else if (backgroundKeepAlive && videoId) {
        setShouldRender(true);
        setAnimOpen(false);
      } else {
        setAnimOpen(false);
        const timer = window.setTimeout(() => {
          setShouldRender(false);
        }, 300);
        return () => window.clearTimeout(timer);
      }
    }, [open, backgroundKeepAlive, videoId]);
    const [resizing, setResizing] = useState(false);

    const [ytVolume, setYtVolume] = useState(85);
    const [ytManualMuted, setYtManualMuted] = useState(false);
    const [ytCurSec, setYtCurSec] = useState(0);
    const [ytDurSec, setYtDurSec] = useState(0);
    const [embedError, setEmbedError] = useState<number | null>(null);

    const ytVolumeRef = useRef(ytVolume);
    ytVolumeRef.current = ytVolume;
    const ytManualMutedRef = useRef(ytManualMuted);
    ytManualMutedRef.current = ytManualMuted;
    const lastObservedYtSecRef = useRef<number>(-1);

    // Keep docked width within responsive bounds on browser resize
    useEffect(() => {
      const onResize = () => {
        const maxW = getResponsiveMaxWidth();
        setDockedWidth((prev) => Math.max(MIN_DOCKED_WIDTH, Math.min(maxW, prev)));
      };
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);

    useEffect(() => {
      if (resizing || !open) return;
      try {
        window.localStorage.setItem(DOCKED_WIDTH_STORAGE_KEY, String(dockedWidth));
      } catch {
        // ignore
      }
    }, [resizing, open, dockedWidth]);

    const applyAudioStateToPlayer = useCallback(
      (player: YTPlayerInstance, mode: AudioSourceMode, vol: number, manualMute: boolean) => {
        try {
          if (mode === 'piano' || manualMute) {
            player.mute();
          } else {
            player.unMute();
            player.setVolume(Math.max(0, Math.min(100, Math.round(vol))));
          }
        } catch {
          // ignore
        }
      },
      []
    );

    useImperativeHandle(
      ref,
      () => ({
        play: () => {
          suppressEchoUntilRef.current = performance.now() + 260;
          if (readyRef.current && playerRef.current) {
            try {
              playerRef.current.playVideo();
            } catch {
              // ignore
            }
          } else {
            pendingPlayRef.current = true;
          }
        },
        pause: () => {
          suppressEchoUntilRef.current = performance.now() + 260;
          clockAnchorRef.current = null;
          if (readyRef.current && playerRef.current) {
            try {
              playerRef.current.pauseVideo();
            } catch {
              // ignore
            }
          } else {
            pendingPlayRef.current = false;
          }
        },
        seekToSeconds: (sec: number) => {
          const clamped = Math.max(0, sec);
          const now = performance.now();
          let prevRawSec = clockAnchorRef.current?.ytSec ?? clamped;
          if (readyRef.current && playerRef.current) {
            try {
              const cur = playerRef.current.getCurrentTime();
              if (Number.isFinite(cur)) prevRawSec = cur;
            } catch {
              // ignore
            }
          }
          setYtCurSec(clamped);
          lastObservedYtSecRef.current = clamped;
          clockAnchorRef.current = { ytSec: clamped, perfMs: now, lastRawSec: clamped };
          seekGuardRef.current = { fromSec: prevRawSec, targetSec: clamped, expiresAt: now + 1600 };
          if (readyRef.current && playerRef.current) {
            try {
              playerRef.current.seekTo(clamped, true);
            } catch {
              // ignore
            }
          } else {
            pendingSeekRef.current = clamped;
          }
        },
        getCurrentTimeSec: () => {
          if (!readyRef.current || !playerRef.current) return null;
          try {
            return playerRef.current.getCurrentTime();
          } catch {
            return null;
          }
        },
        isVideoPlaying: () => {
          if (!readyRef.current || !playerRef.current) return false;
          try {
            const st = playerRef.current.getPlayerState();
            return st === 1 || st === 3;
          } catch {
            return false;
          }
        },
        isReady: () => readyRef.current,
      }),
      []
    );

    // Mount / switch YT.Player cleanly
    useEffect(() => {
      if (!shouldRender || !videoId) {
        readyRef.current = false;
        currentVideoIdRef.current = null;
        lastObservedYtSecRef.current = -1;
        if (playerRef.current) {
          try {
            playerRef.current.destroy();
          } catch {
            // ignore
          }
          playerRef.current = null;
        }
        setEmbedError(null);
        return;
      }

      if (!open && !backgroundKeepAlive && playerRef.current && readyRef.current) {
        try {
          playerRef.current.pauseVideo();
        } catch {
          // ignore
        }
        return;
      }
      if (!open && !backgroundKeepAlive) return;

      // Already ready -> switch videoId seamlessly
      if (readyRef.current && playerRef.current && currentVideoIdRef.current !== videoId) {
        currentVideoIdRef.current = videoId;
        lastObservedYtSecRef.current = -1;
        setEmbedError(null);
        suppressEchoUntilRef.current = performance.now() + 400;
        try {
          const startAt = Math.max(0, initialSeekSecRef.current);
          if (isPlayingPropRef.current) {
            playerRef.current.loadVideoById(videoId, startAt);
          } else {
            playerRef.current.cueVideoById(videoId, startAt);
          }
          applyAudioStateToPlayer(
            playerRef.current,
            audioModeRef.current,
            ytVolumeRef.current,
            ytManualMutedRef.current
          );
        } catch {
          // ignore
        }
        return;
      }

      if (playerRef.current) return;

      let cancelled = false;
      setEmbedError(null);

      void loadYoutubeIframeApi()
        .then((YT) => {
          if (cancelled || !mountHostRef.current) return;
          mountHostRef.current.innerHTML = '';
          const inner = document.createElement('div');
          mountHostRef.current.appendChild(inner);

          currentVideoIdRef.current = videoId;
          const player = new YT.Player(inner, {
            videoId,
            width: '100%',
            height: '100%',
            playerVars: {
              autoplay: 0,
              controls: 1,
              rel: 0,
              modestbranding: 1,
              playsinline: 1,
              enablejsapi: 1,
              origin: window.location.origin,
            },
            events: {
              onReady: (ev) => {
                if (cancelled) return;
                readyRef.current = true;
                const p = ev.target;
                try {
                  setYtDurSec(p.getDuration() || 0);
                  p.setPlaybackRate(playbackRateRef.current);
                  applyAudioStateToPlayer(
                    p,
                    audioModeRef.current,
                    ytVolumeRef.current,
                    ytManualMutedRef.current
                  );
                  const startSec =
                    pendingSeekRef.current !== null
                      ? pendingSeekRef.current
                      : Math.max(0, initialSeekSecRef.current);
                  pendingSeekRef.current = null;
                  if (startSec > 0.05) {
                    p.seekTo(startSec, true);
                  }
                  const shouldPlay =
                    pendingPlayRef.current !== null
                      ? pendingPlayRef.current
                      : isPlayingPropRef.current;
                  pendingPlayRef.current = null;
                  if (shouldPlay) {
                    suppressEchoUntilRef.current = performance.now() + 300;
                    p.playVideo();
                  } else {
                    p.pauseVideo();
                  }
                } catch {
                  // ignore
                }
              },
              onStateChange: (ev) => {
                if (cancelled) return;
                const st = ev.data;
                try {
                  const d = ev.target.getDuration();
                  if (d > 0) setYtDurSec(d);
                } catch {
                  // ignore
                }
                const now = performance.now();

                if (st === YT.PlayerState.PLAYING) {
                  const cur = ev.target.getCurrentTime();
                  if (Number.isFinite(cur)) {
                    const guard = seekGuardRef.current;
                    const guardStillPending =
                      guard !== null && !isSeekSettled(cur, guard, now);
                    if (!guardStillPending) {
                      const prevObserved = lastObservedYtSecRef.current;
                      const isExternalUserScrub =
                        guard === null &&
                        prevObserved >= 0 &&
                        Math.abs(cur - prevObserved) > 0.45 &&
                        (typeof document === 'undefined' || !document.hidden);
                      seekGuardRef.current = null;
                      clockAnchorRef.current = { ytSec: cur, perfMs: now, lastRawSec: cur };
                      lastObservedYtSecRef.current = cur;
                      setYtCurSec(cur);
                      if (audioModeRef.current !== 'piano' || isExternalUserScrub) {
                        onTimeSyncRef.current(cur, true);
                      }
                    }
                  }
                  onPlayStateRef.current(true);
                } else if (
                  st === YT.PlayerState.PAUSED ||
                  st === YT.PlayerState.ENDED ||
                  st === YT.PlayerState.BUFFERING
                ) {
                  clockAnchorRef.current = null;
                  // In 'piano' mode YouTube is muted: Chrome auto-pauses muted videos in background tabs,
                  // and brief video buffering must never interrupt the app's own master piano clock.
                  const ignoreInPianoMode =
                    audioModeRef.current === 'piano' &&
                    (st === YT.PlayerState.BUFFERING ||
                      (typeof document !== 'undefined' &&
                        document.hidden &&
                        st === YT.PlayerState.PAUSED));
                  if (
                    !ignoreInPianoMode &&
                    (st === YT.PlayerState.BUFFERING || now >= suppressEchoUntilRef.current)
                  ) {
                    onPlayStateRef.current(false);
                  }
                }
              },
              onError: (ev) => {
                if (cancelled) return;
                setEmbedError(ev.data);
              },
            },
          });
          playerRef.current = player;
        })
        .catch(() => {
          if (!cancelled) setEmbedError(-1);
        });

      return () => {
        cancelled = true;
      };
    }, [shouldRender, open, backgroundKeepAlive, videoId, applyAudioStateToPlayer]);

    useEffect(() => {
      return () => {
        readyRef.current = false;
        if (playerRef.current) {
          try {
            playerRef.current.destroy();
          } catch {
            // ignore
          }
          playerRef.current = null;
        }
      };
    }, []);

    useEffect(() => {
      if (readyRef.current && playerRef.current) {
        applyAudioStateToPlayer(playerRef.current, audioSourceMode, ytVolume, ytManualMuted);
      }
    }, [audioSourceMode, ytVolume, ytManualMuted, applyAudioStateToPlayer]);

    useEffect(() => {
      if (readyRef.current && playerRef.current) {
        try {
          playerRef.current.setPlaybackRate(playbackRate);
        } catch {
          // ignore
        }
      }
    }, [playbackRate]);

    // Anchored 60fps Master Clock Sync loop from YouTube -> MidiPlayer + UI clock
    useEffect(() => {
      if ((!open && !backgroundKeepAlive) || !videoId) return;
      let rafId = 0;
      let lastUiUpdate = 0;
      let lastPausedRaw = -1;

      const loop = (now: number) => {
        const p = playerRef.current;
        if (readyRef.current && p) {
          try {
            const st = p.getPlayerState();
            const rawT = p.getCurrentTime();
            if (Number.isFinite(rawT)) {
              const guard = seekGuardRef.current;
              if (guard) {
                if (isSeekSettled(rawT, guard, now)) {
                  seekGuardRef.current = null;
                  clockAnchorRef.current = { ytSec: rawT, perfMs: now, lastRawSec: rawT };
                  lastObservedYtSecRef.current = rawT;
                  lastPausedRaw = rawT;
                  if (st === 1 && audioModeRef.current !== 'piano') {
                    onTimeSyncRef.current(rawT, true);
                  }
                } else {
                  rafId = requestAnimationFrame(loop);
                  return;
                }
              }

              if (st === 1) {
                lastPausedRaw = rawT;
                const anchor = clockAnchorRef.current;
                let predictedSec = rawT;
                let forceJump = false;

                if (!anchor) {
                  const prevObs = lastObservedYtSecRef.current;
                  if (
                    prevObs >= 0 &&
                    Math.abs(rawT - prevObs) > 0.45 &&
                    (typeof document === 'undefined' || !document.hidden)
                  ) {
                    forceJump = true;
                  }
                  clockAnchorRef.current = { ytSec: rawT, perfMs: now, lastRawSec: rawT };
                  predictedSec = rawT;
                } else {
                  const elapsedSec = Math.max(0, (now - anchor.perfMs) / 1000);
                  const projected = anchor.ytSec + elapsedSec * playbackRateRef.current;

                  if (Math.abs(rawT - anchor.lastRawSec) > 0.001) {
                    const err = rawT - projected;
                    if (Math.abs(err) > 0.4) {
                      predictedSec = rawT;
                      forceJump = true;
                    } else {
                      predictedSec = projected + err * 0.45;
                    }
                    clockAnchorRef.current = { ytSec: predictedSec, perfMs: now, lastRawSec: rawT };
                  } else {
                    predictedSec = projected;
                  }
                }

                lastObservedYtSecRef.current = predictedSec;
                if (audioModeRef.current !== 'piano' || forceJump) {
                  onTimeSyncRef.current(predictedSec, forceJump);
                }

                if (now - lastUiUpdate >= 200) {
                  lastUiUpdate = now;
                  setYtCurSec(predictedSec);
                  const d = p.getDuration();
                  if (d > 0) setYtDurSec(d);
                }
              } else {
                clockAnchorRef.current = null;
                const prevRef = lastPausedRaw >= 0 ? lastPausedRaw : lastObservedYtSecRef.current;
                if (
                  (st === 2 || st === 3 || st === 5) &&
                  prevRef >= 0 &&
                  Math.abs(rawT - prevRef) > (st === 3 ? 0.35 : 0.14) &&
                  (typeof document === 'undefined' || !document.hidden)
                ) {
                  onTimeSyncRef.current(rawT, true);
                }
                lastPausedRaw = rawT;
                lastObservedYtSecRef.current = rawT;

                if (now - lastUiUpdate >= 200) {
                  lastUiUpdate = now;
                  setYtCurSec(rawT);
                  const d = p.getDuration();
                  if (d > 0) setYtDurSec(d);
                }
              }
            }
          } catch {
            // ignore
          }
        }
        rafId = requestAnimationFrame(loop);
      };

      rafId = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(rafId);
    }, [open, backgroundKeepAlive, videoId]);

    // Optional right-edge splitter drag so user can fine-tune docked width if desired
    const startEdgeResize = (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const startClientX = e.clientX;
      const startW = dockedWidthRef.current;
      setResizing(true);

      const onMove = (ev: PointerEvent) => {
        const maxW = getResponsiveMaxWidth();
        const nextW = Math.max(
          MIN_DOCKED_WIDTH,
          Math.min(maxW, Math.round(startW + (ev.clientX - startClientX)))
        );
        setDockedWidth(nextW);
      };

      const onUp = () => {
        setResizing(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    if (!shouldRender || !videoId) return null;

    const showFullTime = dockedWidth >= 470;
    const showVolSlider = dockedWidth >= 500;

    return (
      <div
        style={{
          width: animOpen ? `${dockedWidth}px` : '0px',
          opacity: animOpen ? 1 : 0,
          transform: animOpen ? 'translate3d(0, 0, 0) scale(1)' : 'translate3d(-16px, 0, 0) scale(0.97)',
          transformOrigin: 'left center',
          transition: resizing
            ? 'none'
            : 'width 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out, transform 320ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="relative shrink-0 overflow-hidden bg-[#0c0c0f] select-none"
      >
        <div
          style={{ width: `${dockedWidth}px` }}
          className="relative flex h-full items-stretch bg-[#0c0c0f]"
        >
        {/* Main Docked YouTube Studio Column (flush full height matching white sheet music paper) */}
        <div className="flex min-w-0 flex-1 flex-col bg-[#101014]">
          {/* Framed 16:9 Video Stage — clean dark margin & rounded bevel so video never clashes with white paper */}
          <div className="flex min-h-0 flex-1 flex-col bg-[#0e0e12] px-2.5 pt-2 pb-1.5">
            <div className="relative min-h-0 flex-1 w-full overflow-hidden rounded-lg bg-black ring-1 ring-white/[0.09] shadow-[0_4px_16px_rgba(0,0,0,0.45)]">
              <div ref={mountHostRef} className="absolute inset-0 h-full w-full" />

              {/* Pointer shield while dragging right resize border */}
              {resizing && <div className="absolute inset-0 z-20 cursor-col-resize bg-transparent" />}

              {/* Embed disabled fallback (Error 101 / 150) */}
              {embedError !== null && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-zinc-950/95 p-4 text-center">
                  <p className="text-xs font-medium text-zinc-200">
                    {embedError === 101 || embedError === 150
                      ? 'Video owner disabled embedding'
                      : 'Failed to load YouTube video'}
                  </p>
                  <div className="flex items-center gap-2">
                    <a
                      href={`https://www.youtube.com/watch?v=${videoId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-white/20"
                    >
                      <ArrowSquareOut size={14} weight="regular" />
                      Open in YouTube
                    </a>
                    <button
                      type="button"
                      onClick={() => onChangeAudioSourceMode('piano')}
                      className="rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white"
                    >
                      Use System Piano
                    </button>
                  </div>
                </div>
              )}

            </div>
          </div>

          {/* Enlarged, Crisp Bottom Control Bar (52px) — Obsidian & Ivory Atelier */}
          <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] bg-[#121216] px-2.5">
            {/* Clear 3-Mode Audio Switcher */}
            <div className="flex shrink-0 items-center rounded-lg border border-white/[0.06] bg-[#0B0B0D]/80 p-1 text-[13px]">
              <button
                type="button"
                onClick={() => onChangeAudioSourceMode('youtube')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  audioSourceMode === 'youtube'
                    ? 'bg-[#E5484D]/22 text-[#FBE8E9] ring-1 ring-[#E5484D]/50'
                    : 'text-[#8A8883] hover:text-[#EFECE6]'
                }`}
                title="Mute system piano and listen to YouTube audio only (synced to notes)"
              >
                YT Audio
              </button>
              <button
                type="button"
                onClick={() => onChangeAudioSourceMode('both')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  audioSourceMode === 'both'
                    ? 'bg-[#EFECE6] text-[#0B0B0D]'
                    : 'text-[#8A8883] hover:text-[#EFECE6]'
                }`}
                title="Play YouTube audio together with system piano"
              >
                Both
              </button>
              <button
                type="button"
                onClick={() => onChangeAudioSourceMode('piano')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  audioSourceMode === 'piano'
                    ? 'bg-[#EFECE6] text-[#0B0B0D]'
                    : 'text-[#8A8883] hover:text-[#EFECE6]'
                }`}
                title="Mute YouTube and listen to system piano only"
              >
                Piano
              </button>
            </div>

            {/* Enlarged Transport + Time + Volume */}
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSkipSeconds(-10)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#9A9892] transition hover:bg-white/[0.07] hover:text-[#EFECE6]"
                title="Back 10s"
              >
                <ArrowCounterClockwise size={16} weight="regular" />
              </button>

              <button
                type="button"
                onClick={onTogglePlayPause}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EFECE6] text-[#0B0B0D] shadow-[0_2px_10px_rgba(0,0,0,0.45)] transition hover:bg-white active:scale-95"
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              >
                {isPlaying ? (
                  <Pause size={16} weight="fill" />
                ) : (
                  <Play size={16} weight="fill" className="ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onSkipSeconds(10)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#9A9892] transition hover:bg-white/[0.07] hover:text-[#EFECE6]"
                title="Forward 10s"
              >
                <ArrowClockwise size={16} weight="regular" />
              </button>

              <span className="shrink-0 pl-0.5 font-mono text-[12.5px] font-medium tabular-nums text-[#C8C5BE]">
                {formatSec(ytCurSec)}
                {showFullTime && ytDurSec > 0 ? (
                  <span className="text-[#6A6863]">/{formatSec(ytDurSec)}</span>
                ) : (
                  ''
                )}
              </span>

              {audioSourceMode !== 'piano' && (
                <div className="flex shrink-0 items-center gap-1.5 pl-0.5">
                  <button
                    type="button"
                    onClick={() => setYtManualMuted((m) => !m)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#9A9892] transition hover:bg-white/[0.07] hover:text-[#EFECE6]"
                    title={ytManualMuted ? 'Unmute YouTube' : 'Mute YouTube'}
                  >
                    {ytManualMuted || ytVolume === 0 ? (
                      <SpeakerSlash size={16} weight="regular" className="text-[#5A5854]" />
                    ) : (
                      <SpeakerHigh size={16} weight="regular" />
                    )}
                  </button>
                  {showVolSlider && (
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={ytManualMuted ? 0 : ytVolume}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        setYtVolume(next);
                        if (next > 0 && ytManualMuted) setYtManualMuted(false);
                      }}
                      className="minimal-slider-light w-14"
                      title={`YouTube Volume ${ytVolume}%`}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Sculpted Vertical Studio Splitter Spine (draggable to resize, double-click resets to exact 16:9) */}
        <div
          onPointerDown={startEdgeResize}
          onDoubleClick={() => setDockedWidth(Math.min(getResponsiveMaxWidth(), IDEAL_16_9_DOCKED_WIDTH))}
          className={`group flex w-2.5 shrink-0 cursor-col-resize items-center justify-center border-l border-white/[0.06] bg-[#0b0b0f] transition-colors ${
            resizing ? 'bg-zinc-800/90' : 'hover:bg-zinc-900'
          }`}
          title="Drag to resize YouTube width (double-click to reset 16:9)"
        >
          <div
            className={`w-[3px] rounded-full transition-all duration-200 ${
              resizing
                ? 'h-16 bg-zinc-200 shadow-[0_0_8px_rgba(255,255,255,0.35)]'
                : 'h-10 bg-zinc-700/80 group-hover:h-14 group-hover:bg-zinc-300'
            }`}
          />
        </div>
        </div>
      </div>
    );
  }
);

FloatingYoutubePlayer.displayName = 'FloatingYoutubePlayer';
