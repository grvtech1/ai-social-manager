# IndicF5 voice synthesis + take picking + join on a free Kaggle T4 (Wave H2, 24 Oct 2026).
# Runs completely inside Kaggle; no data leaves the creator's own private dataset.
#
# Dataset inputs (in /kaggle/input/<dataset-name>/):
#   ref.wav       — creator's reference clip (10-60 s, his real voice)
#   units.json    — {"units": [{"id": "u01", "text": "<Devanagari narration>"}]}
#   run_meta.json — {"runId", "contentId", "versionId", "refText": the transcript of ref.wav (required)}
#
# Tunables: optional run_meta.json keys, else env vars (Kaggle itself sets none), else the default:
#   seeds — comma-separated seeds (default "7,21,42")
#   nfe   — diffusion steps (default 32)
#   speed — synthesis speed (default 1.0)
#   cfg   — classifier-free guidance (default 2.0)
#
# Outputs (/kaggle/working/out/):
#   vo.wav            — final assembled narration (48 kHz, mono, PCM16)
#   vo_timeline.json  — {"scenes": [{"id","start","end"}], "words": {"<sceneId>": [{"text","start","end"}]}}
#   report.json       — run metadata, timing, outcome
#   run.log           — human-readable log

import difflib
import glob
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
import traceback
import unicodedata

OUT = '/kaggle/working/out'
os.makedirs(OUT, exist_ok=True)
LOG = open(f'{OUT}/run.log', 'a')
t0 = time.time()
rep = {'steps': {}}

WEIGHTS_SHA256 = 'ba7f3671180fb7784e24bd1dafc96e729a38ce02e7f6d3877cdef32525a1865c'
VOCAB_BLOB_SHA1 = '65db6313e8830d8a31b2ae46f15d8487456c1a8d'

# Per-unit gap (seconds) when building the narration.
GAP_IN_SCENE = 0.25   # consecutive units in the same scene
GAP_CROSS = 0.45      # units in different scenes
LEAD_KEEP = 0.04      # silence kept before the first speech segment
PAUSE_MAX = 0.30      # inner pauses are capped at this
CROSSFADE_MS = 12     # crossfade at each splice (milliseconds)


def say(m):
    line = f'{time.time() - t0:7.1f}s {m}'
    print(line, flush=True)
    LOG.write(line + '\n')
    LOG.flush()


def sh(cmd):
    say('$ ' + cmd[:200])
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    LOG.write(r.stdout[-3000:] + r.stderr[-3000:] + '\n')
    if r.returncode:
        raise RuntimeError(f'failed ({r.returncode}): {r.stderr[-1200:]}')


def find(name):
    hits = glob.glob(f'/kaggle/input/**/{name}', recursive=True)
    if not hits:
        raise FileNotFoundError(name)
    return hits[0]


def norm(text):
    """Compare spoken words: NFC, no punctuation, no spaces, nukta and chandrabindu folded."""
    text = unicodedata.normalize('NFD', text)
    text = text.replace('़', '').replace('ँ', 'ं')
    text = unicodedata.normalize('NFC', text)
    return re.sub(r'[\s.,!?।॥\-"\'():;]', '', text)


