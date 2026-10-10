# The twin's narration for one video, in the creator's cloned voice (Chatterbox Multilingual,
# Hindi pack, MIT; every file carries Resemble's inaudible PerTh watermark).
#   python voice.py <speech.json> <ref.wav> <outdir> [voice-note.wav]
# What it does, and what it cannot decide:
#   - reference: ref.wav as given (a curated excerpt from the reference kit, with its transcript);
#     with a whole voice note instead, the most continuous 10 s whose pitch is closest to his usual
#     pitch is cut out (representative, not the "liveliest": pitch width is not identity);
#   - job["takes"] takes per unit (default 2 for a first proof, at most 6); kept: the take a
#     Hinglish recogniser understands best, then one inside his own measured pace range
#     (job["paceRange"], words/s from his real recordings) if given. Recogniser match, pitch and
#     pace are diagnostics; whether it sounds like him and talks naturally needs listening;
#   - no time-stretching by default. job["allowSpeedUp"] = true may bring a slow non-hook unit up
#     to job["paceRange"][0] (at most 15 %, pitch and formants kept); hook scenes (scene 0 or
#     "hook": true) are never stretched, and the unstretched narration is always written too;
#   - units are what speech.json lists (a connected thought may hold several sentences); the gap
#     after each is its "pauseAfter" seconds when given, else a short preset.
# Writes narration.wav, markers.json, voice-report.json, sentences.json and, when anything was
# stretched, narration-unstretched.wav + markers-unstretched.json + sentences-unstretched.json.
import json
import os
import re
import subprocess
import sys

import librosa
import numpy as np
import soundfile as sf
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # voice_rules.py ships beside it
sys.path.insert(0, '/tmp/cb-space')
from chatterbox.src.chatterbox.tts import ChatterboxTTS  # noqa: E402
from transformers import pipeline  # noqa: E402
from voice_rules import MAX_TEMPO, choose_take, stretch_tempo  # noqa: E402

job, ref, out = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3]
note = sys.argv[4] if len(sys.argv) > 4 else None
TAKES = max(1, min(6, int(job.get('takes', 2))))
PACE = job.get('paceRange')  # [low, high] words/s measured on his real speech, or None
ALLOW_SPEED_UP = bool(job.get('allowSpeedUp', False)) and bool(PACE)
# (exaggeration, cfg_weight) per take: more exaggeration = livelier; lower cfg = quicker, freer pacing.
GRID = {
    'intense': [(0.8, 0.3), (0.9, 0.3), (0.7, 0.35), (0.85, 0.4), (0.75, 0.3), (0.95, 0.35)],
    'high': [(0.7, 0.3), (0.8, 0.3), (0.65, 0.35), (0.75, 0.4), (0.85, 0.35), (0.7, 0.4)],
    'normal': [(0.6, 0.35), (0.7, 0.3), (0.55, 0.4), (0.65, 0.35), (0.75, 0.3), (0.6, 0.4)],
    'calm': [(0.5, 0.4), (0.6, 0.35), (0.55, 0.45), (0.65, 0.4), (0.5, 0.35), (0.6, 0.45)],
}
GAPS = {'short': 0.14, 'long': 0.28, 'scene': 0.32, 'end': 0.0}
JITTER = np.random.default_rng(11)


def semitone_track(x, sr):
    f0, voiced, _ = librosa.pyin(x, fmin=65, fmax=320, sr=sr, frame_length=1024, hop_length=256)
    f0 = f0[voiced & np.isfinite(f0)]
    return 12 * np.log2(f0 / 100.0) if len(f0) else np.array([])


def pitch_range(x, sr):
    st = semitone_track(x, sr)
    return float(np.percentile(st, 90) - np.percentile(st, 10)) if len(st) > 10 else 0.0


report = {'reference': {'file': os.path.basename(ref), 'how': 'given'}, 'sentences': [],
          'listening': 'pending: identity, accent, Hindi/English pronunciation, questions and pauses need a person',
          'settings': {'takes': TAKES, 'paceRange': PACE, 'allowSpeedUp': ALLOW_SPEED_UP}}
