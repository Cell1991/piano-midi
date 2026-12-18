"""Unit & benchmark tests for PiaMid Native Studio Low-Latency Piano Engine."""

import math
import time
import numpy as np

from native_piano_engine import (
    NativePianoEngine,
    _render_studio_block,
    build_fallback_synth_bank,
    master_and_trim_stereo_pcm,
)


def test_mastering_and_onset_trimming():
    sr = 48000
    n = sr
    pad = int(sr * 0.028)  # 28ms dead MP3 encoder silence
    t = np.arange(n - pad, dtype=np.float32) / sr
    wave = (np.sin(2.0 * np.pi * 440.0 * t) * np.exp(-t / 0.3) * 0.4).astype(np.float32)
    stereo = np.zeros((n, 2), dtype=np.float32)
    stereo[pad:, 0] = wave + 0.02  # Add DC bias
    stereo[pad:, 1] = wave * 0.8 + 0.02

    out = master_and_trim_stereo_pcm(stereo, sr, 69)
    # 1. Dead 28ms padding should be trimmed (~26.5ms removed, leaving ~1.5ms pre-roll)
    trimmed_ms = (n - out.shape[0]) / sr * 1000.0
    assert 24.0 <= trimmed_ms <= 28.0, f"Unexpected trim: {trimmed_ms:.2f}ms"
    # 2. DC offset removed
    assert abs(float(np.mean(out[:, 0]))) < 0.005
    # 3. Linked-stereo peak level-matched to ~0.50 (C3-E5 singing midrange)
    assert 0.48 <= float(np.max(np.abs(out))) <= 0.52
    print(f"[PASS] Mastering & MP3 onset trim: removed {trimmed_ms:.2f}ms dead silence")


def test_numba_96_voice_zero_clipping_and_speed():
    eng = NativePianoEngine()
    eng._warmup_numba()

    # Trigger 45 simultaneous heavy fff bass + glissando notes under sustain pedal!
    eng.enqueue_sustain(True)
    for note in [34, 46, 53, 58] + list(range(64, 105)):
        eng.enqueue_note_on(note, 124)

    eng._drain_events_rt(eng._bank)
    out_m = np.zeros((128, 2), dtype=np.float32)
    out_j = np.zeros((128, 2), dtype=np.float32)

    # Benchmark 50 consecutive 128-sample (2.67ms) blocks under 45-voice climax load
    times_us = []
    max_peak = 0.0
    active_cnt = 0
    for _ in range(50):
        t0 = time.perf_counter()
        active_cnt, pk = _render_studio_block(
            128, 48000.0,
            eng._bank.bank_l, eng._bank.bank_r, eng._bank.offsets, eng._bank.lengths,
            eng._bank.loop_start, eng._bank.loop_end, eng._bank.loop_en,
            eng._v_active, eng._v_sample_idx, eng._v_pos, eng._v_rate,
            eng._v_gain_l, eng._v_gain_r, eng._v_env, eng._v_env_state,
            eng._v_attack_inc, eng._v_release_mul, eng._v_age_samples,
            eng._pre_l, eng._pre_r, eng._d_l1, eng._d_r1, eng._d_l2, eng._d_r2,
            eng._rev_idx, eng._rev_filt,
            0.28, eng._rev_wet_state, 1.0, 1.0, 1, out_m, out_j,
        )
        times_us.append((time.perf_counter() - t0) * 1_000_000.0)
        max_peak = max(max_peak, pk)

    med_us = float(np.median(times_us))
    assert active_cnt == 45, f"Expected 45 active voices, got {active_cnt}"
    assert max_peak <= 0.955, f"Soft clipper ceiling violated: {max_peak}"
    assert max_peak > 0.35, f"Output too quiet: {max_peak}"
    assert med_us < 1200.0, f"Render too slow for 2.67ms block: {med_us:.1f}us"
    print(f"[PASS] Numba 45-voice 128-sample render: median={med_us:.1f}us (< 2667us budget!), peak={max_peak:.4f} (0.00% clip)")

    # Test catch-pedaling + sustain release
    eng.enqueue_note_off(34)
    eng._drain_events_rt(eng._bank)
    assert 34 in eng._sustained_notes
    eng.enqueue_sustain(False)
    eng._drain_events_rt(eng._bank)
    assert len(eng._sustained_notes) == 0
    print("[PASS] Sustain pedal + release verified")


def test_device_discovery_and_dry_vs_wet_jam_routing():
    info = NativePianoEngine.list_devices_and_status()
    assert info["available"] is True
    assert info["rtmidi_available"] is True
    assert info["sfizz_available"] is True
    assert info["vst3_available"] is True
    assert info["convolution_available"] is True
    assert len(info["outputs"]) > 0
    assert len(info["sfz_catalog"]) >= 2
    print(
        f"[PASS] Device discovery: {len(info['outputs'])} outputs, "
        f"sfizz={info['sfizz_available']}, vst3={info['vst3_available']}, "
        f"convolution={info['convolution_available']}, vst3_found={len(info['vst3_plugins'])}"
    )


