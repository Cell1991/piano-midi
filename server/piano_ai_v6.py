"""
PiaMid Pro AI v6 — SOTA Piano Separation, Dual-Model 44.1kHz Transcription Ensemble,
CQT Spectral Overtone Verification, and Stereo-Aware Viterbi DP Hand Separation.

Engineered for 8 GB VRAM GPUs (e.g. RTX 3070 Laptop) with stage-by-stage GPU memory
management and graceful automatic fallbacks at every layer.
"""

from __future__ import annotations

import gc
import logging
import math
import time
from pathlib import Path
from typing import Any, Callable, Literal

import numpy as np

# Dedicated persistent model cache directory for RoFormer checkpoints
ROFORMER_MODEL_DIR = Path.home() / ".piamid_models" / "audio_separator"

# SOTA RoFormer Checkpoints (audio-separator auto-downloads on first use)
BS_ROFORMER_VOCAL_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
DEREVERB_ROFORMER_MODEL = "dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt"

ProgressCallback = Callable[[int, str], None]


def release_gpu_memory() -> None:
    """Frees cached PyTorch CUDA blocks between heavy pipeline stages (safe for 8GB VRAM)."""
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.synchronize()
            torch.cuda.empty_cache()
    except Exception:
        pass


def check_v6_dependencies() -> dict[str, bool]:
    """Checks availability of v6 SOTA packages without loading weights."""
    has_transkun = False
    try:
        import moduleconf  # noqa: F401
        import transkun  # noqa: F401

        ckpt = Path(transkun.__file__).parent / "pretrained" / "2.0.pt"
        has_transkun = ckpt.exists()
    except Exception:
        has_transkun = False

    has_audio_separator = False
    try:
        from audio_separator.separator import Separator  # noqa: F401

        has_audio_separator = True
    except Exception:
        has_audio_separator = False

    return {
        "transkun": has_transkun,
        "audio_separator": has_audio_separator,
    }


def ensure_stereo_44k_shape(audio: np.ndarray) -> np.ndarray:
    """Normalizes any 1D/2D audio array to contiguous float32 shape (2, N)."""
    arr = np.nan_to_num(np.asarray(audio, dtype=np.float32), nan=0.0, posinf=0.0, neginf=0.0)
    if arr.ndim == 1:
        return np.ascontiguousarray(np.stack([arr, arr], axis=0), dtype=np.float32)
    if arr.ndim == 2:
        # Handle either (2, N) or (N, 2)
        if arr.shape[0] <= 2 and arr.shape[1] > 2:
            if arr.shape[0] == 1:
                return np.ascontiguousarray(np.vstack([arr, arr]), dtype=np.float32)
            return np.ascontiguousarray(arr[:2], dtype=np.float32)
        if arr.shape[1] <= 2:
            if arr.shape[1] == 1:
                mono = arr[:, 0]
                return np.ascontiguousarray(np.stack([mono, mono], axis=0), dtype=np.float32)
            return np.ascontiguousarray(arr[:, :2].T, dtype=np.float32)
    mono = arr.reshape(-1)
    return np.ascontiguousarray(np.stack([mono, mono], axis=0), dtype=np.float32)


def resample_stereo_to_mono_16k(stereo_44k: np.ndarray, src_sr: int = 44100) -> np.ndarray:
    """High-quality anti-aliased resample from Stereo 44.1kHz to Mono 16kHz float32."""
    st = ensure_stereo_44k_shape(stereo_44k)
    mono = (0.5 * (st[0] + st[1])).astype(np.float32, copy=False)
    if src_sr == 16000 or mono.size == 0:
        return mono
    try:
        import soxr

        return soxr.resample(mono, src_sr, 16000, quality="HQ").astype(np.float32, copy=False)
    except Exception:
        import torch
        import torchaudio

        t = torch.from_numpy(mono).unsqueeze(0)
        out = torchaudio.functional.resample(t, src_sr, 16000).squeeze(0).numpy()
        return out.astype(np.float32, copy=False)


# =============================================================================
# STAGE 1: BS-RoFormer Vocal Separation & Auto Mel-Band RoFormer De-Reverb
# =============================================================================


def _resolve_separator_output(
    out_files: list[str], out_dir: Path, preferred_keywords: tuple[str, ...], avoid_keywords: tuple[str, ...] = ()
) -> Path | None:
    paths = [Path(f) if Path(f).is_absolute() else (out_dir / f) for f in out_files]
    existing = [p for p in paths if p.exists()]
    if not existing:
        return None
    for p in existing:
        low = p.name.lower()
        if any(k in low for k in preferred_keywords) and not any(a in low for a in avoid_keywords):
            return p
    for p in existing:
        low = p.name.lower()
        if not any(a in low for a in avoid_keywords):
            return p
    return existing[0]


def separate_with_bs_roformer(
    audio_path: Path,
    work_dir: Path,
    target: Literal["instrumental", "vocals"] = "instrumental",
    device: str = "cuda",
    progress_cb: ProgressCallback | None = None,
) -> np.ndarray:
    """
    Runs SOTA BS-RoFormer (SDR ~12.98 dB) via audio-separator on GPU CUDA.
    Returns full-quality 44.1kHz Stereo float32 array (2, N) and immediately releases VRAM.
    """
    import soundfile as sf
    from audio_separator.separator import Separator

    ROFORMER_MODEL_DIR.mkdir(parents=True, exist_ok=True)
    stem_dir = work_dir / f"roformer_{target}"
    stem_dir.mkdir(parents=True, exist_ok=True)

    single_stem = "Instrumental" if target == "instrumental" else "Vocals"
    if progress_cb:
        if target == "instrumental":
            progress_cb(22, "กำลังแยกเสียงร้องออกด้วย BS-RoFormer (SDR 13dB GPU)...")
        else:
            progress_cb(22, "กำลังแยกเฉพาะเสียงร้องด้วย BS-RoFormer (SDR 13dB GPU)...")

    sep = None
    t0 = time.perf_counter()
    try:
        sep = Separator(
            log_level=logging.WARNING,
            model_file_dir=str(ROFORMER_MODEL_DIR),
            output_dir=str(stem_dir),
            output_format="WAV",
            output_single_stem=single_stem,
            normalization_threshold=0.95,
            sample_rate=44100,
            use_soundfile=True,
            use_autocast=(device == "cuda"),
            mdxc_params={"segment_size": 256, "override_model_segment_size": False, "batch_size": 2, "overlap": 4},
        )
        sep.load_model(model_filename=BS_ROFORMER_VOCAL_MODEL)
        if progress_cb:
            progress_cb(30, f"กำลังประมวลผลแยกเสียงด้วย BS-RoFormer ({single_stem})...")
        out_files = sep.separate(str(audio_path))
    finally:
        if sep is not None:
            del sep
        release_gpu_memory()

    if target == "instrumental":
        chosen = _resolve_separator_output(
            out_files, stem_dir, preferred_keywords=("instrumental", "no_vocals"), avoid_keywords=("(vocals)",)
        )
    else:
        chosen = _resolve_separator_output(
            out_files, stem_dir, preferred_keywords=("vocals",), avoid_keywords=("instrumental", "no_vocals")
        )

    if chosen is None:
        raise RuntimeError(f"BS-RoFormer did not produce a {target} stem file")

    data, sr = sf.read(str(chosen), dtype="float32", always_2d=True)
    stereo = ensure_stereo_44k_shape(data)
    if sr != 44100:
        import soxr

        stereo = soxr.resample(stereo.T, sr, 44100, quality="HQ").T.astype(np.float32, copy=False)
        stereo = ensure_stereo_44k_shape(stereo)

    print(
        f"[PiaMid AI v6] BS-RoFormer ({target}) finished in {time.perf_counter() - t0:.2f}s "
        f"({stereo.shape[1] / 44100:.1f}s stereo 44.1kHz)"
    )
    return stereo


