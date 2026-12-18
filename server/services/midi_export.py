from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import numpy as np

from piano_ai_v6 import split_hands_viterbi


def _align_bars_from_beats_and_downbeats(
    raw_beats: np.ndarray,
    raw_downbeats: np.ndarray,
    note_events: list[dict[str, Any]],
) -> tuple[float, float, np.ndarray, tuple[int, int]] | None:
    """
    Reconstructs an exact, rubato-faithful bar & beat grid directly from Beat This! neural
    beats and downbeats, auto-detecting 3/4, 4/4, and 6/8 meters cleanly.
    """
    if raw_beats.size < 8 or raw_downbeats.size < 3:
        return None

    beats = np.sort(raw_beats.astype(np.float64))
    downbeats = np.sort(raw_downbeats.astype(np.float64))

    beat_diffs = np.diff(beats)
    valid_bd = beat_diffs[(beat_diffs >= 0.20) & (beat_diffs <= 1.60)]
    if valid_bd.size < 6:
        return None
    med_beat_dur = float(np.median(valid_bd))

    # Map each neural downbeat to its nearest beat index to detect beats-per-bar (3/4 vs 4/4 vs 6/8)
    db_indices: list[int] = []
    for db in downbeats:
        bi = int(np.searchsorted(beats, db))
        best_i = -1
        best_d = med_beat_dur * 0.35
        for cand in (bi - 1, bi):
            if 0 <= cand < beats.size:
                d = abs(float(beats[cand]) - float(db))
                if d < best_d:
                    best_d = d
                    best_i = cand
        if best_i >= 0 and (not db_indices or best_i > db_indices[-1]):
            db_indices.append(best_i)

    if len(db_indices) < 3:
        return None

    bar_beat_counts = [b - a for a, b in zip(db_indices[:-1], db_indices[1:]) if 2 <= (b - a) <= 8]
    if not bar_beat_counts:
        return None

    c3 = sum(1 for x in bar_beat_counts if x == 3)
    c4 = sum(1 for x in bar_beat_counts if x == 4)
    c6 = sum(1 for x in bar_beat_counts if x == 6)
    total_c = len(bar_beat_counts)

    if c3 / total_c >= 0.62:
        time_sig: tuple[int, int] = (3, 4)
        beats_per_bar = 3
    elif c6 / total_c >= 0.62 and med_beat_dur <= 0.36:
        time_sig = (6, 8)
        beats_per_bar = 6
    elif c4 / total_c >= 0.40 or c4 >= c3:
        time_sig = (4, 4)
        beats_per_bar = 4
    else:
        time_sig = (3, 4) if c3 > c4 else (4, 4)
        beats_per_bar = time_sig[0]

    # Calibrate any subtle systematic beat-phase offset against actual played note onsets
    first_onset = min(float(e["onset_time"]) for e in note_events)
    last_offset = max(float(e["offset_time"]) for e in note_events)

    # Build clean continuous bar_starts directly anchored on neural downbeats
    # (filling any missing interior bar if gap == 2x bar_dur cleanly)
    med_bar_dur = med_beat_dur * beats_per_bar
    clean_dbs: list[float] = [float(downbeats[0])]
    for db in downbeats[1:]:
        gap = float(db) - clean_dbs[-1]
        if gap < med_bar_dur * 0.55:
            continue
        if gap > med_bar_dur * 1.55:
            n_sub = max(2, int(round(gap / med_bar_dur)))
            step = gap / n_sub
            for s in range(1, n_sub):
                clean_dbs.append(clean_dbs[-1] + step)
        clean_dbs.append(float(db))

    # Extrapolate bars backwards before first_onset and forwards past last_offset
    pre_dbs: list[float] = []
    t = clean_dbs[0] - med_bar_dur
    while t >= min(-med_bar_dur, first_onset - 2.0 * med_bar_dur):
        pre_dbs.append(t)
        t -= med_bar_dur
    pre_dbs.reverse()

    post_dbs: list[float] = []
    t = clean_dbs[-1] + med_bar_dur
    while t <= last_offset + 2.0 * med_bar_dur:
        post_dbs.append(t)
        t += med_bar_dur

    all_dbs = np.array(pre_dbs + clean_dbs + post_dbs, dtype=np.float64)

    # Expand to beats for micro onset-phase check
    all_beats_list: list[float] = [float(all_dbs[0])]
    for b in range(all_dbs.size - 1):
        b0, b1 = float(all_dbs[b]), float(all_dbs[b + 1])
        for sub in range(1, beats_per_bar + 1):
            all_beats_list.append(b0 + (b1 - b0) * (sub / float(beats_per_bar)))
    full_beats = np.array(all_beats_list, dtype=np.float64)

    onset_residuals: list[float] = []
    for ev in note_events:
        if float(ev.get("velocity", 70)) < 50:
            continue
        onset = float(ev["onset_time"])
        bi = int(np.searchsorted(full_beats, onset))
        best_diff = 1e9
        for cand in (bi - 1, bi):
            if 0 <= cand < full_beats.size:
                d = onset - float(full_beats[cand])
                if abs(d) < abs(best_diff):
                    best_diff = d
        if abs(best_diff) <= med_beat_dur * 0.22:
            onset_residuals.append(best_diff)
    if len(onset_residuals) >= 16:
        med_res = float(np.median(onset_residuals))
        if 0.015 <= abs(med_res) <= med_beat_dur * 0.16:
            all_dbs = all_dbs + med_res

    # Pick latest neural downbeat <= first_onset + 0.065s (preserves genuine upbeat pickups!)
    bar0_idx = 0
    for i_db in range(all_dbs.size):
        if all_dbs[i_db] <= first_onset + 0.065:
            bar0_idx = i_db
        else:
            break

    lead_shift = float(all_dbs[bar0_idx])
    aligned_dbs = all_dbs[bar0_idx:] - lead_shift
    if aligned_dbs.size < 2:
        return None

    quarters_per_bar = beats_per_bar * (4.0 / float(time_sig[1]))
    min_bar_sec = quarters_per_bar * (60.0 / 240.0)
    max_bar_sec = quarters_per_bar * (60.0 / 40.0)

    bar_starts = [0.0]
    for b in range(1, aligned_dbs.size):
        target_end = float(aligned_dbs[b])
        bar_starts.append(float(np.clip(target_end, bar_starts[-1] + min_bar_sec, bar_starts[-1] + max_bar_sec)))

    beat_grid: list[float] = [0.0]
    for b in range(len(bar_starts) - 1):
        b0, b1 = bar_starts[b], bar_starts[b + 1]
        for sub in range(1, beats_per_bar + 1):
            beat_grid.append(b0 + (b1 - b0) * (sub / float(beats_per_bar)))

    bar_durs = np.diff(bar_starts)
    bpm = round(float(60.0 / (np.median(bar_durs) / quarters_per_bar)), 1)
    return bpm, lead_shift, np.array(beat_grid, dtype=np.float64), time_sig


