import React, { useEffect, useRef } from 'react';
import { MidiEngine } from '../engine/MidiEngine';
import { MidiPlayer } from '../engine/MidiPlayer';
import { isBlackKey, midiNoteToName } from '../engine/ChordDetector';
import {
  SongVelocityStats,
  calibrateSongVelocity,
  computeSongVelocityStats,
  velocityToIntensity,
} from '../engine/DynamicsEngine';
import { getNoteToKeyLabelMap } from '../engine/keyboardMap';
import { KEY_RANGES, ParsedMidiFile, VisualizerSettings } from '../types/midi';

interface VisualizerCanvasProps {
  midiEngine: MidiEngine;
  midiPlayer: MidiPlayer;
  settings: VisualizerSettings;
  song: ParsedMidiFile | null;
  onUnlockAudio: () => void;
  keyboardPlayEnabled?: boolean;
  keyboardOctaveShift?: number;
  compact?: boolean;
}

interface BarSlot {
  active: boolean;
  note: number;
  velocity: number;
  startTime: number;
  endTime: number; // 0 while key is still held
  isBlack: boolean;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface RingSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface KeyRect {
  note: number;
  x: number;
  w: number;
  h: number;
  isBlack: boolean;
}

const MAX_BARS = 512;
const MAX_PARTICLES = 600;
const MAX_RINGS = 64;

export const VisualizerCanvas: React.FC<VisualizerCanvasProps> = React.memo(({
  midiEngine,
  midiPlayer,
  settings,
  song,
  onUnlockAudio,
  keyboardPlayEnabled = false,
  keyboardOctaveShift = 0,
  compact = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const settingsRef = useRef(settings);
  const songRef = useRef(song);
  const songVelStatsRef = useRef<SongVelocityStats | null>(null);
  const maxNoteDurMsRef = useRef(4000);
  const keyLabelMapRef = useRef<Map<number, string> | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    songRef.current = song;
    songVelStatsRef.current = song ? computeSongVelocityStats(song.notes) : null;
    if (song && song.notes.length > 0) {
      let maxDur = 0;
      for (let i = 0; i < song.notes.length; i++) {
        if (song.notes[i].durationMs > maxDur) maxDur = song.notes[i].durationMs;
      }
      maxNoteDurMsRef.current = Math.max(500, maxDur);
    } else {
      maxNoteDurMsRef.current = 4000;
    }
  }, [song]);

  useEffect(() => {
    keyLabelMapRef.current = keyboardPlayEnabled
      ? getNoteToKeyLabelMap(keyboardOctaveShift)
      : null;
  }, [keyboardPlayEnabled, keyboardOctaveShift]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    // Pre-allocated zero-GC object pools
    const bars: BarSlot[] = Array.from({ length: MAX_BARS }, () => ({
      active: false,
      note: 0,
      velocity: 0,
      startTime: 0,
      endTime: 0,
      isBlack: false,
    }));
    const activeBarByNote = new Int16Array(128).fill(-1);
    let barCursor = 0;

    const particles: ParticleSlot[] = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 2,
      color: '#22d3ee',
    }));
    let particleCursor = 0;

    const rings: RingSlot[] = Array.from({ length: MAX_RINGS }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 2,
      maxRadius: 60,
      life: 0,
      maxLife: 0.45,
      color: '#e5d5b5',
    }));
    let ringCursor = 0;

    // Physical concert-grand soundboard resonance & per-key impact physics (zero GC)
    const keyImpact = new Float32Array(128);
    let boardEnergy = 0; // Heavy ff/fff chord & bass impact energy driving damped micro-tremor
    let horizonBloom = 0; // Warm acoustic energy bloom radiating along keyboard horizon
    let sustainAnim = 0; // Smooth 0..1 damper-rail lift animation for Sustain Pedal (CC64)
    let tremorPhase = 0;

    let keyRects: KeyRect[] = [];
    const keyRectByNote = new Map<number, KeyRect>();

    const computeLayout = (width: number, height: number) => {
      const range = KEY_RANGES[settingsRef.current.keyRange];
      const kbHeight = compact
        ? Math.max(58, Math.min(96, height * 0.23))
        : Math.max(105, Math.min(185, height * 0.22));
      const kbTop = height - kbHeight;

      let whiteCount = 0;
      for (let n = range.min; n <= range.max; n++) {
        if (!isBlackKey(n)) whiteCount++;
      }

      const whiteW = width / Math.max(1, whiteCount);
      const blackW = whiteW * 0.62;
      const blackH = kbHeight * 0.63;

      const rects: KeyRect[] = [];
      keyRectByNote.clear();

      let wIdx = 0;
      for (let n = range.min; n <= range.max; n++) {
        if (!isBlackKey(n)) {
          const rect: KeyRect = {
            note: n,
            x: wIdx * whiteW,
            w: whiteW,
            h: kbHeight,
            isBlack: false,
          };
          rects.push(rect);
          keyRectByNote.set(n, rect);
          wIdx++;
        }
      }

      wIdx = 0;
      for (let n = range.min; n <= range.max; n++) {
        if (!isBlackKey(n)) {
          wIdx++;
        } else {
          const rect: KeyRect = {
            note: n,
            x: wIdx * whiteW - blackW * 0.5,
            w: blackW,
            h: blackH,
            isBlack: true,
          };
          rects.push(rect);
          keyRectByNote.set(n, rect);
        }
      }

      keyRects = rects;
      return { kbHeight, kbTop, whiteW };
    };

    const spawnParticles = (note: number, velocity: number, kbTop: number) => {
      const fx = settingsRef.current.effectStyle;
      const rect = keyRectByNote.get(note);
      if (!rect) return;
      const theme = settingsRef.current.customTheme;
      const intensity = velocityToIntensity(velocity);
      const color =
        fx === 'prism'
          ? `hsl(${(note * 29) % 360}, 85%, 68%)`
          : rect.isBlack
            ? theme.noteBlackKey
            : theme.notePrimary;
      const cx = rect.x + rect.w * 0.5;

      // Per-key tactile strike impulse & acoustic soundboard tremor accumulation
      keyImpact[note] = Math.max(keyImpact[note], 0.18 + intensity * 0.82);
      horizonBloom = Math.min(1.25, horizonBloom + intensity * (note <= 55 ? 0.34 : 0.16));

      if (velocity >= 88) {
        const heavyNorm = Math.pow((velocity - 84) / 43, 1.75);
        const bassWeight = note <= 52 ? 1.65 : note <= 64 ? 1.15 : 0.65;
        boardEnergy = Math.min(1.45, boardEnergy + heavyNorm * bassWeight * 0.42);
      }

      // Expanding acoustic shockwave ring:
      // - Laser/Prism: scales smoothly from gentle ripple (mp) to huge shockwave (fff)
      // - Minimal/Aurora/Sparks: stays completely tranquil on soft playing, unleashes resonant ring on heavy ff/fff slams!
      const shouldSpawnRing =
        ((fx === 'laser' || fx === 'prism') && velocity >= 44) || velocity >= 100;
      if (shouldSpawnRing) {
        const ring = rings[ringCursor];
        ringCursor = (ringCursor + 1) % MAX_RINGS;
        const bassBoost = note <= 55 ? 1.35 : 1.0;
        ring.active = true;
        ring.x = cx;
        ring.y = kbTop - 2;
        ring.radius = 3;
        ring.maxRadius = (24 + intensity * 74) * bassBoost;
        ring.life = 0;
        ring.maxLife = 0.34 + intensity * 0.24;
        ring.color = velocity >= 112 ? '#ffffff' : color;
      }

      if (!settingsRef.current.particlesEnabled && fx !== 'sparks') return;
      // Whisper-soft ppp (vel < 34) spawns only 0-1 drifting dust speck; fff slams erupt with energetic sparks!
      const count =
        velocity < 34
          ? Math.random() < 0.45
            ? 1
            : 0
          : (fx === 'sparks' ? 4 : 1) + Math.floor(intensity * (fx === 'sparks' ? 18 : 13));

      for (let i = 0; i < count; i++) {
        const slot = particles[particleCursor];
        particleCursor = (particleCursor + 1) % MAX_PARTICLES;
        slot.active = true;
        slot.x = cx + (Math.random() - 0.5) * rect.w * (0.65 + intensity * 0.45);
        slot.y = kbTop - 2;
        const spreadVx = (fx === 'sparks' ? 155 : 110) * (0.35 + intensity * 1.05);
        const launchVy = (fx === 'sparks' ? 95 : 50) + intensity * 210;
        slot.vx = (Math.random() - 0.5) * spreadVx;
        slot.vy = -launchVy * (0.45 + Math.random() * 0.75);
        slot.life = 0;
        slot.maxLife = (0.3 + intensity * 0.45) + Math.random() * 0.35;
        slot.size = (1.1 + intensity * 2.1) + Math.random() * (0.8 + intensity * 1.4);
        slot.color = velocity >= 114 && i % 3 === 0 ? '#ffffff' : color;
      }
    };

    let layoutState = { kbHeight: 150, kbTop: 400, whiteW: 20 };

    const handleResize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      layoutState = computeLayout(w, h);
    };

    handleResize();
    const ro = new ResizeObserver(handleResize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    // Subscribe directly to MidiEngine (zero React state in hot path)
    const unsubOn = midiEngine.onNoteOn((note, velocity, timestamp, source) => {
      // During .mid file playback, player notes already fall down from the top;
      // only live user input (midi / keyboard / pointer) shoots upward bars.
      if (source === 'player') {
        spawnParticles(note, velocity, layoutState.kbTop);
        return;
      }

      // Close previous bar on same note if still open
      const prevIdx = activeBarByNote[note];
      if (prevIdx !== -1 && bars[prevIdx].active && bars[prevIdx].endTime === 0) {
        bars[prevIdx].endTime = timestamp;
      }

      // Allocate next bar slot
      for (let attempt = 0; attempt < MAX_BARS; attempt++) {
        const idx = (barCursor + attempt) % MAX_BARS;
        if (!bars[idx].active) {
          bars[idx].active = true;
          bars[idx].note = note;
          bars[idx].velocity = velocity;
          bars[idx].startTime = timestamp;
          bars[idx].endTime = 0;
          bars[idx].isBlack = isBlackKey(note);
          activeBarByNote[note] = idx;
          barCursor = (idx + 1) % MAX_BARS;
          break;
        }
      }

      spawnParticles(note, velocity, layoutState.kbTop);
    });

    const unsubOff = midiEngine.onNoteOff((note, timestamp) => {
      const idx = activeBarByNote[note];
      if (idx !== -1 && bars[idx].active && bars[idx].endTime === 0) {
        bars[idx].endTime = timestamp;
      }
      activeBarByNote[note] = -1;
    });

    // Pointer interaction on piano keys (supports mouse & touch glissando)
    let pointerNote: number | null = null;
    let isPointerDown = false;

    const hitTestKey = (clientX: number, clientY: number): number | null => {
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      if (y < layoutState.kbTop) return null;

      // Check black keys first (on top)
      for (let i = keyRects.length - 1; i >= 0; i--) {
        const k = keyRects[i];
        if (!k.isBlack) continue;
        if (x >= k.x && x <= k.x + k.w && y >= layoutState.kbTop && y <= layoutState.kbTop + k.h) {
          return k.note;
        }
      }
      // Check white keys
      for (let i = 0; i < keyRects.length; i++) {
        const k = keyRects[i];
        if (k.isBlack) continue;
        if (x >= k.x && x <= k.x + k.w && y >= layoutState.kbTop && y <= layoutState.kbTop + k.h) {
          return k.note;
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      onUnlockAudio();
      isPointerDown = true;
      canvas.setPointerCapture(e.pointerId);
      const note = hitTestKey(e.clientX, e.clientY);
      if (note !== null) {
        pointerNote = note;
        midiEngine.triggerNoteOn(note, 100, performance.now(), 'pointer');
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isPointerDown) return;
      const note = hitTestKey(e.clientX, e.clientY);
      if (note !== pointerNote) {
        const now = performance.now();
        if (pointerNote !== null) {
          midiEngine.triggerNoteOff(pointerNote, now, 'pointer');
        }
        pointerNote = note;
        if (note !== null) {
          midiEngine.triggerNoteOn(note, 100, now, 'pointer');
        }
      }
    };

    const onPointerUp = () => {
      isPointerDown = false;
      if (pointerNote !== null) {
        midiEngine.triggerNoteOff(pointerNote, performance.now(), 'pointer');
        pointerNote = null;
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    // Main 60-240fps Render Loop
    let rafId = 0;
    let lastFrameTime = performance.now();
    let lastKeyRange = settingsRef.current.keyRange;
    let cachedBgGrad: CanvasGradient | null = null;
    let cachedBgKey = '';

    const drawRoundedRect = (
      x: number,
      y: number,
      w: number,
      h: number,
      r: number
    ) => {
      const radius = Math.min(r, w * 0.5, h * 0.5);
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
    };

    const render = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;

      const s = settingsRef.current;
      if (s.keyRange !== lastKeyRange) {
        lastKeyRange = s.keyRange;
        const parent = canvas.parentElement;
        if (parent) {
          layoutState = computeLayout(parent.clientWidth, parent.clientHeight);
        }
      }

      // Advance MIDI File Player
      midiPlayer.tick(now);

      // Step physical concert-grand soundboard resonance & per-key impact physics
      const boardDecay = Math.exp(-dtSec * 10.2);
      boardEnergy *= boardDecay;
      if (boardEnergy < 0.004) boardEnergy = 0;

      horizonBloom *= Math.exp(-dtSec * 5.8);
      if (horizonBloom < 0.004) horizonBloom = 0;

      const keyDecay = Math.exp(-dtSec * 12.0);
      for (let n = 0; n < 128; n++) {
        if (keyImpact[n] > 0.003) {
          keyImpact[n] *= keyDecay;
        } else {
          keyImpact[n] = 0;
        }
      }

      let shakeX = 0;
      let shakeY = 0;
      if (boardEnergy > 0.05) {
        tremorPhase += dtSec * 46;
        const amp = Math.min(4.2, Math.pow(boardEnergy - 0.05, 1.35) * 3.1);
        shakeX = Math.sin(tremorPhase * 1.17) * amp * 0.52;
        shakeY = Math.cos(tremorPhase) * amp;
      }

      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const { kbTop } = layoutState;
      const theme = s.customTheme;

      // 1. Background (cached gradient — overscanned cleanly during heavy soundboard tremor)
      if (theme.transparentBg) {
        ctx.clearRect(0, 0, width, height);
      } else {
        const bgKey = `${kbTop}|${theme.background}|${theme.backgroundSecondary}`;
        if (!cachedBgGrad || cachedBgKey !== bgKey) {
          cachedBgGrad = ctx.createLinearGradient(0, 0, 0, kbTop);
          cachedBgGrad.addColorStop(0, theme.background);
          cachedBgGrad.addColorStop(1, theme.backgroundSecondary);
          cachedBgKey = bgKey;
        }
        ctx.fillStyle = cachedBgGrad;
        ctx.fillRect(0, 0, width, height);
      }

      // Apply damped soundboard vibration strictly on heavy ff/fff impacts (0px when soft!)
      ctx.save();
      if (shakeX !== 0 || shakeY !== 0) {
        ctx.translate(shakeX, shakeY);
      }

      // 2. Vertical Octave Grid Lines
      if (s.showGridLines && !theme.transparentBg) {
        ctx.strokeStyle = theme.gridColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const k of keyRects) {
          if (!k.isBlack && k.note % 12 === 0) {
            ctx.moveTo(k.x, 0);
            ctx.lineTo(k.x, kbTop);
          }
        }
        ctx.stroke();
      }

      // 2.25 Acoustic Soundboard Low-Horizon Pressure Bloom (surges softly on loud chords, invisible on ppp)
      if (!theme.transparentBg && horizonBloom > 0.025 && s.glowIntensity > 0) {
        const bloomH = Math.min(180, kbTop * 0.42) * (0.45 + Math.min(1, horizonBloom) * 0.65);
        const bloomGrad = ctx.createLinearGradient(0, kbTop - bloomH, 0, kbTop);
        bloomGrad.addColorStop(0, 'rgba(0,0,0,0)');
        bloomGrad.addColorStop(1, theme.glowColor);
        ctx.save();
        ctx.globalAlpha = Math.min(0.24, horizonBloom * 0.16);
        ctx.fillStyle = bloomGrad;
        ctx.fillRect(-8, kbTop - bloomH, width + 16, bloomH);
        ctx.restore();
      }

      // 2.5 Refined Key-Horizon Light Sheen (for 'aurora' or 'prism' FX — velocity-sensitive!)
      const fx = s.effectStyle;
      if (fx === 'aurora' || fx === 'prism') {
        for (let i = 0; i < keyRects.length; i++) {
          const k = keyRects[i];
          const vel = midiEngine.keyVelocities[k.note];
          if (vel === 0) continue;
          const vInt = velocityToIntensity(vel);
          const beamH = Math.min(200, kbTop * (0.14 + vInt * 0.34));
          const beamColor =
            fx === 'prism'
              ? `hsla(${(k.note * 29) % 360}, 80%, 65%, ${0.12 + vInt * 0.28})`
              : theme.glowColor;
          ctx.save();
          ctx.globalAlpha = fx === 'aurora' ? 0.05 + vInt * 0.24 : 0.35 + vInt * 0.65;
          const beamGrad = ctx.createLinearGradient(0, kbTop - beamH, 0, kbTop);
          beamGrad.addColorStop(0, 'rgba(0,0,0,0)');
          beamGrad.addColorStop(1, beamColor);
          ctx.fillStyle = beamGrad;
          ctx.fillRect(k.x + 1, kbTop - beamH, Math.max(2, k.w - 2), beamH);
          ctx.restore();
        }
      }

      // 3. Upcoming Practice Notes (from .mid file falling toward keyboard — true ppp..fff visual expression)
      const activeSong = songRef.current;
      const songVelStats = songVelStatsRef.current;
      if (activeSong && activeSong.notes.length > 0) {
        const songTime = midiPlayer.getCurrentTimeMs();
        const lookAheadMs = (kbTop / s.barSpeedPxPerSec) * 1000;
        const notes = activeSong.notes;
        const searchStartMs = songTime - maxNoteDurMsRef.current - 120;

        let lo = 0;
        let hi = notes.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (notes[mid].startTimeMs < searchStartMs) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }

        for (let i = lo; i < notes.length; i++) {
          const n = notes[i];
          if (n.startTimeMs + n.durationMs < songTime - 100) continue;
          if (n.startTimeMs > songTime + lookAheadMs) break;

          const rect = keyRectByNote.get(n.note);
          if (!rect) continue;

          const bottomY = kbTop - ((n.startTimeMs - songTime) / 1000) * s.barSpeedPxPerSec;
          const barH = Math.max(8, (n.durationMs / 1000) * s.barSpeedPxPerSec);
          const topY = bottomY - barH;

          const clampedTop = Math.max(0, topY);
          const clampedBottom = Math.min(kbTop, bottomY);
          if (clampedBottom <= clampedTop) continue;

          const isHittingNow = songTime >= n.startTimeMs && songTime <= n.startTimeMs + n.durationMs;
          const isBlack = isBlackKey(n.note);

          const effVel = calibrateSongVelocity(n.velocity, songVelStats);
          const intensity = velocityToIntensity(effVel);
          const isWhisper = effVel < 42;
          const isThunder = effVel >= 100;

          // Whisper notes look gossamer & slender; heavy ff/fff notes look bold, luminous & full-bodied!
          const dynAlpha = s.showVelocityOpacity
            ? isHittingNow
              ? 0.36 + intensity * 0.64
              : 0.22 + intensity * 0.72
            : isHittingNow
              ? 0.96
              : 0.84;

          const widthInset = s.showVelocityOpacity
            ? isWhisper
              ? 1.25
              : isThunder && isHittingNow
                ? -0.7
                : 0
            : 0;
          const basePad = isBlack ? 1 : 2;
          const barX = rect.x + basePad + widthInset;
          const barW = Math.max(3, rect.w - (basePad + widthInset) * 2);
          const clampedBarH = clampedBottom - clampedTop;

          ctx.save();
          ctx.globalAlpha = dynAlpha;

          const grad = ctx.createLinearGradient(0, clampedTop, 0, clampedBottom);
          if (isBlack) {
            grad.addColorStop(0, theme.noteSecondary);
            grad.addColorStop(isThunder && isHittingNow ? 0.72 : 1, theme.noteBlackKey);
            if (isThunder && isHittingNow) grad.addColorStop(1, '#ffffff');
          } else {
            grad.addColorStop(0, theme.noteSecondary);
            grad.addColorStop(isThunder && isHittingNow ? 0.72 : 1, theme.notePrimary);
            if (isThunder && isHittingNow) grad.addColorStop(1, '#ffffff');
          }

          // Fast GPU-friendly outer halo scaled strongly by velocity (whisper = none, fff = blazing!)
          if (s.glowIntensity > 0 && ((isHittingNow && intensity > 0.22) || (isThunder && !isWhisper))) {
            const glowWeight = isHittingNow ? 0.25 + intensity * 1.15 : intensity * 0.45;
            const pad = Math.min(9, s.glowIntensity * 0.28 * glowWeight);
            ctx.globalAlpha = Math.min(0.42, 0.08 + intensity * 0.32);
            ctx.fillStyle = theme.glowColor;
            drawRoundedRect(barX - pad, clampedTop - pad, barW + pad * 2, clampedBarH + pad * 2, s.barRadius + pad);
            ctx.fill();
            ctx.globalAlpha = dynAlpha;
          }

          ctx.fillStyle = grad;
          drawRoundedRect(barX, clampedTop, barW, clampedBarH, s.barRadius);
          ctx.fill();

          // Velocity-expressive rim + bright impact cap
          const rimAlpha = isHittingNow
            ? 0.18 + intensity * 0.76
            : 0.08 + intensity * 0.26;
          ctx.strokeStyle = `rgba(255, 255, 255, ${rimAlpha.toFixed(2)})`;
          ctx.lineWidth = isThunder && isHittingNow ? 1.5 : 1;
          ctx.stroke();

          if (isHittingNow && intensity > 0.16) {
            const capH = isThunder ? 4.5 : 2.5;
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.28 + intensity * 0.72).toFixed(2)})`;
            ctx.fillRect(barX + 1, clampedBottom - capH, Math.max(2, barW - 2), capH);
          }
          ctx.restore();
        }
      }

      // 4. Live Rising Note Bars (shooting upward from pressed keys — full ppp..fff expression!)
      const speed = s.barSpeedPxPerSec;
      for (let i = 0; i < MAX_BARS; i++) {
        const b = bars[i];
        if (!b.active) continue;

        const rect = keyRectByNote.get(b.note);
        if (!rect) {
          b.active = false;
          continue;
        }

        const ageSec = (now - b.startTime) / 1000;
        const releaseSec = b.endTime > 0 ? (now - b.endTime) / 1000 : 0;

        const topDist = ageSec * speed;
        const bottomDist = b.endTime > 0 ? releaseSec * speed : 0;

        const yTop = kbTop - topDist;
        const yBottom = kbTop - bottomDist;

        if (yBottom < -20) {
          b.active = false;
          continue;
        }

        const clampedTop = Math.max(-10, yTop);
        const clampedBottom = Math.min(kbTop, yBottom);
        const barH = clampedBottom - clampedTop;
        if (barH <= 0.5) continue;

        const isHeld = b.endTime === 0;
        const intensity = velocityToIntensity(b.velocity);
        const isWhisper = b.velocity < 42;
        const isThunder = b.velocity >= 100;

        const velAlpha = s.showVelocityOpacity
          ? 0.22 + intensity * 0.78
          : 0.94;
        const barAlpha = isHeld ? Math.min(1, velAlpha + 0.14) : velAlpha * 0.76;

        ctx.save();
        ctx.globalAlpha = barAlpha;

        const widthInset = s.showVelocityOpacity
          ? isWhisper
            ? 1.25
            : isThunder && isHeld
              ? -0.7
              : 0
          : 0;
        const basePad = rect.isBlack ? 1 : 2;
        const barX = rect.x + basePad + widthInset;
        const barW = Math.max(3, rect.w - (basePad + widthInset) * 2);

        let heldGrad: CanvasGradient | null = null;
        if (isHeld) {
          heldGrad = ctx.createLinearGradient(0, clampedTop, 0, clampedBottom);
          heldGrad.addColorStop(0, b.isBlack ? theme.noteBlackKey : theme.notePrimary);
          if (intensity > 0.35) {
            heldGrad.addColorStop(Math.max(0.58, 0.92 - intensity * 0.3), b.isBlack ? theme.noteBlackKey : theme.notePrimary);
            heldGrad.addColorStop(1, '#ffffff');
          } else {
            heldGrad.addColorStop(1, b.isBlack ? theme.noteBlackKey : theme.noteSecondary);
          }
        }

        if (s.glowIntensity > 0 && isHeld && intensity > 0.18) {
          const pad = Math.min(9, s.glowIntensity * (0.14 + intensity * 0.26));
          ctx.globalAlpha = 0.08 + intensity * 0.34;
          ctx.fillStyle = b.isBlack ? theme.noteBlackKey : theme.glowColor;
          drawRoundedRect(barX - pad, clampedTop - pad, barW + pad * 2, barH + pad * 2, s.barRadius + pad);
          ctx.fill();
          ctx.globalAlpha = barAlpha;
        }

        ctx.fillStyle = heldGrad ?? (b.isBlack ? theme.noteBlackKey : theme.notePrimary);

        drawRoundedRect(barX, clampedTop, barW, barH, s.barRadius);
        ctx.fill();

        // Velocity-sensitive rim
        const rimAlpha = isHeld
          ? 0.2 + intensity * 0.75
          : 0.08 + intensity * 0.22;
        ctx.strokeStyle = `rgba(255, 255, 255, ${rimAlpha.toFixed(2)})`;
        ctx.lineWidth = isThunder && isHeld ? 1.5 : 1;
        ctx.stroke();

        if (isHeld && intensity > 0.18) {
          const capH = isThunder ? 4.5 : 2.5;
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.3 + intensity * 0.7).toFixed(2)})`;
          ctx.fillRect(barX + 1, clampedBottom - capH, Math.max(2, barW - 2), capH);
        }

        ctx.restore();
      }

      // 5. Particles & Shockwave Rings
      for (let i = 0; i < MAX_RINGS; i++) {
        const rg = rings[i];
        if (!rg.active) continue;
        rg.life += dtSec;
        if (rg.life >= rg.maxLife) {
          rg.active = false;
          continue;
        }
        const t = rg.life / rg.maxLife;
        const r = rg.radius + (rg.maxRadius - rg.radius) * t;
        ctx.save();
        ctx.globalAlpha = (1 - t) * 0.65;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(rg.x, rg.y, r, r * 0.38, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      if (s.particlesEnabled || fx === 'sparks') {
        for (let i = 0; i < MAX_PARTICLES; i++) {
          const p = particles[i];
          if (!p.active) continue;
          p.life += dtSec;
          if (p.life >= p.maxLife) {
            p.active = false;
            continue;
          }
          p.x += p.vx * dtSec;
          p.y += p.vy * dtSec;
          p.vy += 120 * dtSec; // slight gravity

          const alpha = 1 - p.life / p.maxLife;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // 6. Keyboard Horizon Hairline / Dynamic Soundboard Resonance Wave & Sustain Damper Rail
      const sustainTarget = midiEngine.sustainPedal ? 1 : 0;
      const sustainLerp = Math.min(1, dtSec * (sustainTarget > sustainAnim ? 18 : 11));
      sustainAnim += (sustainTarget - sustainAnim) * sustainLerp;

      if (!theme.transparentBg && sustainAnim > 0.01 && !compact) {
        const railH = 16 * sustainAnim;
        const railGrad = ctx.createLinearGradient(0, kbTop - railH, 0, kbTop);
        railGrad.addColorStop(0, 'rgba(216, 163, 93, 0)');
        railGrad.addColorStop(0.7, 'rgba(216, 163, 93, 0.04)');
        railGrad.addColorStop(1, 'rgba(216, 163, 93, 0.14)');
        ctx.save();
        ctx.globalAlpha = sustainAnim;
        ctx.fillStyle = railGrad;
        ctx.fillRect(0, kbTop - railH, width, railH);

        // Whisper-thin champagne-gold damper-rail hairline
        ctx.fillStyle = '#D8A35D';
        ctx.globalAlpha = 0.42 * sustainAnim;
        ctx.fillRect(0, kbTop - 1, width, 1);

        // Minimalist atelier Sustain Pedal indicator floating cleanly above the horizon glow
        if (kbTop >= 56 && width >= 320) {
          const badgeW = 76;
          const badgeH = 26;
          const bx = width - badgeW - 20;
          const by = Math.max(12, kbTop - badgeH - 24) + (1 - sustainAnim) * 5;

          // Subtle ambient champagne halo behind badge
          const halo = ctx.createRadialGradient(
            bx + badgeW * 0.5,
            by + badgeH * 0.5,
            4,
            bx + badgeW * 0.5,
            by + badgeH * 0.5,
            badgeW * 0.72
          );
          halo.addColorStop(0, 'rgba(216, 163, 93, 0.12)');
          halo.addColorStop(1, 'rgba(216, 163, 93, 0)');
          ctx.globalAlpha = sustainAnim;
          ctx.fillStyle = halo;
          ctx.fillRect(bx - 16, by - 12, badgeW + 32, badgeH + 24);

          // Smoked obsidian glass plate
          ctx.globalAlpha = 0.94 * sustainAnim;
          ctx.fillStyle = 'rgba(13, 13, 17, 0.86)';
          drawRoundedRect(bx, by, badgeW, badgeH, 7);
          ctx.fill();

          // Hairline border + subtle top specular edge
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
          ctx.lineWidth = 0.75;
          ctx.stroke();
          ctx.fillStyle = 'rgba(245, 226, 194, 0.22)';
          ctx.fillRect(bx + 7, by + 0.5, badgeW - 14, 0.75);

          // Precision vector piano pedal silhouette (depressed brass lever)
          const px = bx + 12;
          const py = by + badgeH * 0.5;
          ctx.strokeStyle = '#E5B776';
          ctx.lineWidth = 1.5;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          // Pedal stem & depressed footplate
          ctx.moveTo(px, py - 2.5);
          ctx.lineTo(px + 6, py - 2.5);
          ctx.lineTo(px + 13, py + 2.5);
          ctx.lineTo(px + 17, py + 2.5);
          ctx.stroke();
          // Subtle base rail under pedal
          ctx.strokeStyle = 'rgba(229, 183, 118, 0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px + 1, py + 5);
          ctx.lineTo(px + 17, py + 5);
          ctx.stroke();

          // Hairline vertical divider
          ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
          ctx.fillRect(bx + 35, by + 6, 0.75, badgeH - 12);

          // Editorial "Ped." typography
          ctx.fillStyle = '#F3DEC0';
          ctx.font = 'italic 500 13px Newsreader, Georgia, serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText('Ped.', bx + 42, by + badgeH * 0.5 + 0.5);
        }
        ctx.restore();
      }

      ctx.save();
      if (fx === 'prism' || fx === 'laser' || boardEnergy > 0.08) {
        const waveAmp =
          fx === 'prism'
            ? 2.2 + boardEnergy * 3.0
            : fx === 'laser'
              ? 1.0 + boardEnergy * 2.6
              : boardEnergy * 2.8;
        ctx.strokeStyle = theme.glowColor;
        ctx.globalAlpha = Math.min(0.92, (fx === 'prism' || fx === 'laser' ? 0.45 : 0.25) + boardEnergy * 0.55);
        ctx.lineWidth = 1.2 + boardEnergy * 1.4;
        ctx.beginPath();
        const tSec = now * (0.005 + boardEnergy * 0.012);
        for (let px = 0; px <= width; px += 14) {
          const wave = Math.sin(px * 0.025 + tSec) * waveAmp;
          if (px === 0) ctx.moveTo(px, kbTop - 1.5 + wave);
          else ctx.lineTo(px, kbTop - 1.5 + wave);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = theme.glowColor;
        ctx.globalAlpha = 0.2 + horizonBloom * 0.35;
        ctx.fillRect(0, kbTop - 1, width, 1 + horizonBloom * 1.2);
      }
      ctx.restore();

      // 7. Piano Keyboard — White Keys first (true velocity depression & touch intensity!)
      for (let i = 0; i < keyRects.length; i++) {
        const k = keyRects[i];
        if (k.isBlack) continue;

        const vel = midiEngine.keyVelocities[k.note];
        const isSustained = midiEngine.sustainedNotes[k.note] === 1;
        const pressed = vel > 0;
        const vInt = pressed ? velocityToIntensity(vel) : 0;
        const impact = keyImpact[k.note];
        const dropY = pressed ? 0.5 + vInt * 2.2 : 0;

        ctx.save();
        // Always paint ivory base first so soft ppp presses blend delicately instead of glowing harshly
        ctx.fillStyle = theme.whiteKeyColor;
        ctx.fillRect(k.x + 0.5, kbTop + dropY, k.w - 1, k.h - dropY);

        if (pressed) {
          ctx.save();
          ctx.globalAlpha = 0.28 + vInt * 0.72;
          ctx.fillStyle = theme.whiteKeyPressed;
          if (s.glowIntensity > 0 && vInt > 0.22) {
            ctx.shadowColor = theme.glowColor;
            ctx.shadowBlur = s.glowIntensity * (0.35 + vInt * 1.05);
          }
          ctx.fillRect(k.x + 0.5, kbTop + dropY, k.w - 1, k.h - dropY);
          ctx.restore();

          // White-hot strike edge flash on heavy ff/fff hits
          if (impact > 0.32 && vel >= 88) {
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.85, impact * 0.75).toFixed(2)})`;
            ctx.fillRect(k.x + 1, kbTop + dropY, k.w - 2, 3 + impact * 3);
          }
        } else if (isSustained) {
          ctx.save();
          ctx.fillStyle = theme.notePrimary;
          ctx.globalAlpha = 0.35;
          ctx.fillRect(k.x + 0.5, kbTop, k.w - 1, k.h);
          ctx.restore();
        }

        // Key border & subtle 3D bottom lip (recesses on press proportional to force)
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(k.x + 0.5, kbTop + dropY, k.w - 1, k.h - dropY);

        if (!pressed) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
          ctx.fillRect(k.x + 0.5, kbTop + k.h - 6, k.w - 1, 6);
        } else {
          // Top recessed shadow shows physical downward key travel
          ctx.fillStyle = `rgba(0, 0, 0, ${(0.12 + vInt * 0.26).toFixed(2)})`;
          ctx.fillRect(k.x + 0.5, kbTop, k.w - 1, Math.max(1.5, dropY + 1));
        }

        // Note labels on C keys or pressed keys
        const hasNoteLabel = s.showNoteNames && (k.note % 12 === 0 || pressed);
        if (hasNoteLabel) {
          ctx.fillStyle = pressed ? '#0f172a' : '#64748b';
          ctx.font = `600 ${Math.max(9, Math.min(12, k.w * 0.42))}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(midiNoteToName(k.note), k.x + k.w * 0.5, kbTop + k.h - 12);
        }

        // Subtle computer keyboard shortcut label when keyboard mode is active
        const kbLabel = keyLabelMapRef.current?.get(k.note);
        if (kbLabel) {
          ctx.fillStyle = pressed ? '#0f172a' : 'rgba(71, 85, 105, 0.72)';
          ctx.font = `600 ${Math.max(8.5, Math.min(11, k.w * 0.4))}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(
            kbLabel,
            k.x + k.w * 0.5,
            hasNoteLabel ? kbTop + k.h - 27 : kbTop + k.h - 12
          );
        }
        ctx.restore();
      }

      // 8. Piano Keyboard — Black Keys on top (velocity depression & strike flash!)
      for (let i = 0; i < keyRects.length; i++) {
        const k = keyRects[i];
        if (!k.isBlack) continue;

        const vel = midiEngine.keyVelocities[k.note];
        const isSustained = midiEngine.sustainedNotes[k.note] === 1;
        const pressed = vel > 0;
        const vInt = pressed ? velocityToIntensity(vel) : 0;
        const impact = keyImpact[k.note];
        const dropY = pressed ? 0.4 + vInt * 1.6 : 0;

        ctx.save();
        ctx.fillStyle = theme.blackKeyColor;
        drawRoundedRect(k.x, kbTop + dropY, k.w, k.h - dropY * 0.4, 3);
        ctx.fill();

        if (pressed) {
          ctx.save();
          ctx.globalAlpha = 0.34 + vInt * 0.66;
          ctx.fillStyle = theme.blackKeyPressed;
          if (s.glowIntensity > 0 && vInt > 0.22) {
            ctx.shadowColor = theme.blackKeyPressed;
            ctx.shadowBlur = s.glowIntensity * (0.35 + vInt * 1.05);
          }
          drawRoundedRect(k.x, kbTop + dropY, k.w, k.h - dropY * 0.4, 3);
          ctx.fill();
          ctx.restore();

          if (impact > 0.32 && vel >= 88) {
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.8, impact * 0.7).toFixed(2)})`;
            ctx.fillRect(k.x + 1, kbTop + dropY, k.w - 2, 2.5 + impact * 2);
          }
        } else if (isSustained) {
          ctx.save();
          ctx.globalAlpha = 0.48;
          ctx.fillStyle = theme.noteBlackKey;
          drawRoundedRect(k.x, kbTop, k.w, k.h, 3);
          ctx.fill();
          ctx.restore();
        }

        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1;
        ctx.stroke();

        if (!pressed) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
          ctx.fillRect(k.x + 2, kbTop + 2, Math.max(1, k.w - 4), k.h - 10);
        }

        const kbBlackLabel = keyLabelMapRef.current?.get(k.note);
        if (kbBlackLabel) {
          ctx.fillStyle = pressed ? '#09090b' : 'rgba(212, 212, 216, 0.65)';
          ctx.font = `600 ${Math.max(8, Math.min(10.5, k.w * 0.55))}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(kbBlackLabel, k.x + k.w * 0.5, kbTop + k.h - 12);
        }

        ctx.restore();
      }

      // Restore soundboard micro-tremor transform
      ctx.restore();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      unsubOn();
      unsubOff();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [midiEngine, midiPlayer, onUnlockAudio, compact]);

  return (
    <canvas
      ref={canvasRef}
      className="block h-full w-full touch-none select-none cursor-pointer"
    />
  );
});
VisualizerCanvas.displayName = 'VisualizerCanvas';
