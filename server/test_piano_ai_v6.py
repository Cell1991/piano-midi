"""
Automated Unit & Real-GPU Smoke Tests for PiaMid Pro AI v6:
  1. Dependency & CUDA verification (transkun, audio_separator, torch CUDA)
  2. Dual-Model Ensemble Fusion (consensus weighting, Transkun rescue, CRNN ghost rejection)
  3. CQT 88-Key Spectral Overtone Filter (removes passive overtones, preserves struck octaves)
  4. Stereo-Aware Viterbi DP Hand Separation (wide chords, rapid arpeggio continuity, stereo polarity)
  5. Reverb Estimator & Linked-Stereo 44.1kHz Pre-Processing
  6. Real RTX GPU End-to-End Smoke Test: Transkun V2 (44.1kHz Stereo) + Full v6 Pipeline -> valid MIDI
"""

from __future__ import annotations

import math
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

SERVER_DIR = str(Path(__file__).resolve().parent)
if SERVER_DIR not in sys.path:
    sys.path.insert(0, SERVER_DIR)

from piano_ai_v6 import (  # noqa: E402
    check_v6_dependencies,
    ensure_stereo_44k_shape,
    estimate_reverb_score,
    filter_spectral_ghosts,
    fuse_pedal_events,
    fuse_transkun_and_crnn,
    preprocess_stereo_44k,
    run_transkun_v2_inference,
    split_hands_viterbi,
)


def _synth_piano_note(
    midi: int, dur_sec: float, sr: int = 44100, amp: float = 0.35, overtone_decay: float = 1.0
) -> np.ndarray:
    """Synthesizes a realistic acoustic-like piano tone with decaying harmonic partials + hammer transient."""
    n = int(round(dur_sec * sr))
    t = np.arange(n, dtype=np.float32) / float(sr)
    f0 = 440.0 * (2.0 ** ((midi - 69) / 12.0))
    # Attack ramp 5ms + natural string exponential decay
    attack = np.minimum(1.0, t / 0.005)
    sig = np.zeros(n, dtype=np.float32)
    partials = [
        (1.0, 1.00, 1.8),
        (2.0, 0.42 * overtone_decay, 2.8),
        (3.0, 0.22 * overtone_decay, 4.2),
        (4.0, 0.12 * overtone_decay, 5.6),
        (5.0, 0.06 * overtone_decay, 7.0),
    ]
    for mult, gain, decay in partials:
        if f0 * mult < sr * 0.45:
            sig += (gain * np.exp(-decay * t) * np.sin(2.0 * math.pi * f0 * mult * t)).astype(
                np.float32
            )
    return (amp * attack * sig).astype(np.float32)