def track_beats_and_downbeat(
    audio_16k: np.ndarray, note_events: list[dict[str, Any]], vocal_only: bool = False
) -> tuple[float, float, np.ndarray, tuple[int, int]]:
    """
    Studio Neural Beat-Tracking + Automatic Meter & Downbeat Alignment:
    1) Primary Engine: Beat This! (ISMIR 2024 PyTorch Transformer on GPU) — directly predicts
       human rubato beats, true Bar-1 downbeats, and 3/4 vs 4/4 vs 6/8 meters even without drums!
    2) Seamless Fallback: librosa.beat.beat_track + 4-phase downbeat scoring if Beat This! is
       unavailable or clip is too short.
    Returns `(median_bpm, lead_shift, bar_beat_times_sec, (ts_num, ts_den))`.
    """
    import librosa

    if note_events and audio_16k is not None and audio_16k.size >= 16000 * 5:
        try:
            from services.pipeline import get_beat_this_model

            t0 = time.perf_counter()
            beat_model = get_beat_this_model()
            nn_beats, nn_downbeats = beat_model(audio_16k.astype(np.float32), 16000)
            nn_res = _align_bars_from_beats_and_downbeats(
                np.asarray(nn_beats, dtype=np.float64),
                np.asarray(nn_downbeats, dtype=np.float64),
                note_events,
            )
            if nn_res is not None:
                bpm_nn, lead_nn, grid_nn, ts_nn = nn_res
                print(
                    f"[PiaMid AI] Beat This! GPU aligned in {time.perf_counter()-t0:.2f}s "
                    f"(bpm={bpm_nn}, meter={ts_nn[0]}/{ts_nn[1]}, downbeats={len(nn_downbeats)}, lead={lead_nn:+.3f}s)"
                )
                return bpm_nn, lead_nn, grid_nn, ts_nn
        except Exception as exc:
            print(f"[PiaMid AI] Beat This! fallback to librosa: {exc}")

    bpm = 120.0
    beat_times = np.array([], dtype=np.float64)
    try:
        onset_env = librosa.onset.onset_strength(y=audio_16k, sr=16000)
        tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=16000)
        raw_bpm = float(np.atleast_1d(tempo)[0])
        raw_beats = librosa.frames_to_time(beat_frames, sr=16000).astype(np.float64)
        if np.isfinite(raw_bpm) and raw_bpm > 20 and raw_beats.size >= 4:
            # Normalize extreme half/double tempo while keeping exact beat positions synced
            while raw_bpm < 58:
                raw_bpm *= 2.0
                mids = 0.5 * (raw_beats[:-1] + raw_beats[1:])
                interleaved = np.empty(raw_beats.size + mids.size, dtype=np.float64)
                interleaved[0::2] = raw_beats
                interleaved[1::2] = mids
                raw_beats = interleaved
            while raw_bpm > 185:
                raw_bpm /= 2.0
                raw_beats = raw_beats[::2]
            bpm = round(raw_bpm, 1)
            beat_times = raw_beats
    except Exception:
        pass

    beat_dur = 60.0 / max(40.0, min(220.0, bpm))
    if not note_events:
        return bpm, 0.0, np.array([0.0, beat_dur, 2 * beat_dur, 3 * beat_dur, 4 * beat_dur]), (4, 4)

    first_onset = min(float(e["onset_time"]) for e in note_events)
    last_offset = max(float(e["offset_time"]) for e in note_events)

    # Fallback constant grid if beat tracker returned too few beats
    if beat_times.size < 4:
        n_beats = int(np.ceil((last_offset - first_onset) / beat_dur)) + 8
        grid = np.arange(max(5, n_beats), dtype=np.float64) * beat_dur
        lead_shift = max(0.0, first_onset)
        return bpm, lead_shift, grid, (4, 4)

    # Extrapolate beat grid cleanly backwards before first_onset and forwards past last_offset
    pre_beats: list[float] = []
    t = float(beat_times[0]) - beat_dur
    while t >= max(-4 * beat_dur, first_onset - 4 * beat_dur):
        pre_beats.append(t)
        t -= beat_dur
    pre_beats.reverse()

    post_beats: list[float] = []
    t = float(beat_times[-1]) + beat_dur
    while t <= last_offset + 5 * beat_dur:
        post_beats.append(t)
        t += beat_dur

    full_beats = np.concatenate([np.array(pre_beats, dtype=np.float64), beat_times, np.array(post_beats, dtype=np.float64)])

    # Calibrate systematic librosa beat-tracker phase bias against actual piano note onsets
    # (prevents Beat-1 chords from landing ~45-55ms before barlines!)
    onset_residuals: list[float] = []
    for ev in note_events:
        if float(ev.get("velocity", 70)) < 50:
            continue
        onset = float(ev["onset_time"])
        bi = int(np.searchsorted(full_beats, onset))
        best_diff = 1e9
        for cand in (bi - 1, bi):
            if 0 <= cand < full_beats.size:
                d = onset - float(full_beats[cand])
                if abs(d) < abs(best_diff):
                    best_diff = d
        if abs(best_diff) <= beat_dur * 0.22:
            onset_residuals.append(best_diff)
    if len(onset_residuals) >= 16:
        med_res = float(np.median(onset_residuals))
        if abs(med_res) >= 0.015 and abs(med_res) <= beat_dur * 0.18:
            full_beats = full_beats + med_res

    # Score the 4 downbeat phases (beat_idx % 4) across the whole song using note/chord/bass emphasis
    phase_scores = np.zeros(4, dtype=np.float64)
    if vocal_only and audio_16k is not None and audio_16k.size > 16000:
        # In vocal-only mode, anchor downbeat phase to real low-frequency bass/kick energy of the full song
        try:
            from scipy.signal import butter, sosfilt

            sos_low = butter(3, [40.0, 250.0], btype="bandpass", fs=16000, output="sos")
            low_band = sosfilt(sos_low, np.nan_to_num(audio_16k).astype(np.float32))
            low_env = librosa.onset.onset_strength(y=low_band, sr=16000, hop_length=256)
            env_sr = 16000.0 / 256.0
            if low_env.size > 4:
                norm_scale = float(np.percentile(low_env, 95) + 1e-6)
                for bi, bt in enumerate(full_beats):
                    if bt < 0.0:
                        continue
                    c = int(round(bt * env_sr))
                    if 0 <= c < low_env.size:
                        w0 = max(0, c - 3)
                        w1 = min(low_env.size, c + 4)
                        phase_scores[bi % 4] += (float(np.max(low_env[w0:w1])) / norm_scale) * 2.5
        except Exception:
            pass

    tol = beat_dur * 0.16
    beat_idx_arr = np.searchsorted(full_beats, [float(e["onset_time"]) for e in note_events])
    for ev, pos in zip(note_events, beat_idx_arr):
        onset = float(ev["onset_time"])
        best_bi = -1
        best_dist = tol
        for cand in (pos - 1, pos):
            if 0 <= cand < full_beats.size:
                d = abs(onset - full_beats[cand])
                if d < best_dist:
                    best_dist = d
                    best_bi = cand
        if best_bi >= 0:
            vel = float(ev.get("velocity", 70)) / 127.0
            pitch = int(ev.get("midi_note", 60))
            bass_weight = 1.0 if vocal_only else (2.1 if pitch < 58 else 1.0)
            dur_weight = min(2.0, max(0.4, (float(ev["offset_time"]) - onset) / beat_dur))
            phase_scores[best_bi % 4] += vel * bass_weight * dur_weight

    # Pick phase maximizing Beat 1 (1.35x) + Beat 3 (1.0x)
    best_phase = 0
    best_combined = -1.0
    for p in range(4):
        combined = phase_scores[p] * 1.35 + phase_scores[(p + 2) % 4]
        if combined > best_combined:
            best_combined = combined
            best_phase = p

    # Find latest Bar-1 downbeat <= first_onset + 0.06s (preserves real upbeat pickups cleanly!)
    bar0_idx = 0
    for idx_b in range(full_beats.size):
        if idx_b % 4 == best_phase and full_beats[idx_b] <= first_onset + 0.065:
            bar0_idx = idx_b
        elif full_beats[idx_b] > first_onset + 0.065:
            break

    lead_shift = float(full_beats[bar0_idx])
    aligned = full_beats[bar0_idx:] - lead_shift

    # Preserve EXACT real-world bar timestamps (ZERO cumulative drift vs original YouTube audio!)
    # Only guard against degenerate zero/negative intervals without distorting future bar positions.
    num_bars = max(1, (aligned.size - 1) // 4)
    bar_starts = [0.0]
    for b in range(num_bars):
        target_end = float(aligned[(b + 1) * 4])
        # Keep each bar strictly increasing within valid MIDI tempo bounds (40..240 BPM -> 1.0..6.0s/bar)
        min_end = bar_starts[-1] + 1.0
        max_end = bar_starts[-1] + 6.0
        bar_starts.append(float(np.clip(target_end, min_end, max_end)))

    # Expand smoothly to exact per-beat grid aligned to real performance timing
    beat_grid: list[float] = [0.0]
    for b in range(len(bar_starts) - 1):
        b0 = bar_starts[b]
        b1 = bar_starts[b + 1]
        for sub in (1, 2, 3, 4):
            beat_grid.append(b0 + (b1 - b0) * (sub / 4.0))

    # Recompute exact median BPM from real bar durations
    bar_durs = np.diff(bar_starts)
    if bar_durs.size > 0:
        bpm = round(float(60.0 / (np.median(bar_durs) / 4.0)), 1)

    return bpm, lead_shift, np.array(beat_grid, dtype=np.float64), (4, 4)


def detect_key_scale_pcs(notes: list[dict[str, Any]]) -> set[int]:
    """Krumhansl-Schmuckler key estimation returning the 7 diatonic pitch classes of the song."""
    maj_profile = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
    min_profile = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
    hist = np.zeros(12, dtype=np.float64)
    for n in notes:
        if n["velocity"] >= 35:
            dur = max(0.05, n["end"] - n["start"])
            hist[n["pitch"] % 12] += dur * (n["velocity"] / 127.0)
    if hist.sum() < 1e-6:
        return set(range(12))

    best_score = -1e9
    best_pcs = {0, 2, 4, 5, 7, 9, 11}
    for root in range(12):
        rot = np.roll(hist, -root)
        s_maj = float(np.corrcoef(rot, maj_profile)[0, 1])
        if s_maj > best_score:
            best_score = s_maj
            best_pcs = {(root + i) % 12 for i in (0, 2, 4, 5, 7, 9, 11)}
        s_min = float(np.corrcoef(rot, min_profile)[0, 1])
        if s_min > best_score:
            best_score = s_min
            best_pcs = {(root + i) % 12 for i in (0, 2, 3, 5, 7, 8, 10)}
    return best_pcs


def refine_and_split_hands(
    note_events: list[dict[str, Any]],
    lead_shift: float,
    vocal_notes: list[dict[str, Any]] | None = None,
    strict_full_band: bool = False,
    stereo_44k: np.ndarray | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    High-precision musical cleanup & Globally Optimal Stereo-Aware Viterbi DP Hand Separation:
    1) Keeps fast 32nd notes & delicate soft notes (dur >= 32ms, vel >= 14).
    2) Merges micro-bounces (< 28ms same-pitch accidental re-trigger).
    3) Removes pure weak overtone ghosts (+12/+19 semitones, vel <= 24, dur < 90ms
       simultaneous with a loud fundamental vel >= 82).
    4) In full-band mode, suppresses faint out-of-key noise specks from non-piano bleed.
    5) Merges dedicated Vocal Lead Melody notes cleanly into Right Hand (Treble).
    6) Splits accompaniment into Right Hand (Treble) & Left Hand (Bass) via Viterbi DP + Stereo Panning.
    """
    min_vel = 22 if strict_full_band else 14
    min_dur = 0.045 if strict_full_band else 0.032

    valid: list[dict[str, Any]] = []
    for ev in note_events:
        pitch = int(ev["midi_note"])
        onset = max(0.0, float(ev["onset_time"]) - lead_shift)
        offset = max(onset + min_dur, float(ev["offset_time"]) - lead_shift)
        vel = int(max(1, min(127, round(ev["velocity"]))))
        dur = offset - onset
        if 21 <= pitch <= 108 and dur >= min_dur and vel >= min_vel:
            # Slightly soften accompaniment when paired with lead vocal melody so melody sings clearly
            adj_vel = int(round(vel * 0.84)) if vocal_notes else vel
            valid.append(
                {"pitch": pitch, "start": onset, "end": offset, "velocity": max(18, adj_vel), "force_rh": False}
            )

    valid.sort(key=lambda n: (n["start"], n["pitch"]))

    # Merge micro-bounces on the exact same key (< 28ms apart)
    merged: list[dict[str, Any]] = []
    last_by_pitch: dict[int, dict[str, Any]] = {}
    for n in valid:
        prev = last_by_pitch.get(n["pitch"])
        if prev is not None and (n["start"] - prev["start"]) < 0.028:
            prev["end"] = max(prev["end"], n["end"])
            prev["velocity"] = max(prev["velocity"], n["velocity"])
        else:
            if prev is not None and prev["end"] > n["start"]:
                prev["end"] = max(prev["start"] + 0.025, n["start"] - 0.005)
            merged.append(n)
            last_by_pitch[n["pitch"]] = n

    # Filter unmistakable faint overtone ghosts + optional full-band out-of-key noise specks
    scale_pcs = detect_key_scale_pcs(merged) if strict_full_band else set(range(12))
    cleaned: list[dict[str, Any]] = []
    for i, n in enumerate(merged):
        dur = n["end"] - n["start"]
        if strict_full_band and (n["pitch"] % 12) not in scale_pcs and n["velocity"] <= 30 and dur < 0.095:
            continue
        is_ghost = False
        if n["velocity"] <= 24 and dur < 0.09:
            for j in range(max(0, i - 12), min(len(merged), i + 12)):
                if i == j:
                    continue
                other = merged[j]
                if abs(other["start"] - n["start"]) <= 0.018 and other["velocity"] >= 82:
                    interval = n["pitch"] - other["pitch"]
                    if interval in (12, 19):
                        is_ghost = True
                        break
        if not is_ghost:
            cleaned.append(n)

    # Prepare dedicated vocal melody notes (forced to Right Hand, deduplicating collisions)
    forced_rh_notes: list[dict[str, Any]] = []
    if vocal_notes:
        for ev in vocal_notes:
            pitch = int(ev["midi_note"])
            onset = max(0.0, float(ev["onset_time"]) - lead_shift)
            offset = max(onset + 0.05, float(ev["offset_time"]) - lead_shift)
            vel = int(max(72, min(112, round(ev["velocity"]))))
            forced_rh_notes.append(
                {"pitch": pitch, "start": onset, "end": offset, "velocity": vel, "force_rh": True}
            )
        # Drop accompaniment notes that collide directly with vocal melody pitch within 45ms
        if forced_rh_notes:
            deduped: list[dict[str, Any]] = []
            for n in cleaned:
                collides = any(
                    v["pitch"] == n["pitch"] and abs(v["start"] - n["start"]) <= 0.045
                    for v in forced_rh_notes
                )
                if not collides:
                    deduped.append(n)
            cleaned = deduped

    # Globally Optimal Stereo-Aware Viterbi DP Hand Separation
    rh_notes, lh_notes = split_hands_viterbi(
        cleaned,
        stereo_44k=stereo_44k,
        sr=44100,
        lead_shift=lead_shift,
    )

    if forced_rh_notes:
        rh_notes.extend(forced_rh_notes)
        rh_notes.sort(key=lambda n: (n["start"], n["pitch"]))

    return rh_notes, lh_notes


def write_two_track_midi(
    out_mid: Path,
    rh_notes: list[dict[str, Any]],
    lh_notes: list[dict[str, Any]],
    pedal_events: list[dict[str, Any]],
    bpm: float,
    lead_shift: float,
    beat_grid_sec: np.ndarray | None = None,
    single_track_name: str | None = None,
    time_sig: tuple[int, int] = (4, 4),
) -> None:
    """
    Writes a Type-1 MIDI with a beat-locked per-bar Tempo Map & exact Time Signature (3/4, 4/4, 6/8):
    - Real-time playback stays 100% faithful to live human rubato.
    - Every MIDI tick aligns cleanly to real musical downbeats so sheet music stays dead-on barlines!
    """
    from mido import Message, MetaMessage, MidiFile, MidiTrack

    ts_num, ts_den = time_sig
    beats_per_bar = max(2, int(ts_num))
    quarters_per_step = 4.0 / float(max(1, ts_den))
    quarters_per_bar = beats_per_bar * quarters_per_step

    ticks_per_beat = 480  # MIDI ticks per quarter note
    ticks_per_step = ticks_per_beat * quarters_per_step
    ticks_per_bar = int(round(ticks_per_beat * quarters_per_bar))

    fallback_mpb = int(round(60_000_000 / max(30.0, min(240.0, bpm))))
    fallback_tps = ticks_per_beat * (1_000_000.0 / fallback_mpb)

    use_grid = beat_grid_sec is not None and beat_grid_sec.size >= beats_per_bar + 1
    beat_ticks_arr = (
        np.arange(beat_grid_sec.size, dtype=np.float64) * ticks_per_step if use_grid else None
    )

    def sec_to_tick(sec: float) -> int:
        s = max(0.0, sec)
        if use_grid and beat_grid_sec is not None and beat_ticks_arr is not None:
            if s <= float(beat_grid_sec[-1]):
                return max(0, int(round(float(np.interp(s, beat_grid_sec, beat_ticks_arr)))))
            extra_sec = s - float(beat_grid_sec[-1])
            return max(0, int(round(float(beat_ticks_arr[-1]) + extra_sec * fallback_tps)))
        return max(0, int(round(s * fallback_tps)))

    midi_file = MidiFile(type=1, ticks_per_beat=ticks_per_beat)

    # Track 0: Zero-Drift Per-Bar Tempo Map & Exact Time Signature
    # Writes exact per-bar tempo with cumulative rounding-error compensation so tick->sec matches real audio to <0.5ms!
    meta_track = MidiTrack()
    meta_track.append(MetaMessage("time_signature", numerator=ts_num, denominator=ts_den, time=0))
    if use_grid and beat_grid_sec is not None:
        num_bars = (beat_grid_sec.size - 1) // beats_per_bar
        prev_tick = 0
        last_mpb = -1
        written_sec = 0.0
        for b in range(num_bars):
            bar_tick = b * ticks_per_bar
            target_bar_end = float(beat_grid_sec[(b + 1) * beats_per_bar])
            needed_bar_dur = max(0.4, target_bar_end - written_sec)
            mpb = int(round(max(250_000, min(1_500_000, (needed_bar_dur / quarters_per_bar) * 1_000_000.0))))
            if b == 0 or mpb != last_mpb:
                meta_track.append(MetaMessage("set_tempo", tempo=mpb, time=bar_tick - prev_tick))
                prev_tick = bar_tick
                last_mpb = mpb
            written_sec += (quarters_per_bar * mpb) / 1_000_000.0
    else:
        meta_track.append(MetaMessage("set_tempo", tempo=fallback_mpb, time=0))
    meta_track.append(MetaMessage("end_of_track", time=0))
    midi_file.tracks.append(meta_track)

    def build_note_track(
        name: str, notes: list[dict[str, Any]], include_pedals: bool = False
    ) -> MidiTrack:
        tr = MidiTrack()
        tr.append(MetaMessage("track_name", name=name, time=0))
        tr.append(Message("program_change", channel=0, program=0, time=0))

        events: list[tuple[int, int, Message]] = []
        for n in notes:
            t_on = sec_to_tick(n["start"])
            t_off = max(t_on + 12, sec_to_tick(n["end"]))
            events.append(
                (t_on, 1, Message("note_on", channel=0, note=n["pitch"], velocity=n["velocity"], time=0))
            )
            events.append(
                (t_off, 0, Message("note_off", channel=0, note=n["pitch"], velocity=0, time=0))
            )

        if include_pedals and pedal_events:
            for pe in pedal_events:
                t_on = sec_to_tick(float(pe["onset_time"]) - lead_shift)
                t_off = max(t_on + 12, sec_to_tick(float(pe["offset_time"]) - lead_shift))
                events.append(
                    (t_on, 2, Message("control_change", channel=0, control=64, value=127, time=0))
                )
                events.append(
                    (t_off, 0, Message("control_change", channel=0, control=64, value=0, time=0))
                )

        events.sort(key=lambda item: (item[0], item[1]))
        prev_tick = 0
        for tick, _prio, msg in events:
            delta = max(0, tick - prev_tick)
            prev_tick = tick
            tr.append(msg.copy(time=delta))

        tr.append(MetaMessage("end_of_track", time=0))
        return tr

    if single_track_name and not lh_notes:
        midi_file.tracks.append(build_note_track(single_track_name, rh_notes, include_pedals=False))
    else:
        midi_file.tracks.append(build_note_track("Right Hand", rh_notes, include_pedals=False))
        midi_file.tracks.append(build_note_track("Left Hand", lh_notes, include_pedals=True))
    midi_file.save(str(out_mid))