def save_report():
    json.dump(rep, open(f'{OUT}/report.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)


def syllables(word):
    """Rough akshara count of a Devanagari word for proportional word-time assignment."""
    w = word.replace('_', ' ')
    n = 0
    for i, ch in enumerate(w):
        cp = ord(ch)
        is_consonant = (0x0915 <= cp <= 0x0939)
        is_vowel = (0x0905 <= cp <= 0x0914 or 0x0911 <= cp <= 0x0912)
        if is_consonant or is_vowel:
            nxt = w[i + 1] if i + 1 < len(w) else ''
            if nxt != '्':   # not followed by virama
                n += 1
    return max(1, n)


try:
    import numpy as np
except ImportError:
    sh(f'{sys.executable} -m pip install -q numpy')
    import numpy as np

try:
    import soundfile as sf
except ImportError:
    sh(f'{sys.executable} -m pip install -q soundfile')
    import soundfile as sf


def load_wav(path_):
    data, sr = sf.read(path_, dtype='float32')
    if data.ndim > 1:
        data = data.mean(axis=1)
    return data, sr


def env_db(x, sr, hop=0.01):
    n = int(sr * hop)
    m = len(x) // n
    if m == 0:
        return np.array([-90.0])
    rms = np.sqrt((x[:m * n].reshape(m, n) ** 2).mean(axis=1) + 1e-12)
    return 20 * np.log10(rms + 1e-9)


def speech_segments(db_vals, thr, min_pause=0.12):
    """Speech segments [(a, b)] in seconds, split at pauses of at least min_pause."""
    speech = db_vals > thr
    idx = np.where(speech)[0]
    if len(idx) == 0:
        return [(0.0, len(db_vals) * 0.01)]
    segs, start, prev = [], idx[0], idx[0]
    for i in idx[1:]:
        if (i - prev) * 0.01 >= min_pause:
            segs.append((start * 0.01, (prev + 1) * 0.01))
            start = i
        prev = i
    segs.append((start * 0.01, (prev + 1) * 0.01))
    return segs


def assign_tokens(tokens, segs):
    """Assign tokens to speech segments proportionally by syllable count."""
    n, m = len(tokens), len(segs)
    if n == 0 or m == 0:
        return []
    w = np.array([syllables(t.get('dev', t.get('rom', 'x'))) + 0.6 for t in tokens])
    cw = np.concatenate([[0], np.cumsum(w)]) / w.sum()
    d = np.array([b - a for a, b in segs])
    cd = np.concatenate([[0], np.cumsum(d)]) / d.sum()
    INF = 1e18
    best = np.full((m + 1, n + 1), INF)
    back = np.zeros((m + 1, n + 1), int)
    best[0, 0] = 0.0
    for j in range(1, m + 1):
        for i in range(1, n + 1):
            for k in range(j - 1, i):
                if best[j - 1, k] >= INF:
                    continue
                share_err = ((cw[i] - cw[k]) - (cd[j] - cd[j - 1])) ** 2
                v = best[j - 1, k] + share_err
                if v < best[j, i]:
                    best[j, i], back[j, i] = v, k
    if best[m, n] >= INF:
        # Fallback: merge segments and try again.
        merged = [(segs[0][0], segs[-1][1])]
        return assign_tokens(tokens, merged)
    groups, i = [], n
    for j in range(m, 0, -1):
        k = back[j, i]
        groups.append((k, i))
        i = k
    groups.reverse()
    out = [None] * n
    for (k, i_), (a, b) in zip(groups, segs):
        w_sub = np.array([syllables(tokens[t_].get('dev', tokens[t_].get('rom', 'x'))) + 0.6 for t_ in range(k, i_)])
        edges = a + (b - a) * np.concatenate([[0], np.cumsum(w_sub)]) / w_sub.sum()
        for j_ in range(k, i_):
            out[j_] = [float(edges[j_ - k]), float(edges[j_ - k + 1])]
    return out


def speech_rms(x, sr, segs):
    """RMS of the speech runs only (1e-3 when there is none). The runs differ in length, so they are joined
    with np.concatenate; building np.array from them fails on numpy >= 1.24 after all the GPU work is done."""
    runs = [x[int(a * sr):int(b * sr)] for a, b in segs]
    runs = [r for r in runs if len(r) > 0]
    if not runs:
        return 1e-3
    flat = np.concatenate(runs)
    return float(np.sqrt(np.mean(flat ** 2)))


def tighten_audio(x, sr, segs):
    """Keep LEAD_KEEP before first seg, cap inner pauses at PAUSE_MAX, 60 ms after last."""
    pieces = []
    mapping = []
    cur = 0.0
    fade = int(CROSSFADE_MS * 0.001 * sr)
    starts = [max(0.0, segs[0][0] - LEAD_KEEP)]
    ends = []
    for i, (a, b) in enumerate(segs):
        nxt = segs[i + 1][0] if i + 1 < len(segs) else None
        if nxt is None:
            ends.append(min(len(x) / sr, b + 0.06))
        else:
            gap = nxt - b
            if gap > PAUSE_MAX:
                ends.append(b + PAUSE_MAX / 2)
                starts.append(nxt - PAUSE_MAX / 2)
    spans = list(zip(starts, ends))
    for a, b in spans:
        ia, ib = int(a * sr), int(b * sr)
        seg = x[ia:ib].copy()
        if len(seg) > 2 * fade:
            seg[:fade] *= np.linspace(0, 1, fade)
            seg[-fade:] *= np.linspace(1, 0, fade)
        mapping.append((a, b, cur))
        pieces.append(seg)
        cur += (ib - ia) / sr
    y = np.concatenate(pieces) if pieces else np.zeros(1, dtype=np.float32)

    def tmap(t):
        for a, b, c in mapping:
            if t <= b:
                return c + max(0.0, t - a)
        a_, b_, c_ = mapping[-1]
        return c_ + (b_ - a_)
    return y, tmap


try:
    # ── Install dependencies ───────────────────────────────────────────────────
    sh(f'{sys.executable} -m pip install -q --no-deps git+https://github.com/AI4Bharat/IndicF5.git@13f7c4d627cc10111aea8fe9c0039462cacacdc7')
    sh(f'{sys.executable} -m pip install -q vocos ema_pytorch x_transformers torchdiffeq pydub pypinyin jieba cached_path "transformers<4.50" soundfile')
    rep['steps']['install'] = round(time.time() - t0)

    import torch
    from huggingface_hub import hf_hub_download
    from safetensors.torch import load_file

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    rep['gpu'] = torch.cuda.get_device_name(0) if dev == 'cuda' else None

    # ── Verify weights ─────────────────────────────────────────────────────────
    ck = hf_hub_download('ShriAishu/hindiSpeech', 'model.safetensors')
    h = hashlib.sha256()
    with open(ck, 'rb') as f:
        for block in iter(lambda: f.read(1 << 22), b''):
            h.update(block)
    if h.hexdigest() != WEIGHTS_SHA256:
        raise RuntimeError(f'weights hash mismatch: {h.hexdigest()}')

    # ── Verify vocab ───────────────────────────────────────────────────────────
    vocab_path = find('vocab.txt')
    vb = open(vocab_path, 'rb').read()
    if hashlib.sha1(b'blob %d\x00' % len(vb) + vb).hexdigest() != VOCAB_BLOB_SHA1:
        raise RuntimeError('vocab is not the official IndicF5 vocab')
    rep['steps']['weights'] = round(time.time() - t0)

    # ── Load model ─────────────────────────────────────────────────────────────
    from f5_tts.infer.utils_infer import infer_process, load_model, load_vocoder, preprocess_ref_audio_text
    from f5_tts.model import DiT
    vocoder = load_vocoder(vocoder_name='vocos', is_local=False, device=dev)
    model = load_model(DiT, dict(dim=1024, depth=22, heads=16, ff_mult=2, text_dim=512, conv_layers=4),
                       mel_spec_type='vocos', vocab_file=vocab_path, device=dev)
    state = load_file(ck, device='cpu')
    sd = {}
    for k, v in state.items():
        if k.startswith('ema_model.'):
            sd[k[len('ema_model.'):].replace('_orig_mod.', '')] = v
    for key in ('mel_spec.mel_stft.mel_scale.fb', 'mel_spec.mel_stft.spectrogram.window'):
        sd.pop(key, None)
    res = model.load_state_dict(sd, strict=False)
    if len(res.missing_keys) > 4:
        raise RuntimeError(f'too many missing keys: {res.missing_keys[:10]}')
    model = model.to(dev).eval()
    rep['steps']['model'] = round(time.time() - t0)

    # ── Run inputs (run_meta.json carries the transcript: Kaggle sets no env vars) ──
    units = json.load(open(find('units.json'), encoding='utf-8'))['units']
    run_meta = json.load(open(find('run_meta.json'), encoding='utf-8'))
    raw_seeds = run_meta.get('seeds') or os.environ.get('SEEDS', '7,21,42')
    seeds = [int(s) for s in (raw_seeds if isinstance(raw_seeds, list) else str(raw_seeds).split(','))]
    nfe = int(run_meta.get('nfe') or os.environ.get('NFE', '32'))
    speed = float(run_meta.get('speed') or os.environ.get('SPEED', '1.0'))
    cfg = float(run_meta.get('cfg') or os.environ.get('CFG', '2.0'))

    # ── Reference clip ─────────────────────────────────────────────────────────
    ref = find('ref.wav')
    ref_text = str(run_meta.get('refText') or '').strip()
    if not ref_text:
        raise RuntimeError('run_meta.json has no refText (the transcript of ref.wav)')
    rep['ref_text_chars'] = len(ref_text)

    ref_audio, ref_text_p = preprocess_ref_audio_text(ref, ref_text)
    rep['settings'] = {'seeds': seeds, 'nfe': nfe, 'speed': speed, 'cfg': cfg}

    # ── Generate takes ─────────────────────────────────────────────────────────
    # Synthesis text: join the Devanagari ('dev') tokens for each unit.
    # u['text'] is the Roman/Hinglish original; the model is trained on Devanagari input.
    def dev_text_for(u):
        tokens = u.get('tokens', [])
        if tokens:
            return ' '.join(t['dev'] for t in tokens)
        return u['text']   # legacy fallback: no tokens stored

    takes = {}
    sr_model = 24000
    from transformers import pipeline as hf_pipeline
    for u in units:
        synth_text = dev_text_for(u)
        takes[u['id']] = []
        for seed in seeds:
            torch.manual_seed(seed)
            np.random.seed(seed)
            random.seed(seed)
            audio, sr_model, _ = infer_process(ref_audio, ref_text_p, synth_text, model, vocoder,
                                               mel_spec_type='vocos', nfe_step=nfe, cfg_strength=cfg,
                                               speed=speed, device=dev)
            audio = np.asarray(audio, dtype=np.float32)
            wav_path = f'{OUT}/{u["id"]}_s{seed}.wav'
            sf.write(wav_path, audio, sr_model)
            takes[u['id']].append({'seed': seed, 'path': wav_path, 'dur': round(len(audio) / sr_model, 2)})
            say(f'{u["id"]} seed {seed}: {takes[u["id"]][-1]["dur"]:.2f} s')
    rep['steps']['generate'] = round(time.time() - t0)
    save_report()

    # ── ASR scoring (free model) ───────────────────────────────────────────────
    # Score ASR output against the Devanagari target (tokens.dev) so the character-level
    # similarity test operates in the same script as what the model actually synthesized.
    del model, vocoder, state, sd
    torch.cuda.empty_cache()
    asr = hf_pipeline('automatic-speech-recognition', model='openai/whisper-large-v3',
                      torch_dtype=torch.float16 if dev == 'cuda' else torch.float32,
                      device=0 if dev == 'cuda' else -1)
    heard = {}
    for u in units:
        target = norm(dev_text_for(u))
        for t in takes[u['id']]:
            text = asr(t['path'], generate_kwargs={'language': 'hindi', 'task': 'transcribe'})['text'].strip()
            t['heard'] = text
            t['score'] = round(difflib.SequenceMatcher(None, norm(text), target).ratio(), 3)
        durs = sorted(t['dur'] for t in takes[u['id']])
        median_dur = durs[len(durs) // 2]
        best_score = max(t['score'] for t in takes[u['id']])
        near = [t for t in takes[u['id']] if t['score'] >= best_score - 0.12]
        # Among near-best scores pick the one closest to the median duration (liveliness proxy).
        pick = min(near, key=lambda t: abs(t['dur'] - median_dur))
        shutil.copyfile(pick['path'], f'{OUT}/{u["id"]}.wav')
        heard[u['id']] = {'text': u['text'], 'best_seed': pick['seed'],
                          'takes': [{k: t[k] for k in ('seed', 'dur', 'score', 'heard')} for t in takes[u['id']]]}
        say(f'{u["id"]}: best seed {pick["seed"]} score {pick["score"]}')
    json.dump(heard, open(f'{OUT}/asr.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    rep['steps']['asr'] = round(time.time() - t0)
    save_report()

    # ── Assemble narration + word times ───────────────────────────────────────
    # units.json carries token pairs; load them for word-time assignment.
    units_full = json.load(open(find('units.json'), encoding='utf-8'))['units']
    # units_full items may have a 'tokens' key [{'dev','rom'}]; fall back to splitting text.
    audio_pieces = []
    cursor = 0.12   # 120 ms lead silence
    scene_timeline = {}   # sceneId → {start, end}
    words_timeline = {}   # sceneId → [{text, start, end}]
    prev_scene_id = None

    for u in units_full:
        # Load the best take for this unit.
        wav_path = f'{OUT}/{u["id"]}.wav'
        if not os.path.exists(wav_path):
            raise RuntimeError(f'best take not found: {wav_path}')
        x, sr = load_wav(wav_path)
        db_vals = env_db(x, sr)
        thr = db_vals.max() - 32
        segs = speech_segments(db_vals, thr)
        tokens = u.get('tokens', [{'dev': w, 'rom': w} for w in u['text'].split()])
        word_edges = assign_tokens(tokens, segs)
        y, tmap = tighten_audio(x, sr, segs)
        # Loudness normalise: speech RMS to -24 dBFS.
        rms = speech_rms(x, sr, segs)
        gain = (10 ** (-24 / 20)) / max(rms, 1e-6)
        y = y * gain

        scene_id = u.get('sceneId', u['id'])
        gap = 0.0
        if prev_scene_id is None:
            pass
        elif scene_id == prev_scene_id:
            gap = GAP_IN_SCENE
        else:
            gap = GAP_CROSS
        if gap:
            audio_pieces.append(np.zeros(int(gap * sr), dtype=np.float32))
        cursor += gap

        u_start = cursor
        # Word times: remap through tmap.
        scene_words = []
        for tok, edges in zip(tokens, word_edges):
            if edges is None:
                continue
            ws, we = tmap(edges[0]), tmap(edges[1])
            scene_words.append({'text': tok.get('rom', tok.get('dev', '')),
                                 'start': round(u_start + ws, 3),
                                 'end': round(u_start + we, 3)})

        # Update scene-level timeline.
        if scene_id not in scene_timeline:
            scene_timeline[scene_id] = {'start': u_start, 'end': u_start + len(y) / sr}
        else:
            scene_timeline[scene_id]['end'] = u_start + len(y) / sr
        if scene_id not in words_timeline:
            words_timeline[scene_id] = []
        words_timeline[scene_id].extend(scene_words)

        audio_pieces.append(y)
        cursor = u_start + len(y) / sr
        prev_scene_id = scene_id

    voice = np.concatenate(audio_pieces) if audio_pieces else np.zeros(int(0.5 * 24000), dtype=np.float32)
    peak = np.abs(voice).max()
    if peak > 0.89:
        voice *= 0.89 / peak

    # Write 48 kHz mono via ffmpeg (from 24 kHz raw).
    raw_24k = f'{OUT}/vo_24k_raw.wav'
    sf.write(raw_24k, voice, sr_model)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', raw_24k,
                    '-aresample', 'resampler=swr', '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le',
                    f'{OUT}/vo.wav'], check=True)

    # Write vo_timeline.json.
    scenes_out = [{'id': sid, 'start': round(v['start'], 3), 'end': round(v['end'], 3)}
                  for sid, v in scene_timeline.items()]
    json.dump({'scenes': scenes_out, 'words': words_timeline, 'runId': run_meta.get('runId')},
              open(f'{OUT}/vo_timeline.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    rep['steps']['assemble'] = round(time.time() - t0)
    rep['outcome'] = 'technical-complete'
    say('done')

except Exception as e:
    rep['outcome'] = 'failed'
    rep['error'] = f'{e}\n{traceback.format_exc()[-1500:]}'
    say(f'FAILED: {e}')

rep['minutes'] = round((time.time() - t0) / 60, 1)
save_report()
say(json.dumps({k: rep.get(k) for k in ('outcome', 'minutes')}, ensure_ascii=False))
