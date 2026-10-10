# Voice-source survey of recordings (read-only, signal only: nobody listens here, so nothing
# here says whether the voice is clean, natural or a good clone reference).
# Quietest-10 % level, speech level, their gap, speech share and pauses, clipping, high-band energy,
# the spectrum of the quiet frames, speaking pitch (octave jumps folded) and the densest-speech
# 10 s windows. Needs Python with numpy and FFmpeg on PATH.
#   python -I audio.py <media> [<media> ...]
import json
import subprocess
import sys

import numpy as np

SR = 16000


def load(path, sr):
    pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', str(sr), '-f', 's16le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(pcm, np.int16).astype(np.float32) / 32768


def f0_track(x):
    out = []
    for i in range(0, len(x) - 1024, 160):
        w = x[i:i + 1024] * np.hanning(1024)
        if np.sqrt(np.mean(w ** 2)) < 0.004:
            out.append(np.nan)
            continue
        ac = np.correlate(w, w, 'full')[1023:]
        lo, hi = SR // 320, SR // 70
        lag = lo + np.argmax(ac[lo:hi])
        out.append(SR / lag if ac[lag] > 0.35 * ac[0] else np.nan)
    return np.array(out)


for path in sys.argv[1:]:
    s = load(path, SR)
    full = load(path, 48000)
    hop = 160
    db = np.array([10 * np.log10(np.mean(s[i:i + 400] ** 2) + 1e-10) for i in range(0, len(s) - 400, hop)])
    floor, loud = np.percentile(db, 10), np.percentile(db, 95)
    speech = db > floor + 9  # 9 dB over the quietest 10 %: gaps between phrases count as pauses
    pauses, start = [], None
    for i, sp in enumerate(speech):
        t = i * hop / SR
        if not sp and start is None:
            start = t
        if sp and start is not None:
            if t - start >= 0.25:
                pauses.append(round(t - start, 2))
            start = None
    spec = np.abs(np.fft.rfft(full[: len(full) // 4096 * 4096].reshape(-1, 4096) * np.hanning(4096), axis=1)) ** 2
    freqs = np.fft.rfftfreq(4096, 1 / 48000)
    tot = spec.sum()
    band = lambda a, b: spec[:, (freqs >= a) & (freqs < b)].sum() / tot
    f0 = f0_track(s)
    med = np.nanmedian(f0)
    f0 = np.where(f0 > 1.7 * med, f0 / 2, np.where(f0 < 0.6 * med, f0 * 2, f0))  # octave-jump fold
    v = f0[~np.isnan(f0)]
    st = 12 * np.log2(v / np.median(v))
    wins = []
    for a in np.arange(0, len(s) / SR - 10, 0.5):
        i0, i1 = int(a * SR / hop), int((a + 10) * SR / hop)
        wins.append((round(float(a), 1), round(float(speech[i0:i1].mean()), 2)))
    dense = []
    for w in sorted(wins, key=lambda w: -w[1]):
        if w[1] >= 0.7 and all(abs(w[0] - p[0]) >= 10 for p in dense):
            dense.append(w)
        if len(dense) == 3:
            break
    quiet = np.array([np.abs(np.fft.rfft(s[i * hop:i * hop + 1024] * np.hanning(1024))) ** 2 for i in np.where(db < floor + 2)[0] if i * hop + 1024 < len(s)])
    qf = np.fft.rfftfreq(1024, 1 / SR)
    qs = quiet.mean(0) / quiet.mean(0).sum()
    print(json.dumps({
        'file': path.replace('\\', '/').split('/')[-1], 'dur_s': round(len(s) / SR, 1),
        'quietest10_db': round(float(floor), 1), 'speech_p95_db': round(float(loud), 1), 'gap_db': round(float(loud - floor), 1),
        'quiet_spectrum_share': {'<150': round(float(qs[qf < 150].sum()), 2), '150-1k': round(float(qs[(qf >= 150) & (qf < 1000)].sum()), 2),
                                 '1k-4k': round(float(qs[(qf >= 1000) & (qf < 4000)].sum()), 2), '>4k': round(float(qs[qf >= 4000].sum()), 2)},
        'speech_share': round(float(speech.mean()), 2), 'pauses_ge_0.25s': len(pauses), 'pause_median_s': float(np.median(pauses)) if pauses else None,
        'clipped_samples': int(np.sum(np.abs(full) > 0.999)),
        'band_share_4k_8k': round(float(band(4000, 8000)), 4), 'band_share_8k_16k': round(float(band(8000, 16000)), 5),
        'f0_median_hz': round(float(np.median(v)), 1), 'pitch_p25_p75_st': [round(float(np.percentile(st, 25)), 1), round(float(np.percentile(st, 75)), 1)],
        'densest_10s_windows(start, speech_share)': dense,
    }))