if note:
    # The most continuous 10 s of the voice note whose median pitch is nearest his usual pitch.
    y, sr = librosa.load(note, sr=16000, mono=True)
    f0, voiced, _ = librosa.pyin(y, fmin=65, fmax=320, sr=sr, frame_length=1024, hop_length=256)
    hop = 256 / sr
    usual = float(np.nanmedian(np.where(voiced, f0, np.nan)))
    best = None
    for start in np.arange(0, max(0.0, len(y) / sr - 10) + 0.01, 0.5):
        a, b = int(start / hop), int((start + 10) / hop)
        v = voiced[a:b] & np.isfinite(f0[a:b])
        if v.mean() < 0.45:
            continue
        off = abs(12 * np.log2(float(np.median(f0[a:b][v])) / usual))
        key = (round(float(v.mean()), 2), -off)
        if best is None or key > best[1]:
            best = (float(start), key, float(v.mean()), off)
    if best:
        full, fsr = librosa.load(note, sr=None, mono=True)
        clip = full[int(best[0] * fsr): int((best[0] + 10) * fsr)]
        fade = int(0.02 * fsr)
        clip[:fade] *= np.linspace(0, 1, fade)
        clip[-fade:] *= np.linspace(1, 0, fade)
        ref = '/tmp/ref-lively.wav'
        sf.write(ref, clip, fsr)
        report['reference'] = {'how': 'auto-picked from the voice note: listen before trusting it', 'start': best[0], 'voiced': round(best[2], 2), 'pitchOffUsualSt': round(best[3], 2)}
        print('reference window', report['reference'], flush=True)

tts = ChatterboxTTS.from_pretrained('cuda')
SR = tts.sr
asr = pipeline('automatic-speech-recognition', model='Oriserve/Whisper-Hindi2Hinglish-Prime', torch_dtype=torch.float16, device='cuda:0')


def skeleton(text):
    # Hinglish spellings vary (sirf/sirph, jawab/javaab): compare consonant skeletons.
    t = text.lower().replace('ph', 'f').replace('v', 'w').replace('z', 'j')
    t = re.sub(r'[^a-z0-9]', '', t)
    t = re.sub(r'[aeiouy]', '', t)
    return re.sub(r'(.)\1+', r'\1', t)


def similarity(a, b):
    if not a or not b:
        return 0.0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return 1 - prev[-1] / max(len(a), len(b))


def trim(x, thr=0.01, pad=0.04):
    idx = np.where(np.abs(x) > thr)[0]
    if not len(idx):
        return x
    p = int(pad * SR)
    return x[max(0, idx[0] - p): idx[-1] + p]


def to16k(x):
    return librosa.resample(x, orig_sr=SR, target_sr=16000).astype(np.float32)


def longest_pause(x):
    # A gap of more than ~0.6 s inside one sentence sounds like a stumble.
    env = np.convolve(np.abs(x), np.ones(int(0.02 * SR)) / int(0.02 * SR), mode='same')
    quiet = env < 0.008
    run = best = 0
    for q in quiet:
        run = run + 1 if q else 0
        best = max(best, run)
    return best / SR


def speed_up(x, tempo):
    # Rubber Band keeps pitch and formants (his voice stays his); atempo if the build lacks it.
    sf.write('/tmp/in.wav', x, SR)
    for af in [f'rubberband=tempo={tempo:.4f}:pitchq=quality:formant=preserved', f'atempo={tempo:.4f}']:
        r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', '/tmp/in.wav', '-af', af, '/tmp/out.wav'], capture_output=True)
        if r.returncode == 0:
            y, _ = sf.read('/tmp/out.wav', dtype='float32')
            return y, af.split('=')[0]
    return x, 'none'