def estimate_reverb_score(stereo_44k: np.ndarray, sr: int = 44100) -> float:
    """
    Fast acoustic reverb estimator returning a normalized score in [0.0, 1.0].
    Measures two complementary cues:
      1) Mid-band (300..4000 Hz) envelope tail retention 140..280ms after sharp transient peaks.
      2) Stereo mid-high frequency decorrelation (live hall/concert rooms decorrelate L & R tails).
    Dry studio recordings score < 0.30; reverberant live rooms / concert halls score >= 0.36.
    """
    from scipy.signal import butter, sosfilt

    st = ensure_stereo_44k_shape(stereo_44k)
    n = st.shape[1]
    if n < sr * 2:
        return 0.0

    # Inspect up to 45s centered window for speed
    max_samps = sr * 45
    if n > max_samps:
        c = n // 2
        st = st[:, c - max_samps // 2 : c + max_samps // 2]

    mono = 0.5 * (st[0] + st[1])
    sos = butter(3, [300.0, 4000.0], btype="bandpass", fs=sr, output="sos")
    mid = sosfilt(sos, mono).astype(np.float32)

    hop = max(1, int(round(sr * 0.01)))  # 10ms frames
    n_frames = mid.size // hop
    if n_frames < 80:
        return 0.0

    frames = mid[: n_frames * hop].reshape(n_frames, hop)
    env = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    env_db = 20.0 * np.log10(env + 1e-8)

    p90 = float(np.percentile(env_db, 90))
    p20 = float(np.percentile(env_db, 20))
    if p90 - p20 < 8.0:
        return 0.0

    # Measure decay floor / tail retention after local attack peaks (isolated by >= 200ms)
    ratios: list[float] = []
    idx = 4
    while idx < n_frames - 28:
        if env_db[idx] >= p90 - 6.0 and env_db[idx] == np.max(env_db[idx - 3 : idx + 4]):
            # Only measure tail if no fresh stronger attack occurs in the next 220ms
            tail_slice = env_db[idx + 12 : idx + 26]
            pre_drop = env_db[idx] - float(np.min(env_db[idx + 4 : idx + 12]))
            if float(np.max(tail_slice)) < env_db[idx] - 1.0 and pre_drop < 18.0:
                tail_med = float(np.median(tail_slice))
                # Drop in dB over ~180ms: dry staccato drops >20dB, wet hall stays within 4..12dB
                drop_db = max(0.0, float(env_db[idx]) - tail_med)
                ratios.append(float(np.clip((18.0 - drop_db) / 14.0, 0.0, 1.0)))
            idx += 22
        else:
            idx += 1

    tail_score = float(np.median(ratios)) if len(ratios) >= 4 else 0.0

    # Stereo mid-high decorrelation cue (real live hall reverb lowers L/R correlation)
    l_mid = sosfilt(sos, st[0])
    r_mid = sosfilt(sos, st[1])
    diff_rms = float(np.sqrt(np.mean((l_mid - r_mid) ** 2)))
    sum_rms = float(np.sqrt(np.mean((l_mid + r_mid) ** 2)) + 1e-8)
    side_ratio = diff_rms / sum_rms  # 0.0 for mono, ~0.15-0.30 studio piano, >0.42 wet hall
    stereo_reverb_cue = float(np.clip((side_ratio - 0.28) / 0.35, 0.0, 1.0)) if side_ratio > 0.02 else 0.0

    # Combine: tail persistence dominates, stereo hall diffusion reinforces
    combined = 0.72 * tail_score + 0.28 * stereo_reverb_cue
    return float(np.clip(combined, 0.0, 1.0))


def apply_neural_dereverb(
    stereo_44k: np.ndarray,
    work_dir: Path,
    mode: Literal["auto", "on", "off"] = "auto",
    device: str = "cuda",
    progress_cb: ProgressCallback | None = None,
) -> tuple[np.ndarray, bool, float]:
    """
    Auto/On Neural De-Reverb using Mel-Band RoFormer (less-aggressive variant) to strip
    live hall/room reverb while blending 78% dry + 22% original to preserve natural sustain tails.
    Returns (processed_stereo_44k, applied, reverb_score).
    """
    st = ensure_stereo_44k_shape(stereo_44k)
    reverb_score = estimate_reverb_score(st, sr=44100)

    if mode == "off":
        return st, False, reverb_score
    if mode == "auto" and reverb_score < 0.38:
        print(f"[PiaMid AI v6] Reverb score={reverb_score:.2f} (clean/dry) -> skipping De-Reverb")
        return st, False, reverb_score

    import soundfile as sf
    from audio_separator.separator import Separator

    ROFORMER_MODEL_DIR.mkdir(parents=True, exist_ok=True)
    derev_dir = work_dir / "roformer_dereverb"
    derev_dir.mkdir(parents=True, exist_ok=True)
    in_wav = derev_dir / "piano_in.wav"
    sf.write(str(in_wav), st.T, 44100, subtype="FLOAT")

    if progress_cb:
        progress_cb(40, f"กำลังลดเสียงก้องห้อง/คอนเสิร์ตด้วย Mel-Band RoFormer De-Reverb...")

    sep = None
    t0 = time.perf_counter()
    try:
        sep = Separator(
            log_level=logging.WARNING,
            model_file_dir=str(ROFORMER_MODEL_DIR),
            output_dir=str(derev_dir),
            output_format="WAV",
            output_single_stem="noreverb",
            normalization_threshold=0.95,
            sample_rate=44100,
            use_soundfile=True,
            use_autocast=(device == "cuda"),
            mdxc_params={"segment_size": 256, "override_model_segment_size": False, "batch_size": 2, "overlap": 4},
        )
        sep.load_model(model_filename=DEREVERB_ROFORMER_MODEL)
        out_files = sep.separate(str(in_wav))
    finally:
        if sep is not None:
            del sep
        release_gpu_memory()

    chosen = _resolve_separator_output(
        out_files,
        derev_dir,
        preferred_keywords=("noreverb", "no reverb", "no_reverb", "dry"),
        avoid_keywords=("(reverb)", "_reverb."),
    )
    if chosen is None:
        return st, False, reverb_score

    dry_data, sr = sf.read(str(chosen), dtype="float32", always_2d=True)
    dry_st = ensure_stereo_44k_shape(dry_data)
    if sr != 44100:
        import soxr

        dry_st = soxr.resample(dry_st.T, sr, 44100, quality="HQ").T.astype(np.float32, copy=False)
        dry_st = ensure_stereo_44k_shape(dry_st)

    # Match exact length & preserve RMS scale before safe 78/22 blend
    n_min = min(st.shape[1], dry_st.shape[1])
    if n_min < 4410:
        return st, False, reverb_score

    orig_rms = float(np.sqrt(np.mean(st[:, :n_min] ** 2)) + 1e-8)
    dry_rms = float(np.sqrt(np.mean(dry_st[:, :n_min] ** 2)) + 1e-8)
    dry_matched = dry_st[:, :n_min] * min(2.5, orig_rms / dry_rms)

    blended = (0.78 * dry_matched + 0.22 * st[:, :n_min]).astype(np.float32)
    print(
        f"[PiaMid AI v6] Mel-Band RoFormer De-Reverb (score={reverb_score:.2f}) "
        f"applied in {time.perf_counter() - t0:.2f}s"
    )
    return blended, True, reverb_score


# =============================================================================
# STAGE 2: 44.1kHz Stereo Pre-Processing & Shared A=440Hz Tuning Calibration
# =============================================================================


def preprocess_stereo_44k(
    stereo_44k: np.ndarray, sr: int = 44100
) -> tuple[np.ndarray, float]:
    """
    Studio stereo pre-processing run ONCE at 44.1kHz so Transkun V2, ByteDance CRNN,
    CQT spectral verification, and Stereo Panning all share identical timing & A=440Hz tuning:
      1) 25Hz High-Pass Filter (cuts rumble below A0=27.5Hz on both channels identically)
      2) Linked-Stereo RMS normalization (target ~0.085, peak <= 0.95; preserves exact L/R pan!)
      3) Automatic A=440Hz tuning calibration (0.12..0.45 semitones on both L & R channels)
    Returns (calibrated_stereo_44k, semitone_offset_corrected).
    """
    from scipy.signal import butter, sosfilt

    st = ensure_stereo_44k_shape(stereo_44k)
    if st.shape[1] == 0:
        return st, 0.0

    # 1. Identical phase-preserving 25Hz high-pass on L & R
    sos = butter(2, 25.0, btype="highpass", fs=sr, output="sos")
    st = sosfilt(sos, st, axis=-1).astype(np.float32)

    # 2. Linked-stereo loudness normalization (never alters inter-channel pan balance)
    rms = float(np.sqrt(np.mean(st * st)) + 1e-8)
    peak = float(np.max(np.abs(st)) + 1e-8)
    gain = min(0.085 / rms, 0.95 / peak, 10.0)
    st = np.clip(st * gain, -0.98, 0.98).astype(np.float32)

    # 3. A=440Hz tuning deviation calibration on representative 30s center window
    semitone_offset = 0.0
    try:
        import librosa

        mono = 0.5 * (st[0] + st[1])
        mid = mono.size // 2
        half_win = min(mono.size // 2, sr * 15)
        probe = mono[max(0, mid - half_win) : min(mono.size, mid + half_win)]
        if probe.size >= sr * 3:
            tuning_bins = float(librosa.estimate_tuning(y=probe, sr=sr, bins_per_octave=36))
            est_semi = tuning_bins / 3.0
            if 0.12 <= abs(est_semi) <= 0.45:
                semitone_offset = est_semi
                print(
                    f"[PiaMid AI v6] Calibrating detuned 44.1kHz stereo audio by {-semitone_offset:+.2f} semitones"
                )
                is_mono_dup = bool(np.allclose(st[0], st[1], atol=1e-6))
                if is_mono_dup:
                    shifted = librosa.effects.pitch_shift(
                        st[0], sr=sr, n_steps=-semitone_offset, bins_per_octave=12
                    ).astype(np.float32)
                    st = np.stack([shifted, shifted], axis=0)
                else:
                    sh_l = librosa.effects.pitch_shift(
                        st[0], sr=sr, n_steps=-semitone_offset, bins_per_octave=12
                    ).astype(np.float32)
                    sh_r = librosa.effects.pitch_shift(
                        st[1], sr=sr, n_steps=-semitone_offset, bins_per_octave=12
                    ).astype(np.float32)
                    n_s = min(sh_l.size, sh_r.size)
                    st = np.stack([sh_l[:n_s], sh_r[:n_s]], axis=0)
    except Exception:
        pass

    return np.ascontiguousarray(st, dtype=np.float32), semitone_offset


# =============================================================================
# STAGE 3: Transkun V2 (44.1kHz Semi-CRF Transformer) + Dual-Model Ensemble Fusion
# =============================================================================


def run_transkun_v2_inference(
    stereo_44k: np.ndarray,
    sr: int = 44100,
    device: str = "cuda",
    progress_cb: ProgressCallback | None = None,
    unload_after: bool = True,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Runs Transkun V2 (ISMIR 2024 Non-Hierarchical Transformer + Neural Semi-CRF) on 44.1kHz Stereo GPU.
    Returns (note_events, pedal_events) in PiaMid's standard dictionary schema.
    """
    import moduleconf
    import torch
    import transkun

    st = ensure_stereo_44k_shape(stereo_44k)
    if st.shape[1] < int(sr * 0.2):
        return [], []

    pkg_dir = Path(transkun.__file__).parent
    weight_path = pkg_dir / "pretrained" / "2.0.pt"
    conf_path = pkg_dir / "pretrained" / "2.0.conf"
    if not weight_path.exists() or not conf_path.exists():
        raise FileNotFoundError("Transkun V2 pretrained checkpoint (2.0.pt / 2.0.conf) not found")

    if progress_cb:
        progress_cb(52, "กำลังแกะโน้ตความละเอียดสูง 44.1kHz ด้วย Transkun V2 Semi-CRF (GPU)...")

    if device == "cuda":
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True

    conf_manager = moduleconf.parseFromFile(str(conf_path))
    TransKunCls = conf_manager["Model"].module.TransKun
    conf = conf_manager["Model"].config

    t0 = time.perf_counter()
    model = None
    try:
        checkpoint = torch.load(str(weight_path), map_location=device, weights_only=False)
        model = TransKunCls(conf=conf).to(device)
        state_key = "best_state_dict" if "best_state_dict" in checkpoint else "state_dict"
        model.load_state_dict(checkpoint[state_key], strict=False)
        model.eval()

        audio_tc = st.T  # (T, 2) expected by Transkun
        target_fs = int(getattr(model, "fs", 44100))
        if sr != target_fs:
            import soxr

            audio_tc = soxr.resample(audio_tc, sr, target_fs, quality="HQ").astype(np.float32, copy=False)

        x = torch.from_numpy(np.ascontiguousarray(audio_tc, dtype=np.float32)).to(device)
        with torch.inference_mode():
            notes_est = model.transcribe(
                x,
                stepInSecond=8.0,
                segmentSizeInSecond=16.0,
                discardSecondHalf=False,
            )
        if device == "cuda":
            torch.cuda.synchronize()
    finally:
        if unload_after and model is not None:
            del model
            release_gpu_memory()

    note_events: list[dict[str, Any]] = []
    pedal_events: list[dict[str, Any]] = []
    for n in notes_est:
        pitch = int(round(float(n.pitch)))
        onset = max(0.0, float(n.start))
        offset = max(onset + 0.03, float(n.end))
        vel_raw = float(n.velocity)
        # Handle either 0..127 or normalized 0..1 gracefully
        if 0.0 < vel_raw <= 1.0:
            vel_raw *= 127.0
        vel = int(max(1, min(127, round(vel_raw))))

        if 21 <= pitch <= 108:
            note_events.append(
                {
                    "midi_note": pitch,
                    "onset_time": onset,
                    "offset_time": offset,
                    "velocity": vel,
                    "source": "transkun",
                }
            )
        elif pitch == -64:
            pedal_events.append({"onset_time": onset, "offset_time": offset})

    note_events.sort(key=lambda e: (e["onset_time"], e["midi_note"]))
    pedal_events.sort(key=lambda e: e["onset_time"])
    print(
        f"[PiaMid AI v6] Transkun V2 (44.1kHz Semi-CRF) transcribed {st.shape[1] / sr:.1f}s -> "
        f"{len(note_events)} notes, {len(pedal_events)} pedals in {time.perf_counter() - t0:.2f}s"
    )
    return note_events, pedal_events


def _query_crnn_support(
    blended_dict: dict[str, np.ndarray] | None,
    midi_note: int,
    onset_sec: float,
    fps: int = 100,
) -> tuple[float, float]:
    """Queries local CRNN reg_onset_output & frame_output peaks around a candidate onset."""
    if not blended_dict:
        return 0.0, 0.0
    key_idx = midi_note - 21
    if not (0 <= key_idx < 88):
        return 0.0, 0.0

    onset_mat = blended_dict.get("reg_onset_output")
    frame_mat = blended_dict.get("frame_output")
    onset_peak = 0.0
    frame_peak = 0.0

    if onset_mat is not None and onset_mat.ndim == 2 and onset_mat.shape[1] >= 88:
        n_f = onset_mat.shape[0]
        c = int(round(onset_sec * fps))
        f0 = max(0, c - 3)
        f1 = min(n_f, c + 4)
        if f1 > f0:
            onset_peak = float(np.max(onset_mat[f0:f1, key_idx]))

    if frame_mat is not None and frame_mat.ndim == 2 and frame_mat.shape[1] >= 88:
        n_f = frame_mat.shape[0]
        c = int(round(onset_sec * fps))
        f0 = max(0, c)
        f1 = min(n_f, c + 6)
        if f1 > f0:
            frame_peak = float(np.max(frame_mat[f0:f1, key_idx]))

    return onset_peak, frame_peak


def fuse_transkun_and_crnn(
    transkun_notes: list[dict[str, Any]],
    crnn_notes: list[dict[str, Any]],
    crnn_blended_dict: dict[str, np.ndarray] | None = None,
    fps: int = 100,
    strict_full_band: bool = False,
) -> list[dict[str, Any]]:
    """
    Architecture-Diverse Dual-Model Ensemble Fusion (Transkun V2 44.1kHz Semi-CRF + ByteDance CRNN 16kHz):
      - Consensus notes (matched same pitch within +/-45ms):
          Highest confidence; sharp Semi-CRF onset/offset fused with CRNN stability & velocity.
      - Transkun-only notes:
          Kept when velocity >= 26 (34 in band mode) OR corroborated by CRNN onset/frame probability.
          Recovers dense inner chord voicings, rapid repeated notes, and bright C7-C8 notes CRNN misses.
      - CRNN-only notes:
          Kept only when backed by strong CRNN onset confidence (>= 0.40, or >= 0.32 on deep bass A0-C2,
          or glissando-bridge rescued notes) so CRNN ghosts are eliminated while real rescues survive.
    """
    if not transkun_notes:
        return [dict(e, consensus=False, source=e.get("source", "crnn")) for e in crnn_notes]
    if not crnn_notes:
        return [dict(e, consensus=False, source="transkun") for e in transkun_notes]

    match_tol_sec = 0.045

    # Group indices by pitch for exact optimal nearest-pair matching
    tk_by_pitch: dict[int, list[int]] = {}
    for i, ev in enumerate(transkun_notes):
        tk_by_pitch.setdefault(int(ev["midi_note"]), []).append(i)

    cr_by_pitch: dict[int, list[int]] = {}
    for j, ev in enumerate(crnn_notes):
        cr_by_pitch.setdefault(int(ev["midi_note"]), []).append(j)

    matched_tk: set[int] = set()
    matched_cr: set[int] = set()
    fused: list[dict[str, Any]] = []

    all_pitches = sorted(set(tk_by_pitch.keys()) | set(cr_by_pitch.keys()))
    for pitch in all_pitches:
        tk_ids = tk_by_pitch.get(pitch, [])
        cr_ids = cr_by_pitch.get(pitch, [])
        if tk_ids and cr_ids:
            # Generate all valid pairs within tolerance and greedily match closest onset pairs first
            cand_pairs: list[tuple[float, int, int]] = []
            for ti in tk_ids:
                t_on = float(transkun_notes[ti]["onset_time"])
                for cj in cr_ids:
                    dt = abs(t_on - float(crnn_notes[cj]["onset_time"]))
                    if dt <= match_tol_sec:
                        cand_pairs.append((dt, ti, cj))
            cand_pairs.sort(key=lambda item: item[0])

            for _dt, ti, cj in cand_pairs:
                if ti in matched_tk or cj in matched_cr:
                    continue
                matched_tk.add(ti)
                matched_cr.add(cj)

                tk_ev = transkun_notes[ti]
                cr_ev = crnn_notes[cj]
                tk_on = float(tk_ev["onset_time"])
                cr_on = float(cr_ev["onset_time"])
                tk_off = float(tk_ev["offset_time"])
                cr_off = float(cr_ev["offset_time"])
                tk_vel = float(tk_ev["velocity"])
                cr_vel = float(cr_ev["velocity"])

                onset = 0.65 * tk_on + 0.35 * cr_on
                # Trust Transkun's Semi-CRF offset (not smeared by pedal extension),
                # but guard against micro-clipped offsets when CRNN clearly hears a sustained note.
                tk_dur = max(0.032, tk_off - tk_on)
                cr_dur = max(0.032, cr_off - cr_on)
                if tk_dur < 0.06 and cr_dur > 0.14:
                    dur = 0.5 * tk_dur + 0.5 * min(cr_dur, 0.35)
                else:
                    dur = tk_dur
                offset = onset + max(0.035, dur)
                vel = int(max(12, min(127, round(0.60 * tk_vel + 0.40 * cr_vel))))

                fused.append(
                    {
                        "midi_note": pitch,
                        "onset_time": onset,
                        "offset_time": offset,
                        "velocity": vel,
                        "consensus": True,
                        "source": "ensemble",
                    }
                )

        # Unmatched Transkun-only notes
        tk_vel_min = 34 if strict_full_band else 26
        cr_on_corrob = 0.12 if strict_full_band else 0.08
        cr_fr_corrob = 0.18 if strict_full_band else 0.14
        for ti in tk_ids:
            if ti in matched_tk:
                continue
            tk_ev = transkun_notes[ti]
            tk_on = float(tk_ev["onset_time"])
            tk_off = float(tk_ev["offset_time"])
            tk_vel = int(round(float(tk_ev["velocity"])))
            if tk_off - tk_on < 0.032:
                continue
            on_pk, fr_pk = _query_crnn_support(crnn_blended_dict, pitch, tk_on, fps=fps)
            if tk_vel >= tk_vel_min or on_pk >= cr_on_corrob or fr_pk >= cr_fr_corrob:
                fused.append(
                    {
                        "midi_note": pitch,
                        "onset_time": tk_on,
                        "offset_time": max(tk_on + 0.035, tk_off),
                        "velocity": max(14, min(127, tk_vel)),
                        "consensus": False,
                        "source": "transkun",
                        "crnn_onset_peak": on_pk,
                    }
                )

        # Unmatched CRNN-only notes (high precision gate prevents CRNN false-positive ghosts
        # when Transkun V2 already ran cleanly, while rescuing real deep-bass / glissando notes)
        cr_only_onset_thr = 0.62 if strict_full_band else 0.56
        cr_only_vel_thr = 42 if strict_full_band else 38
        for cj in cr_ids:
            if cj in matched_cr:
                continue
            cr_ev = crnn_notes[cj]
            cr_on = float(cr_ev["onset_time"])
            cr_off = float(cr_ev["offset_time"])
            cr_vel = int(round(float(cr_ev["velocity"])))
            cr_dur = cr_off - cr_on
            if cr_dur < 0.035:
                continue
            is_gliss = bool(cr_ev.get("gliss_recovered", False))
            on_pk, fr_pk = _query_crnn_support(crnn_blended_dict, pitch, cr_on, fps=fps)
            # If blended_dict wasn't supplied (e.g. unit test), rely on velocity/gliss threshold
            has_mat = crnn_blended_dict is not None and "reg_onset_output" in crnn_blended_dict
            is_deep_bass = pitch <= 36
            strong_crnn = (
                is_gliss
                or (
                    cr_vel >= cr_only_vel_thr
                    and cr_dur >= 0.065
                    and ((not has_mat) or (on_pk >= cr_only_onset_thr and fr_pk >= 0.35))
                )
                or (
                    is_deep_bass
                    and cr_vel >= 28
                    and ((not has_mat) or on_pk >= 0.38)
                )
            )
            if strong_crnn:
                fused.append(
                    {
                        "midi_note": pitch,
                        "onset_time": cr_on,
                        "offset_time": max(cr_on + 0.035, cr_off),
                        "velocity": max(14, min(127, cr_vel)),
                        "consensus": False,
                        "source": "crnn_gliss" if is_gliss else "crnn",
                        "crnn_onset_peak": on_pk,
                    }
                )

    fused.sort(key=lambda e: (e["onset_time"], e["midi_note"]))
    n_cons = sum(1 for e in fused if e.get("consensus"))
    n_tk = sum(1 for e in fused if e.get("source") == "transkun")
    n_cr = sum(1 for e in fused if str(e.get("source", "")).startswith("crnn"))
    print(
        f"[PiaMid AI v6] Ensemble Fusion: {len(fused)} notes "
        f"(consensus={n_cons}, transkun-rescued={n_tk}, crnn-rescued={n_cr}; "
        f"raw tk={len(transkun_notes)}, crnn={len(crnn_notes)})"
    )
    return fused


def fuse_pedal_events(
    transkun_pedals: list[dict[str, Any]], crnn_pedals: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Uses ByteDance CRNN's high-accuracy pedal head (91.86% F1) as primary, with Transkun fallback."""
    if crnn_pedals:
        return crnn_pedals
    return transkun_pedals


# =============================================================================
# STAGE 4: CQT 88-Key Spectral Overtone & Harmonic Ghost Verification
# =============================================================================


def filter_spectral_ghosts(
    note_events: list[dict[str, Any]],
    audio: np.ndarray,
    sr: int = 44100,
    strict_full_band: bool = False,
) -> list[dict[str, Any]]:
    """
    Verifies suspicious harmonic-interval notes (+12, +19, +24, +28 semitones simultaneous with a
    loud fundamental) directly against an 88-key Constant-Q Transform (A0..C8) of the real audio.
    - Eliminates passive acoustic overtone ghosts & sympathetic string bleed.
    - Strictly preserves genuine struck octave / twelfth doublings backed by real CQT attack flux.
    """
    if len(note_events) < 2 or audio is None or audio.size < int(sr * 0.2):
        return note_events

    import librosa

    st = ensure_stereo_44k_shape(audio)
    mono = (0.5 * (st[0] + st[1])).astype(np.float32, copy=False)

    # Compute 88-key log-frequency CQT (A0 = 27.5 Hz -> C8 = 4186 Hz)
    hop_length = 512 if sr >= 32000 else 256
    frame_rate = sr / float(hop_length)
    try:
        cqt_mag = np.abs(
            librosa.cqt(
                y=mono,
                sr=sr,
                hop_length=hop_length,
                fmin=27.5,
                n_bins=88,
                bins_per_octave=12,
            )
        ).astype(np.float32)
    except Exception:
        return note_events

    if cqt_mag.shape[0] < 88 or cqt_mag.shape[1] < 6:
        return note_events

    cqt_db = 20.0 * np.log10(np.maximum(cqt_mag, 1e-6))
    n_frames = cqt_db.shape[1]

    sorted_evs = sorted(note_events, key=lambda e: (float(e["onset_time"]), int(e["midi_note"])))
    keep: list[dict[str, Any]] = []
    dropped = 0

    for i, ev in enumerate(sorted_evs):
        pitch = int(ev["midi_note"])
        onset = float(ev["onset_time"])
        dur = float(ev["offset_time"]) - onset
        vel = float(ev.get("velocity", 70))
        is_consensus = bool(ev.get("consensus", False))

        # Only inspect plausible overtone candidates (never touch loud consensus notes!)
        suspect_vel_cap = (30.0 if strict_full_band else 25.0) if is_consensus else (58.0 if strict_full_band else 46.0)
        if vel > suspect_vel_cap or pitch < 33:
            keep.append(ev)
            continue

        # Find strongest simultaneous lower fundamental at harmonic intervals (+12, +19, +24, +28)
        best_fund_pitch = -1
        best_fund_vel = 0.0
        best_interval = 0
        for j in range(max(0, i - 16), min(len(sorted_evs), i + 16)):
            if i == j:
                continue
            other = sorted_evs[j]
            if abs(float(other["onset_time"]) - onset) > 0.032:
                continue
            o_vel = float(other.get("velocity", 70))
            interval = pitch - int(other["midi_note"])
            if interval in (12, 19, 24, 28) and o_vel >= max(68.0, vel + 22.0):
                if o_vel > best_fund_vel:
                    best_fund_vel = o_vel
                    best_fund_pitch = int(other["midi_note"])
                    best_interval = interval

        if best_fund_pitch < 0:
            keep.append(ev)
            continue

        bin_hi = pitch - 21
        bin_lo = best_fund_pitch - 21
        if not (0 <= bin_hi < 88 and 0 <= bin_lo < 88):
            keep.append(ev)
            continue

        f = int(round(onset * frame_rate))
        pre_s = max(0, f - 4)
        pre_e = max(pre_s + 1, f)
        post_s = max(0, f)
        post_e = min(n_frames, f + 5)
        if post_e <= post_s:
            keep.append(ev)
            continue

        hi_pre = float(np.median(cqt_db[bin_hi, pre_s:pre_e])) if f >= 2 else -80.0
        hi_post = float(np.max(cqt_db[bin_hi, post_s:post_e]))
        lo_post = float(np.max(cqt_db[bin_lo, post_s:post_e]))

        flux_db = hi_post - hi_pre
        rel_db = hi_post - lo_post  # negative when weaker than fundamental

        # Passive acoustic overtone thresholds (2nd harmonic +12st is naturally louder than +19/+24/+28)
        rel_cut = -16.5 if best_interval == 12 else -12.5
        if strict_full_band:
            rel_cut += 2.0

        # Confirmed ghost if it lacks an independent strong level AND is weak/short relative to fundamental
        is_passive_ghost = (rel_db < rel_cut and (flux_db < 6.0 or vel <= 30.0)) or (
            not is_consensus and best_interval in (19, 24, 28) and rel_db < -15.0 and dur < 0.25
        )
        if is_passive_ghost:
            dropped += 1
            continue

        keep.append(ev)

    if dropped:
        print(f"[PiaMid AI v6] CQT Spectral Ghost Filter removed {dropped} passive overtone ghost(s)")
    return keep


# =============================================================================
# STAGE 5: Stereo-Aware Viterbi Dynamic Programming Hand Separation
# =============================================================================


def _compute_calibrated_stereo_pans(
    notes: list[dict[str, Any]], stereo_44k: np.ndarray | None, sr: int = 44100
) -> tuple[list[float], float]:
    """
    Computes per-note stereo pan in [-1, +1] around each note's onset frequency bin, and
    auto-calibrates mic orientation (player perspective L=Bass/R=Treble vs audience reversed).
    Returns (signed_pans, pan_confidence_weight). If audio is mono or correlation < 0.35, weight = 0.0.
    """
    n_notes = len(notes)
    zeros = [0.0] * n_notes
    if stereo_44k is None or n_notes < 12:
        return zeros, 0.0

    st = ensure_stereo_44k_shape(stereo_44k)
    if st.shape[1] < sr // 2 or np.allclose(st[0], st[1], atol=1e-5):
        return zeros, 0.0

    # Fast stereo STFT (~20ms for a 4-min song)
    from scipy.signal import stft as scipy_stft

    nperseg = 4096
    noverlap = 4096 - 1024  # ~23.2ms hop
    hop_sec = 1024.0 / float(sr)
    freqs, _times, z_l = scipy_stft(st[0], fs=sr, nperseg=nperseg, noverlap=noverlap)
    _, _, z_r = scipy_stft(st[1], fs=sr, nperseg=nperseg, noverlap=noverlap)
    p_l = (z_l.real ** 2 + z_l.imag ** 2).astype(np.float32)
    p_r = (z_r.real ** 2 + z_r.imag ** 2).astype(np.float32)
    n_frames = p_l.shape[1]
    n_bins = freqs.size
    if n_frames < 4:
        return zeros, 0.0

    raw_pans = np.zeros(n_notes, dtype=np.float64)
    pitches = np.zeros(n_notes, dtype=np.float64)
    for i, n in enumerate(notes):
        p = int(n["pitch"])
        pitches[i] = float(p)
        f0 = 440.0 * (2.0 ** ((p - 69) / 12.0))
        f_idx = int(round(float(n["start"]) / hop_sec))
        t0 = max(0, f_idx)
        t1 = min(n_frames, f_idx + 4)
        if t1 <= t0:
            continue

        e_l = 0.0
        e_r = 0.0
        for harm in (1, 2):
            fh = f0 * harm
            b = int(np.searchsorted(freqs, fh))
            b0 = max(0, b - 1)
            b1 = min(n_bins, b + 2)
            if b1 > b0:
                w = 1.0 if harm == 1 else 0.5
                e_l += w * float(np.sum(p_l[b0:b1, t0:t1]))
                e_r += w * float(np.sum(p_r[b0:b1, t0:t1]))
        raw_pans[i] = (e_r - e_l) / (e_r + e_l + 1e-10)

    # Auto-calibrate stereo orientation via pitch-vs-pan correlation
    if float(np.std(raw_pans)) < 0.04 or float(np.std(pitches)) < 4.0:
        return zeros, 0.0

    corr = float(np.corrcoef(pitches, raw_pans)[0, 1])
    if not math.isfinite(corr) or abs(corr) < 0.35:
        return zeros, 0.0

    sign = 1.0 if corr > 0 else -1.0
    signed = (raw_pans * sign).tolist()
    # Confidence weight scales smoothly from 0 at |r|=0.35 up to 3.2 at |r|>=0.75
    weight = float(np.clip((abs(corr) - 0.35) / 0.40, 0.0, 1.0)) * 3.2
    print(
        f"[PiaMid AI v6] Stereo Pan Cue active (corr={corr:+.2f}, orientation="
        f"{'player L=Bass/R=Treble' if sign > 0 else 'audience L=Treble/R=Bass'}, weight={weight:.2f})"
    )
    return signed, weight


def split_hands_viterbi(
    cleaned_notes: list[dict[str, Any]],
    stereo_44k: np.ndarray | None = None,
    sr: int = 44100,
    lead_shift: float = 0.0,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Globally Optimal Viterbi Dynamic Programming Right-Hand / Left-Hand Separator:
    Optimizes across the entire piece simultaneously considering:
      1) Human hand span ergonomics (<= 12st comfortable, 13-14st stretch, >14st penalized heavily)
      2) Smooth melodic/arpeggio voice leading (backward & forward continuity weighted by delta-t)
      3) Anti-ping-pong continuity on rapid scalar/arpeggio passages (keeps runs in one hand)
      4) Auto-calibrated Stereo Panning cues from 44.1kHz Stereo audio when available
    Input notes have keys: {"pitch", "start", "end", "velocity", ...} (already shifted by lead_shift).
    """
    if not cleaned_notes:
        return [], []

    # Prepare notes in original audio timeline for stereo pan lookup
    pan_lookup_notes = [
        {"pitch": n["pitch"], "start": max(0.0, float(n["start"]) + lead_shift)} for n in cleaned_notes
    ]
    signed_pans, pan_weight = _compute_calibrated_stereo_pans(pan_lookup_notes, stereo_44k, sr=sr)

    # Group simultaneous notes into chord slices (<= 38ms window)
    slices: list[list[tuple[int, dict[str, Any], float]]] = []
    idx = 0
    total = len(cleaned_notes)
    while idx < total:
        t0 = float(cleaned_notes[idx]["start"])
        grp = [(idx, cleaned_notes[idx], signed_pans[idx])]
        idx += 1
        while idx < total and float(cleaned_notes[idx]["start"]) - t0 <= 0.038:
            grp.append((idx, cleaned_notes[idx], signed_pans[idx]))
            idx += 1
        grp.sort(key=lambda item: int(item[1]["pitch"]))
        slices.append(grp)

    def hand_span_cost(pitches: list[int]) -> float:
        if len(pitches) <= 1:
            return 0.0
        span = pitches[-1] - pitches[0]
        if span <= 12:
            return 0.0
        if span <= 14:
            return (span - 12) * 1.8
        return 3.6 + (span - 14) * 11.0

    def register_and_pan_cost(
        lh_items: list[tuple[int, dict[str, Any], float]],
        rh_items: list[tuple[int, dict[str, Any], float]],
    ) -> float:
        cost = 0.0
        for _i, n, pan in lh_items:
            p = int(n["pitch"])
            # Soft pull away from high treble for LH; flexible in middle C3..G4 (48..67)
            if p > 64:
                cost += (p - 64) * 1.9
            elif p > 60:
                cost += (p - 60) * 0.35
            if pan_weight > 0.0 and pan > 0.12:
                cost += pan * pan_weight
        for _i, n, pan in rh_items:
            p = int(n["pitch"])
            if p < 55:
                cost += (55 - p) * 1.9
            elif p < 60:
                cost += (60 - p) * 0.35
            if pan_weight > 0.0 and pan < -0.12:
                cost += (-pan) * pan_weight
        # Gentle bonus for splitting wide 2-hand chords naturally instead of cramming
        if lh_items and rh_items:
            gap = int(rh_items[0][1]["pitch"]) - int(lh_items[-1][1]["pitch"])
            if gap >= 5:
                cost -= 0.4
        return cost

    # Build candidate states per slice:
    # State tuple: (lh_items, rh_items, lh_mean_or_None, rh_mean_or_None, emission_cost, slice_time)
    State = tuple[
        list[tuple[int, dict[str, Any], float]],
        list[tuple[int, dict[str, Any], float]],
        float | None,
        float | None,
        float,
        float,
    ]
    all_states: list[list[State]] = []
    for grp in slices:
        t_slice = float(grp[0][1]["start"])
        k_len = len(grp)
        cand: list[State] = []
        for split_k in range(k_len + 1):
            lh_items = grp[:split_k]
            rh_items = grp[split_k:]
            lh_p = [int(x[1]["pitch"]) for x in lh_items]
            rh_p = [int(x[1]["pitch"]) for x in rh_items]
            em = hand_span_cost(lh_p) + hand_span_cost(rh_p) + register_and_pan_cost(lh_items, rh_items)
            lh_mean = float(sum(lh_p) / len(lh_p)) if lh_p else None
            rh_mean = float(sum(rh_p) / len(rh_p)) if rh_p else None
            cand.append((lh_items, rh_items, lh_mean, rh_mean, em, t_slice))
        all_states.append(cand)

    # Viterbi Forward Pass tracking running (lh_center, rh_center) per best predecessor
    num_slices = len(all_states)
    dp_cost: list[list[float]] = []
    dp_prev: list[list[int]] = []
    dp_centers: list[list[tuple[float, float]]] = []  # (lh_center, rh_center)

    init_lh_c = 50.0  # D3
    init_rh_c = 69.0  # A4

    # Slice 0
    c0: list[float] = []
    p0: list[int] = []
    ctr0: list[tuple[float, float]] = []
    for st_item in all_states[0]:
        _lh, _rh, lhm, rhm, em, _t = st_item
        cost = em
        if lhm is not None:
            cost += abs(lhm - init_lh_c) * 0.35
        if rhm is not None:
            cost += abs(rhm - init_rh_c) * 0.35
        c0.append(cost)
        p0.append(-1)
        ctr0.append((lhm if lhm is not None else init_lh_c, rhm if rhm is not None else init_rh_c))
    dp_cost.append(c0)
    dp_prev.append(p0)
    dp_centers.append(ctr0)

    # Slices 1..M-1
    for s_idx in range(1, num_slices):
        cur_cands = all_states[s_idx]
        prev_cands = all_states[s_idx - 1]
        prev_costs = dp_cost[s_idx - 1]
        prev_ctrs = dp_centers[s_idx - 1]

        t_cur = cur_cands[0][5]
        t_prev = prev_cands[0][5]
        dt = max(0.01, t_cur - t_prev)
        # Voice-leading continuity weight is strongest during fast runs/arpeggios, relaxes across rests
        vel_cont_w = 1.35 if dt <= 0.16 else (0.85 if dt <= 0.45 else 0.35)
        is_rapid = dt <= 0.16

        cur_costs: list[float] = []
        cur_prevs: list[int] = []
        cur_ctrs: list[tuple[float, float]] = []

        for cur_st in cur_cands:
            c_lh, c_rh, c_lhm, c_rhm, c_em, _ = cur_st
            best_val = float("inf")
            best_pi = 0
            best_ctr = (init_lh_c, init_rh_c)

            for pi, prev_st in enumerate(prev_cands):
                p_lh, p_rh, p_lhm, p_rhm, _, _ = prev_st
                pl_c, pr_c = prev_ctrs[pi]
                trans = 0.0

                if c_lhm is not None:
                    trans += abs(c_lhm - pl_c) * vel_cont_w * 0.45
                if c_rhm is not None:
                    trans += abs(c_rhm - pr_c) * vel_cont_w * 0.45

                # Anti-ping-pong penalty: in rapid single-note passages (arpeggios / scales),
                # avoid flipping hands back and forth across a small melodic step (<= 5st)!
                if is_rapid:
                    if len(p_lh) > 0 and len(p_rh) == 0 and len(c_rh) > 0 and len(c_lh) == 0:
                        step = abs(int(c_rh[0][1]["pitch"]) - int(p_lh[-1][1]["pitch"]))
                        if step <= 5:
                            trans += 6.5 - step * 0.8
                    elif len(p_rh) > 0 and len(p_lh) == 0 and len(c_lh) > 0 and len(c_rh) == 0:
                        step = abs(int(c_lh[-1][1]["pitch"]) - int(p_rh[0][1]["pitch"]))
                        if step <= 5:
                            trans += 6.5 - step * 0.8

                # Penalize sudden hand crossover where LH mean leaps above RH mean
                next_l_c = (pl_c * 0.65 + c_lhm * 0.35) if c_lhm is not None else pl_c
                next_r_c = (pr_c * 0.65 + c_rhm * 0.35) if c_rhm is not None else pr_c
                if c_lhm is not None and c_rhm is None and c_lhm > pr_c + 4:
                    trans += (c_lhm - (pr_c + 4)) * 0.7
                if c_rhm is not None and c_lhm is None and c_rhm < pl_c - 4:
                    trans += ((pl_c - 4) - c_rhm) * 0.7

                total_val = prev_costs[pi] + trans + c_em
                if total_val < best_val:
                    best_val = total_val
                    best_pi = pi
                    best_ctr = (next_l_c, next_r_c)

            cur_costs.append(best_val)
            cur_prevs.append(best_pi)
            cur_ctrs.append(best_ctr)

        dp_cost.append(cur_costs)
        dp_prev.append(cur_prevs)
        dp_centers.append(cur_ctrs)

    # Backtrack globally optimal path
    best_last = int(np.argmin(dp_cost[-1]))
    chosen_indices = [0] * num_slices
    chosen_indices[-1] = best_last
    for s_idx in range(num_slices - 1, 0, -1):
        chosen_indices[s_idx - 1] = dp_prev[s_idx][chosen_indices[s_idx]]

    rh_notes: list[dict[str, Any]] = []
    lh_notes: list[dict[str, Any]] = []
    for s_idx, st_idx in enumerate(chosen_indices):
        lh_items, rh_items, _, _, _, _ = all_states[s_idx][st_idx]
        for _i, n, _pan in lh_items:
            lh_notes.append(n)
        for _i, n, _pan in rh_items:
            rh_notes.append(n)

    rh_notes.sort(key=lambda n: (n["start"], n["pitch"]))
    lh_notes.sort(key=lambda n: (n["start"], n["pitch"]))
    return rh_notes, lh_notes
