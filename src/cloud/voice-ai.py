# AI voice clean-up for the cloud render (ClearVoice MossFormer2_SE_48K, Apache-2.0): removes room
# noise from your own recordings before the app's usual clean-up runs. It removes noise only; it
# does not regenerate or change your voice. Runs in its own Python environment (ClearVoice pins
# older libraries than the cut-out uses).
#   python voice-ai.py <request.json>   request: {"ffmpeg": path, "files": [path, ...], "report": path}
# Each file is replaced in place by the same file with the cleaned voice: the picture is copied
# untouched, the voice is re-aligned to the original to the sample (lip sync), and a result that
# looks wrong (much quieter speech, or no speech left) is not used.
import hashlib
import json
import os
import subprocess
import sys
import time

import numpy as np
import soundfile as sf

RATE = 48000
MAX_LAG = int(0.05 * RATE)  # an enhancer may shift audio by a few ms; more would be a fault
# The model, pinned (14 Oct): one Hugging Face commit and its weights' sha256. ClearVoice would otherwise download the
# repo's latest files, and loading the weights runs pickled code. It looks for them in this folder (relative to the
# working folder) and downloads nothing when they are already there.
MODEL_REPO = 'alibabasglab/MossFormer2_SE_48K'
MODEL_REVISION = 'eff8c97925c8bec812af707814b3e5d777fd4503'
MODEL_DIR = os.path.join('checkpoints', 'MossFormer2_SE_48K')
MODEL_FILE = 'last_best_checkpoint.pt'
MODEL_SHA256 = '03692b9f773bbd6bb43b9c5a41f96b1e28affd66e13796b7bec66ad3d8b227c6'


def fetch_model():
    from huggingface_hub import snapshot_download
    snapshot_download(repo_id=MODEL_REPO, revision=MODEL_REVISION, local_dir=MODEL_DIR, allow_patterns=['last_best_checkpoint', MODEL_FILE])
    with open(os.path.join(MODEL_DIR, 'last_best_checkpoint')) as f:
        named = f.readline().strip()
    if named != MODEL_FILE:
        raise SystemExit(f'voice model names {named!r}, not {MODEL_FILE}: not used')
    h = hashlib.sha256()
    with open(os.path.join(MODEL_DIR, MODEL_FILE), 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    if h.hexdigest() != MODEL_SHA256:
        raise SystemExit('voice model does not match the pinned file: not used')


def ff(ffmpeg, *args):
    subprocess.run([ffmpeg, '-hide_banner', '-nostdin', '-v', 'error', '-y', *args], check=True)


def rms_db(x):
    return float(20 * np.log10(np.sqrt(np.mean(np.square(x))) + 1e-9))


def speech_db(x):
    # Loudness of the speech: the 90th percentile of 50 ms window levels.
    w = RATE // 20
    n = len(x) // w
    if n < 4:
        return rms_db(x), rms_db(x)
    levels = 20 * np.log10(np.sqrt(np.mean(np.square(x[: n * w].reshape(n, w)), axis=1)) + 1e-9)
    return float(np.percentile(levels, 90)), float(np.percentile(levels, 10))


def lag_of(a, b):
    # How many samples b trails a (cross-correlation over the first 20 s, within ±50 ms).
    n = min(len(a), len(b), 20 * RATE)
    a, b = a[:n] - a[:n].mean(), b[:n] - b[:n].mean()
    size = 1 << (2 * n - 1).bit_length()
    corr = np.fft.irfft(np.fft.rfft(b, size) * np.conj(np.fft.rfft(a, size)), size)
    corr = np.concatenate([corr[-MAX_LAG:], corr[: MAX_LAG + 1]])
    return int(np.argmax(corr)) - MAX_LAG


def main():
    req = json.load(open(sys.argv[1]))
    ffmpeg = req['ffmpeg']
    t0 = time.time()
    fetch_model()
    from clearvoice import ClearVoice
    cv = ClearVoice(task='speech_enhancement', model_names=['MossFormer2_SE_48K'])
    report = {'model': 'MossFormer2_SE_48K', 'loadSeconds': round(time.time() - t0, 1), 'files': {}}
    for path in req['files']:
        entry = {'applied': False}
        report['files'][os.path.basename(path)] = entry
        base = path + '.voice'
        try:
            src, out = base + '.in.wav', base + '.out.wav'
            ff(ffmpeg, '-i', path, '-vn', '-ac', '1', '-ar', str(RATE), '-c:a', 'pcm_s16le', src)
            orig, _ = sf.read(src, dtype='float32')
            t = time.time()
            cleaned = cv(input_path=src, online_write=False)
            cleaned = np.asarray(cleaned, dtype=np.float32).reshape(-1)
            entry['seconds'] = round(time.time() - t, 2)
            lag = lag_of(orig, cleaned)
            cleaned = cleaned[lag:] if lag > 0 else np.concatenate([np.zeros(-lag, np.float32), cleaned])
            cleaned = np.pad(cleaned, (0, max(0, len(orig) - len(cleaned))))[: len(orig)]
            (s_in, n_in), (s_out, n_out) = speech_db(orig), speech_db(cleaned)
            entry.update({'lagMs': round(lag / RATE * 1000, 2), 'speechDb': [round(s_in, 1), round(s_out, 1)], 'noiseDb': [round(n_in, 1), round(n_out, 1)]})
            if s_out < s_in - 12 or s_out < -60:
                entry['reason'] = 'the cleaned speech came out much quieter: the original is kept'
                continue
            sf.write(out, cleaned, RATE, subtype='PCM_16')
            tmp = base + os.path.splitext(path)[1]
            if req.get('video', {}).get(path):
                # Picture copied as is (rotation and colour tags kept); only the sound is replaced.
                ff(ffmpeg, '-i', path, '-i', out, '-map', '0:v:0', '-map', '1:a:0', '-map_metadata', '0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', tmp)
            else:
                ff(ffmpeg, '-i', out, tmp)
            os.replace(tmp, path)
            entry['applied'] = True
        except Exception as e:  # one file failing keeps its original sound; the render goes on
            entry['reason'] = f'{type(e).__name__}: {e}'[:300]
        finally:
            for f in (base + '.in.wav', base + '.out.wav'):
                if os.path.exists(f):
                    os.remove(f)
    json.dump(report, open(req['report'], 'w'), indent=1)
    print(json.dumps({k: v for k, v in report.items() if k != 'files'} | {'applied': sum(1 for e in report['files'].values() if e['applied'])}), flush=True)


main()