pieces, markers, sentences, t = [], [], [], 0.0
raw_pieces, gaps = [], []  # the same units unstretched, for the timing baseline
for si, scene in enumerate(job['scenes']):
    markers.append(round(t, 3))
    grid = GRID.get(scene.get('energy', 'normal'), GRID['normal'])[:TAKES]
    hook = si == 0 or bool(scene.get('hook'))
    for k, sent in enumerate(scene['sentences']):
        n_words = len(sent['roman'].split())
        takes = []
        for take, (ex, cfg) in enumerate(grid):
            torch.manual_seed(1000 * si + 10 * k + take)
            wav = tts.generate(sent['speech'], language_id='hi', audio_prompt_path=ref, exaggeration=ex, cfg_weight=cfg, temperature=0.75)
            x = trim(wav.squeeze().cpu().numpy().astype(np.float32))
            x16 = to16k(x)
            heard = asr({'raw': x16, 'sampling_rate': 16000}, generate_kwargs={'task': 'transcribe', 'language': 'en'})['text']
            sim = similarity(skeleton(heard), skeleton(sent['roman']))
            rate = n_words / max(len(x) / SR, 0.1)
            spread = pitch_range(x16, 16000)
            gap = longest_pause(x)
            takes.append({'x': x, 'heard': heard.strip(), 'sim': sim, 'rate': rate, 'spread': spread, 'gap': gap, 'ex': ex, 'cfg': cfg})
        # Intelligibility first, then his own pace range if known; no pitch reward (voice_rules.py).
        best = choose_take(takes, PACE)
        raw = best['x']
        x, how = raw, 'none'
        tempo = stretch_tempo(best['rate'], hook, ALLOW_SPEED_UP, PACE, MAX_TEMPO)
        if tempo != 1.0:
            x, how = speed_up(x, tempo)
        seconds = len(x) / SR
        raw_pieces.append((si, sent['roman'], raw))
        sentences.append({'scene': si, 'roman': sent['roman'], 'start': round(t, 3), 'end': round(t + seconds, 3), 'words': None})
        report['sentences'].append({
            'scene': si, 'roman': sent['roman'], 'heard': best['heard'], 'sim': round(best['sim'], 3),
            'exaggeration': best['ex'], 'cfg': best['cfg'], 'pitchRangeSt_diagnostic': round(best['spread'], 2), 'hook': hook,
            'rate': round(best['rate'], 2), 'tempo': round(tempo, 3), 'stretch': how, 'finalRate': round(n_words / seconds, 2),
            'all': [[round(z['sim'], 2), round(z['spread'], 1), round(z['rate'], 2), round(z['score'], 3)] for z in takes],
        })
        print(json.dumps(report['sentences'][-1], ensure_ascii=False), flush=True)
        pieces.append(x)
        gap = float(sent['pauseAfter']) if isinstance(sent.get('pauseAfter'), (int, float)) else GAPS.get(sent.get('pause'), 0.2) * float(JITTER.uniform(0.85, 1.2))
        gaps.append(gap)
        pieces.append(np.zeros(int(gap * SR), np.float32))
        t += seconds + gap

def finish(parts, suffix):
    v = np.concatenate(parts)
    v = v / max(1e-6, np.abs(v).max()) * 0.89
    # A faint, slightly warm room tone (about -60 dBFS), as any real room has under a voice.
    rng = np.random.default_rng(7)
    room = np.convolve(rng.standard_normal(len(v)).astype(np.float32), np.ones(8, np.float32) / 8, mode='same')
    room *= 10 ** (-60 / 20) / max(1e-9, np.sqrt(np.mean(room ** 2)))
    sf.write(f'{out}/narration{suffix}.wav', v + room, SR, subtype='PCM_16')
    return v


voice = finish(pieces, '')
json.dump({'markers': markers[1:], 'sceneStarts': markers, 'seconds': round(len(voice) / SR, 3)}, open(f'{out}/markers.json', 'w'))
if any(r['tempo'] != 1.0 for r in report['sentences']):
    # The untouched timing baseline: the same takes and gaps without any stretching.
    parts, base_sents, base_starts, tb, last = [], [], [], 0.0, None
    for (si, roman, raw), gap in zip(raw_pieces, gaps):
        if si != last:
            base_starts.append(round(tb, 3))
            last = si
        base_sents.append({'scene': si, 'roman': roman, 'start': round(tb, 3), 'end': round(tb + len(raw) / SR, 3), 'words': None})
        parts += [raw, np.zeros(int(gap * SR), np.float32)]
        tb += len(raw) / SR + gap
    finish(parts, '-unstretched')
    json.dump({'markers': base_starts[1:], 'sceneStarts': base_starts, 'seconds': round(tb, 3)}, open(f'{out}/markers-unstretched.json', 'w'))
    json.dump(base_sents, open(f'{out}/sentences-unstretched.json', 'w'), indent=1, ensure_ascii=False)
json.dump(report, open(f'{out}/voice-report.json', 'w'), indent=1, ensure_ascii=False)
json.dump(sentences, open(f'{out}/sentences.json', 'w'), indent=1, ensure_ascii=False)
words = sum(len(s['roman'].split()) for s in sentences)
print('narration', round(len(voice) / SR, 1), 's;', round(words / (len(voice) / SR), 2), 'words/s overall', flush=True)