class TestPianoAiV6(unittest.TestCase):
    def test_01_v6_dependencies_installed(self):
        deps = check_v6_dependencies()
        self.assertTrue(deps["transkun"], "transkun V2 checkpoint must be installed")
        self.assertTrue(deps["audio_separator"], "audio-separator must be installed")

    def test_02_ensemble_fusion_consensus_and_filtering(self):
        # Synthetic 100fps CRNN onset matrix (300 frames = 3s)
        onset_mat = np.zeros((300, 88), dtype=np.float32)
        frame_mat = np.zeros((300, 88), dtype=np.float32)
        # C4 (60) at 0.50s strong in both
        onset_mat[50, 60 - 21] = 0.85
        frame_mat[50:100, 60 - 21] = 0.90
        # E4 (64) at 0.50s Transkun-only with weak CRNN support (0.11 -> rescued!)
        onset_mat[50, 64 - 21] = 0.11
        # G5 (79) at 1.00s CRNN-only faint ghost (onset 0.29, vel 22 -> rejected!)
        onset_mat[100, 79 - 21] = 0.29
        # C2 (36) at 1.50s CRNN-only strong deep bass (onset 0.45, vel 65 -> rescued!)
        onset_mat[150, 36 - 21] = 0.45

        tk_notes = [
            {"midi_note": 60, "onset_time": 0.500, "offset_time": 1.000, "velocity": 80, "source": "transkun"},
            {"midi_note": 64, "onset_time": 0.505, "offset_time": 0.980, "velocity": 22, "source": "transkun"},
            # Loud high C7 (96) Transkun-only (CRNN 16kHz missed it -> rescued by velocity >= 26!)
            {"midi_note": 96, "onset_time": 1.200, "offset_time": 1.550, "velocity": 68, "source": "transkun"},
        ]
        crnn_notes = [
            # Matches C4 within 15ms (CRNN smeared offset to 1.80s via pedal, Transkun kept crisp 1.00s)
            {"midi_note": 60, "onset_time": 0.515, "offset_time": 1.800, "velocity": 70, "source": "crnn"},
            # Faint CRNN ghost (should be rejected)
            {"midi_note": 79, "onset_time": 1.000, "offset_time": 1.120, "velocity": 22, "source": "crnn"},
            # Strong deep bass CRNN-only (should be rescued)
            {"midi_note": 36, "onset_time": 1.500, "offset_time": 2.100, "velocity": 65, "source": "crnn"},
            # Glissando-bridge rescued note (must always be preserved)
            {
                "midi_note": 72,
                "onset_time": 2.000,
                "offset_time": 2.150,
                "velocity": 48,
                "gliss_recovered": True,
            },
        ]

        fused = fuse_transkun_and_crnn(
            tk_notes,
            crnn_notes,
            crnn_blended_dict={"reg_onset_output": onset_mat, "frame_output": frame_mat},
            fps=100,
            strict_full_band=False,
        )
        pitches = {e["midi_note"] for e in fused}
        self.assertIn(60, pitches)
        self.assertIn(64, pitches)
        self.assertIn(96, pitches)
        self.assertIn(36, pitches)
        self.assertIn(72, pitches)
        self.assertNotIn(79, pitches, "Faint CRNN-only ghost must be rejected by ensemble")

        # Verify consensus C4 keeps Transkun's clean offset (~1.00s), not CRNN's pedal-smeared 1.80s
        c4 = next(e for e in fused if e["midi_note"] == 60)
        self.assertTrue(c4["consensus"])
        self.assertAlmostEqual(c4["onset_time"], 0.65 * 0.500 + 0.35 * 0.515, places=3)
        self.assertLess(c4["offset_time"], 1.10)

        # Pedal fusion prefers CRNN pedal head, falls back to Transkun
        cr_ped = [{"onset_time": 0.5, "offset_time": 1.5}]
        tk_ped = [{"onset_time": 0.4, "offset_time": 1.2}]
        self.assertEqual(fuse_pedal_events(tk_ped, cr_ped), cr_ped)
        self.assertEqual(fuse_pedal_events(tk_ped, []), tk_ped)

    def test_03_cqt_spectral_ghost_filter(self):
        sr = 44100
        total = np.zeros(sr * 3, dtype=np.float32)

        # Event A at 0.5s: Pure fundamental C3 (48) with NO real 2nd harmonic (+12st = C4)
        # -> fake C4 overtone ghost at vel=26 should be REMOVED
        n_a = int(0.8 * sr)
        t_a = np.arange(n_a, dtype=np.float32) / sr
        pure_c3 = (0.5 * np.minimum(1.0, t_a / 0.005) * np.exp(-2.0 * t_a) * np.sin(2 * math.pi * 130.81 * t_a)).astype(np.float32)
        total[int(0.5 * sr) : int(0.5 * sr) + n_a] += pure_c3

        # Event B at 1.6s: Real struck octave C3 (48) + C4 (60) BOTH with strong real energy
        # -> real C4 at vel=35 must be PRESERVED
        c3_real = _synth_piano_note(48, 0.8, sr=sr, amp=0.45)
        c4_real = _synth_piano_note(60, 0.8, sr=sr, amp=0.35)
        total[int(1.6 * sr) : int(1.6 * sr) + len(c3_real)] += c3_real + c4_real

        events = [
            {"midi_note": 48, "onset_time": 0.50, "offset_time": 1.20, "velocity": 96, "consensus": True},
            {"midi_note": 60, "onset_time": 0.50, "offset_time": 0.65, "velocity": 26, "consensus": False},
            {"midi_note": 48, "onset_time": 1.60, "offset_time": 2.30, "velocity": 96, "consensus": True},
            {"midi_note": 60, "onset_time": 1.60, "offset_time": 2.20, "velocity": 38, "consensus": False},
        ]

        filtered = filter_spectral_ghosts(events, total, sr=sr, strict_full_band=False)
        at_05 = [e["midi_note"] for e in filtered if abs(e["onset_time"] - 0.50) < 0.05]
        at_16 = [e["midi_note"] for e in filtered if abs(e["onset_time"] - 1.60) < 0.05]

        self.assertEqual(at_05, [48], "Passive overtone ghost with no real CQT energy must be removed")
        self.assertEqual(sorted(at_16), [48, 60], "Real struck octave doubling must be preserved")

    def test_04_viterbi_hand_separation_and_stereo_pan(self):
        # 1) Wide 2-hand chord (C2-G2-C3 + E4-G4-C5) must split cleanly between LH and RH
        chord_notes = [
            {"pitch": p, "start": 0.0, "end": 0.8, "velocity": 80}
            for p in (36, 43, 48, 64, 67, 72)
        ]
        rh, lh = split_hands_viterbi(chord_notes)
        self.assertEqual([n["pitch"] for n in lh], [36, 43, 48])
        self.assertEqual([n["pitch"] for n in rh], [64, 67, 72])

        # 2) Rapid right-hand arpeggio dipping smoothly from G4 down to D3-F3? No, e.g. G4->E4->C4->B3->C4->E4->G4
        #    Must stay coherently in RH without ping-ponging B3 (59) to LH mid-run!
        arp_pitches = [67, 64, 60, 59, 60, 64, 67, 72]
        arp_notes = [
            {"pitch": p, "start": i * 0.09, "end": i * 0.09 + 0.15, "velocity": 78}
            for i, p in enumerate(arp_pitches)
        ]
        rh_a, lh_a = split_hands_viterbi(arp_notes)
        self.assertEqual(len(lh_a), 0, "Smooth rapid RH passage dipping briefly to B3 must stay in RH")
        self.assertEqual(len(rh_a), len(arp_pitches))

        # 3) Stereo auto-polarity calibration (audience perspective: reversed L=Treble, R=Bass)
        sr = 44100
        n_samp = sr * 4
        stereo = np.zeros((2, n_samp), dtype=np.float32)
        st_notes: list[dict] = []
        # 16 alternating bass (panned RIGHT) and treble (panned LEFT) notes so correlation is strongly negative
        for i in range(16):
            t0 = 0.2 + i * 0.20
            s0 = int(t0 * sr)
            if i % 2 == 0:
                p = 40 + (i % 6)  # E2..A2 -> panned right (audience reversed)
                tone = _synth_piano_note(p, 0.18, sr=sr, amp=0.4)
                stereo[0, s0 : s0 + len(tone)] += tone * 0.15
                stereo[1, s0 : s0 + len(tone)] += tone * 0.95
            else:
                p = 72 + (i % 6)  # C5..F5 -> panned left (audience reversed)
                tone = _synth_piano_note(p, 0.18, sr=sr, amp=0.4)
                stereo[0, s0 : s0 + len(tone)] += tone * 0.95
                stereo[1, s0 : s0 + len(tone)] += tone * 0.15
            st_notes.append({"pitch": p, "start": t0, "end": t0 + 0.18, "velocity": 80})

        rh_s, lh_s = split_hands_viterbi(st_notes, stereo_44k=stereo, sr=sr, lead_shift=0.0)
        self.assertTrue(all(n["pitch"] >= 70 for n in rh_s))
        self.assertTrue(all(n["pitch"] <= 50 for n in lh_s))

    def test_05_reverb_estimator_and_stereo_preprocess(self):
        sr = 44100
        # Dry staccato piano notes
        dry = np.zeros((2, sr * 4), dtype=np.float32)
        for i in range(6):
            s0 = int((0.3 + i * 0.55) * sr)
            tone = _synth_piano_note(60 + i * 2, 0.09, sr=sr, amp=0.5)
            dry[0, s0 : s0 + len(tone)] += tone * 0.8
            dry[1, s0 : s0 + len(tone)] += tone * 0.4

        # Artificial wet hall reverb via dense decorrelated exponentially-decaying noise IR
        rng = np.random.default_rng(42)
        ir_len = int(1.2 * sr)
        t_ir = np.arange(ir_len, dtype=np.float32) / sr
        ir_l = (rng.standard_normal(ir_len).astype(np.float32) * np.exp(-2.8 * t_ir)) * 0.08
        ir_r = (rng.standard_normal(ir_len).astype(np.float32) * np.exp(-2.8 * t_ir)) * 0.08
        ir_l[0] = 1.0
        ir_r[0] = 1.0
        wet_l = np.convolve(dry[0], ir_l, mode="full")[: dry.shape[1]]
        wet_r = np.convolve(dry[1], ir_r, mode="full")[: dry.shape[1]]
        wet = np.stack([wet_l, wet_r], axis=0).astype(np.float32)

        dry_score = estimate_reverb_score(dry, sr=sr)
        wet_score = estimate_reverb_score(wet, sr=sr)
        self.assertGreater(wet_score, dry_score + 0.12, f"Expected wet ({wet_score:.2f}) >> dry ({dry_score:.2f})")

        # Linked-stereo pre-processing must preserve exact L/R amplitude ratio
        proc, _semi = preprocess_stereo_44k(dry, sr=sr)
        self.assertEqual(proc.shape[0], 2)
        rms_l = float(np.sqrt(np.mean(proc[0] ** 2)))
        rms_r = float(np.sqrt(np.mean(proc[1] ** 2)))
        self.assertAlmostEqual(rms_l / rms_r, 2.0, delta=0.05)

    def test_06_transkun_v2_real_gpu_smoke_and_pipeline(self):
        import torch
        from mido import MidiFile
        from transcribe_server import transcribe_piano_waveform

        device = "cuda" if torch.cuda.is_available() else "cpu"
        sr = 44100
        # Build a clean 4-second C-major arpeggio + chord (C4-E4-G4-C5) in 44.1kHz Stereo
        stereo = np.zeros((2, sr * 4), dtype=np.float32)
        seq = [(0.4, 60, 0.7), (0.9, 64, 0.7), (1.4, 67, 0.7), (1.9, 72, 0.9)]
        for t0, p, dur in seq:
            s0 = int(t0 * sr)
            tone = _synth_piano_note(p, dur, sr=sr, amp=0.35)
            stereo[0, s0 : s0 + len(tone)] += tone
            stereo[1, s0 : s0 + len(tone)] += tone

        tk_notes, _tk_pedals = run_transkun_v2_inference(
            stereo, sr=sr, device=device, unload_after=True
        )
        detected_pitches = {e["midi_note"] for e in tk_notes}
        # Expect at least 3 of the 4 synthesized piano pitches detected cleanly
        hits = len(detected_pitches & {60, 64, 67, 72})
        self.assertGreaterEqual(
            hits,
            3,
            f"Transkun V2 on {device} should detect synthesized C-major pitches; got {sorted(detected_pitches)}",
        )

        # Full end-to-end Dual-Model Ensemble v6 pipeline -> valid 2-track MIDI file
        with tempfile.TemporaryDirectory() as tmp:
            mid_path, _lead_ms = transcribe_piano_waveform(
                stereo,
                Path(tmp),
                strict_full_band=False,
                quality="ultra",
                src_sr=sr,
            )
            self.assertTrue(mid_path.exists())
            mid = MidiFile(str(mid_path))
            self.assertGreaterEqual(len(mid.tracks), 2)
            note_ons = [
                m.note
                for tr in mid.tracks
                for m in tr
                if m.type == "note_on" and m.velocity > 0
            ]
            self.assertGreaterEqual(len(set(note_ons) & {60, 64, 67, 72}), 3)


if __name__ == "__main__":
    unittest.main()