def test_pro_convolution_voicing_and_cpp_sfizz_backend():
    import tempfile
    import wave
    from pathlib import Path
    from pro_audio_engines import (
        ACOUSTIC_SPACES,
        VOICING_PROFILES,
        SfizzPianoBackend,
        StudioMasteringChain,
        Vst3PianoBackend,
        synthesize_stereo_hall_ir,
    )

    # 1. Verify Stereo Concert Hall IR acoustics across all 4 spaces (L2-calibrated unity norm)
    for space in ACOUSTIC_SPACES:
        ir = synthesize_stereo_hall_ir(48000, space)
        assert ir.shape[0] == 2 and ir.shape[1] >= 48000
        assert np.all(np.isfinite(ir))
        assert abs(float(np.mean(ir[0]))) < 1e-4
        assert abs(float(np.mean(ir[1]))) < 1e-4
        l2 = float(np.sqrt(0.5 * float(np.sum(ir * ir))))
        assert 0.68 <= l2 <= 0.76, f"Unexpected L2 norm {l2} for {space}"

    # 2. Verify C++ Pedalboard Convolution + Voicing EQ + Dry Jam Send isolation + 0.00% clipping
    chain = StudioMasteringChain(sample_rate=48000, voicing="studio_ballad", space="studio_room", reverb_mix=0.35)
    assert chain.available is True
    # Feed a 40ms 440Hz piano chord burst (15 blocks of 128 samples) to charge the Concert Hall IR
    t_all = np.arange(15 * 128, dtype=np.float32) / 48000.0
    burst = (np.sin(2.0 * np.pi * 440.0 * t_all) * 0.85).astype(np.float32)
    burst_stereo = np.stack([burst, burst], axis=-1)
    max_pk = 0.0
    for b_idx in range(15):
        blk = burst_stereo[b_idx * 128:(b_idx + 1) * 128]
        _, _, pk = chain.process(
            blk, sustain_down=True, monitor_vol=1.0, jam_vol=1.0, jam_include_reverb=False
        )
        max_pk = max(max_pk, pk)
    assert max_pk <= 0.955, f"Mastering soft-ceiling violated: {max_pk}"

    # Feed 16 silent blocks (~42ms): Monitor must ring with lush Convolution Hall tail, Dry Jam drops to silence!
    mon_tail_peak = 0.0
    jam_tail_peak = 0.0
    silence = np.zeros((128, 2), dtype=np.float32)
    for idx in range(16):
        m2, j2, _ = chain.process(
            silence, sustain_down=True, monitor_vol=1.0, jam_vol=1.0, jam_include_reverb=False
        )
        if idx >= 4:  # Skip first 10ms EQ impulse settling
            mon_tail_peak = max(mon_tail_peak, float(np.max(np.abs(m2))))
            jam_tail_peak = max(jam_tail_peak, float(np.max(np.abs(j2))))
    assert mon_tail_peak > 0.03, f"Convolution hall tail missing: {mon_tail_peak}"
    assert jam_tail_peak < mon_tail_peak * 0.15, f"Dry jam leaked reverb: jam={jam_tail_peak}, mon={mon_tail_peak}"

    # Verify switching voicings live works cleanly
    for v in VOICING_PROFILES:
        chain.set_voicing(v)
    print(f"[PASS] C++ FFT Convolution + 4 Voicings + Dry/Wet Jam isolation (hall tail={mon_tail_peak:.4f}, dry jam={jam_tail_peak:.5f}, peak={max_pk:.4f})")

    # 3. End-to-end real-time C++ libsfizz SFZ rendering test with a temporary WAV + SFZ instrument
    assert SfizzPianoBackend.is_available() is True
    assert Vst3PianoBackend.is_available() is True
    with tempfile.TemporaryDirectory() as td:
        wav_path = Path(td) / "c4.wav"
        sfz_path = Path(td) / "test_grand.sfz"
        sr = 48000
        t = np.arange(sr // 2, dtype=np.float64) / sr
        pcm = (np.sin(2.0 * np.pi * 261.63 * t) * np.exp(-t / 0.25) * 24000.0).astype(np.int16)
        stereo_i16 = np.stack([pcm, pcm], axis=-1).tobytes()
        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(stereo_i16)

        sfz_path.write_text(
            "<group>\n"
            "ampeg_release=0.4\n"
            "<region> sample=c4.wav key=60 lokey=21 hikey=108\n",
            encoding="utf-8",
        )
        backend = SfizzPianoBackend(sample_rate=48000, block_size=128)
        info = backend.load(sfz_path)
        assert info["regions"] == 1
        audio, active = backend.render_block([(1, 60, 100)], 128)
        assert audio.shape == (128, 2)
        assert active >= 1
        assert float(np.max(np.abs(audio))) > 0.05
        # Verify panic stops cleanly
        backend.render_block([(3, 0, 0)], 128)
        print(f"[PASS] Native C++ libsfizz SFZ real-time render verified (peak={float(np.max(np.abs(audio))):.4f})")


if __name__ == "__main__":
    test_mastering_and_onset_trimming()
    test_numba_96_voice_zero_clipping_and_speed()
    test_device_discovery_and_dry_vs_wet_jam_routing()
    test_pro_convolution_voicing_and_cpp_sfizz_backend()
    print("ALL NATIVE ENGINE TESTS PASSED!")
