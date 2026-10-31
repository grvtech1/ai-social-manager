# VoxCPM2 voice synthesis + take picking + join on a free Kaggle T4 (183: 30 Oct 2026).
# Runs completely inside Kaggle; no data leaves the creator's own private dataset.
# Shape mirrors src/cloud/indicf5-kernel.py exactly: same inputs, same outputs,
# same tightening/ASR/manifest/join pipeline.
#
# Dataset inputs (in /kaggle/input/<dataset-name>/):
#   ref.wav       — creator's reference clip (10-60 s, his real voice)
#   units.json    — {"units": [{"id": "u01", "text": "<Devanagari narration>", "tokens": [...]}]}
#   run_meta.json — {"runId", "contentId", "versionId", "refText": transcript of ref.wav (required)}
#
# Tunables: optional run_meta.json keys, else env vars, else the default:
#   seeds — comma-separated seeds (default "7,21,42")
#   cfg   — classifier-free guidance value (default 2.0)
#
# Outputs (/kaggle/working/out/):
#   vo.wav                — final assembled narration (48 kHz, mono, PCM16)
#   vo_timeline.json      — {"scenes": [{"id","start","end"}], "words": {"<sceneId>": [...]}}
#   report.json           — run metadata, timing, outcome, WEIGHTS_SHA256 of primary .safetensors
#   run.log               — human-readable log
#   voice_candidates.json — candidate manifest (engine=voxcpm2, rules=voxcpm2-tightened-v1)
#   candidate_u01_vx1.wav … — up to three prepared PCM48k takes per unit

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
LOG = open(f'{OUT}/run.log', 'a', encoding='utf-8')
t0 = time.time()
rep = {'steps': {}}

MODEL_REPO = 'openbmb/VoxCPM2'
MODEL_REV = '32279effe8c19989596f05d353d1447f51d9e915'

# WEIGHTS_SHA256: the SHA256 of the primary .safetensors file.
# Pinned 31 Oct 2026: Hugging Face LFS sha256 of model.safetensors at rev 32279eff = local SHA256 of the same file.
WEIGHTS_SHA256 = 'f7f964cfa9da23653baec6e6f7750719977ad944ed9f95fe52fe3a620506891d'

# Per-unit gap (seconds) when building the narration — same as indicf5-kernel.py.
GAP_IN_SCENE = 0.25
GAP_CROSS = 0.45
LEAD_KEEP = 0.04
PAUSE_MAX = 0.30
CROSSFADE_MS = 12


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
    """Compare spoken words: NFC, no punctuation, nukta/chandrabindu folded — same as indicf5-kernel.py."""
    text = unicodedata.normalize('NFD', text)
    text = text.replace('़', '').replace('ँ', 'ं')
    text = unicodedata.normalize('NFC', text)
    return re.sub(r'[\s.,!?।॥\-"\'():;]', '', text)


def save_report():
    json.dump(rep, open(f'{OUT}/report.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)


def syllables(word):
    """Rough akshara count of a Devanagari word — same as indicf5-kernel.py."""
    w = word.replace('_', ' ')
    n = 0
    for i, ch in enumerate(w):
        cp = ord(ch)
        is_consonant = (0x0915 <= cp <= 0x0939)
        is_vowel = (0x0905 <= cp <= 0x0914 or 0x0911 <= cp <= 0x0912)
        if is_consonant or is_vowel:
            nxt = w[i + 1] if i + 1 < len(w) else ''
            if nxt != '्':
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
    """Assign tokens to speech segments proportionally by syllable count — same as indicf5-kernel.py."""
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
    """RMS of the speech runs only (1e-3 when there is none)."""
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
    # ── Install dependencies ────────────────────────────────────────────────────
    sh(f'{sys.executable} -m pip install -q voxcpm==2.0.3')
    rep['steps']['install'] = round(time.time() - t0)

    import torch
    from huggingface_hub import snapshot_download
    from voxcpm import VoxCPM

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    rep['gpu'] = torch.cuda.get_device_name(0) if dev == 'cuda' else None
    if not rep['gpu']:
        raise RuntimeError('no GPU: this run needs a Kaggle GPU (T4)')

    # ── dtype: bf16 if supported, else float32 (T4 is sm75 — no native bf16) ──
    # Never float16: its narrow dynamic range can overflow in the diffusion loop.
    dtype = 'bfloat16' if torch.cuda.is_bf16_supported() else 'float32'
    rep['dtype'] = dtype
    say(f'gpu {rep["gpu"]}, dtype {dtype}')

    # ── Download model at pinned revision ─────────────────────────────────────
    local = snapshot_download(MODEL_REPO, revision=MODEL_REV, local_dir='/kaggle/temp/voxcpm2')
    # Patch config.json to apply chosen dtype
    cfg_path = os.path.join(local, 'config.json')
    cfg = json.load(open(cfg_path, encoding='utf-8'))
    cfg['dtype'] = dtype
    json.dump(cfg, open(cfg_path, 'w', encoding='utf-8'), indent=2)

    # ── Verify primary safetensors SHA256 and record it ───────────────────────
    sf_files = sorted(f for f in os.listdir(local) if f.endswith('.safetensors'))
    if not sf_files:
        raise RuntimeError('No .safetensors file found in VoxCPM2 snapshot')
    primary_sf = os.path.join(local, sf_files[0])
    h = hashlib.sha256()
    with open(primary_sf, 'rb') as fh:
        for block in iter(lambda: fh.read(1 << 22), b''):
            h.update(block)
    actual_sha256 = h.hexdigest()
    rep['weightsSha256'] = actual_sha256
    rep['weightsFile'] = sf_files[0]
    say(f'primary safetensors SHA256: {actual_sha256}')
    # Guard: the downloaded weights must be the pinned file.
    if actual_sha256 != WEIGHTS_SHA256:
        raise RuntimeError(f'weights hash mismatch: got {actual_sha256}, expected {WEIGHTS_SHA256}')
    rep['steps']['weights'] = round(time.time() - t0)

    # ── Load model ─────────────────────────────────────────────────────────────
    model = VoxCPM.from_pretrained(local, load_denoiser=False, optimize=False, device=dev)
    sr_model = model.tts_model.sample_rate
    rep['steps']['model'] = round(time.time() - t0)
    save_report()

    # ── Run inputs ─────────────────────────────────────────────────────────────
    units = json.load(open(find('units.json'), encoding='utf-8'))['units']
    run_meta = json.load(open(find('run_meta.json'), encoding='utf-8'))
    raw_seeds = run_meta.get('seeds') or os.environ.get('SEEDS', '7,21,42')
    seeds = [int(s) for s in (raw_seeds if isinstance(raw_seeds, list) else str(raw_seeds).split(','))]
    if not 1 <= len(seeds) <= 3 or len(set(seeds)) != len(seeds):
        raise RuntimeError('preserve at most three distinct candidate seeds per unit')
    if not units or len(units) > 120 or len({u['id'] for u in units}) != len(units) or any(not re.fullmatch(r'u\d{2,3}', u['id']) for u in units):
        raise RuntimeError('invalid bounded narration units')
    cfg_val = float(run_meta.get('cfg') or os.environ.get('CFG', '2.0'))

    # ── Reference clip ─────────────────────────────────────────────────────────
    ref_wav = find('ref.wav')
    ref_text = str(run_meta.get('refText') or '').strip()
    if not ref_text:
        raise RuntimeError('run_meta.json has no refText (the transcript of ref.wav)')
    rep['ref_text_chars'] = len(ref_text)
    rep['settings'] = {'seeds': seeds, 'cfg': cfg_val}

    # ── Synthesis text: join Devanagari ('dev') tokens ────────────────────────
    def dev_text_for(u):
        tokens = u.get('tokens', [])
        if tokens:
            return ' '.join(t['dev'] for t in tokens)
        return u['text']

    # ── Generate takes — ultimate cloning ─────────────────────────────────────
    # ultimate cloning: prompt_wav_path = creator's ref, prompt_text = its transcript,
    # reference_wav_path = same ref. cfg_value=2.0, inference_timesteps=10 (plan §2).
    # No speed or pitch change is applied anywhere (his rule).
    takes = {}
    for u in units:
        synth_text = dev_text_for(u)
        takes[u['id']] = []
        for seed in seeds:
            torch.manual_seed(seed)
            import numpy as _np_seed
            _np_seed.random.seed(seed)
            random.seed(seed)
            wav = model.generate(
                text=synth_text,
                prompt_wav_path=ref_wav,
                prompt_text=ref_text,
                reference_wav_path=ref_wav,
                cfg_value=cfg_val,
                inference_timesteps=10,
            )
            wav_np = np.asarray(wav, dtype=np.float32)
            wav_path = f'{OUT}/{u["id"]}_s{seed}.wav'
            sf.write(wav_path, wav_np, sr_model)
            takes[u['id']].append({'seed': seed, 'path': wav_path, 'dur': round(len(wav_np) / sr_model, 2)})
            say(f'{u["id"]} seed {seed}: {takes[u["id"]][-1]["dur"]:.2f} s')
    rep['steps']['generate'] = round(time.time() - t0)
    save_report()

    # ── ASR scoring (free Whisper large-v3) ───────────────────────────────────
    del model
    torch.cuda.empty_cache()
    from transformers import pipeline as hf_pipeline
    # TODO (security): pin Whisper to a specific git revision here (add `revision="<git-sha>"`)
    #   so that a surprise upstream weight update does not silently change ASR scoring.
    #   See the VoxCPM2 security review notes (feat/voxcpm2-engine, 31 Oct 2026).
    asr = hf_pipeline(
        'automatic-speech-recognition',
        model='openai/whisper-large-v3',
        torch_dtype=torch.float16 if dev == 'cuda' else torch.float32,
        device=0 if dev == 'cuda' else -1,
    )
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
        pick = min(near, key=lambda t: abs(t['dur'] - median_dur))
        shutil.copyfile(pick['path'], f'{OUT}/{u["id"]}.wav')
        heard[u['id']] = {'text': u['text'], 'best_seed': pick['seed'],
                          'takes': [{k: t[k] for k in ('seed', 'dur', 'score', 'heard')} for t in takes[u['id']]]}
        say(f'{u["id"]}: best seed {pick["seed"]} score {pick["score"]}')
    json.dump(heard, open(f'{OUT}/asr.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    rep['steps']['asr'] = round(time.time() - t0)
    save_report()

    # ── Assemble narration + word times ───────────────────────────────────────
    units_full = json.load(open(find('units.json'), encoding='utf-8'))['units']
    audio_pieces = [np.zeros(int(0.12 * 48000), dtype=np.float32)]
    cursor = 0.12
    scene_timeline = {}
    words_timeline = {}
    prev_scene_id = None
    candidates_manifest = {
        'schemaVersion': 1,
        'runId': run_meta.get('runId'),
        'engine': 'voxcpm2',
        'rules': 'voxcpm2-tightened-v1',
        'model': MODEL_REPO,
        'weightsSha256': actual_sha256,
        'units': [],
    }

    for u in units_full:
        tokens = u.get('tokens', [{'dev': w, 'rom': w} for w in u['text'].split()])
        scene_id = u.get('sceneId', u['id'])
        unit_entry = {
            'id': u['id'],
            'sceneId': scene_id,
            'text': u['text'],
            'textFingerprint': hashlib.sha256(
                (scene_id + '\n' + u['id'] + '\n' + unicodedata.normalize('NFC', u['text'])).encode('utf-8')
            ).hexdigest(),
            'defaultSeed': heard[u['id']]['best_seed'],
            'candidates': [],
        }
        selected_audio, selected_words = None, None

        for index, take in enumerate(takes[u['id']]):
            x, sr = load_wav(take['path'])
            db_vals = env_db(x, sr)
            segs = speech_segments(db_vals, db_vals.max() - 32)
            word_edges = assign_tokens(tokens, segs)
            y, tmap = tighten_audio(x, sr, segs)
            y *= (10 ** (-24 / 20)) / max(speech_rms(x, sr, segs), 1e-6)
            peak = np.abs(y).max()
            if peak > 0.89:
                y *= 0.89 / peak
            # Engine-tagged filename: vx = VoxCPM2 (e.g. candidate_u01_vx1.wav)
            filename = f'candidate_{u["id"]}_vx{index + 1}.wav'
            candidate_path = f'{OUT}/{filename}'
            work_wav = f'{OUT}/candidate_work.wav'
            sf.write(work_wav, y, sr, subtype='PCM_16')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', work_wav,
                            '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', candidate_path], check=True)
            clean_audio, clean_sr = load_wav(candidate_path)
            duration = len(clean_audio) / clean_sr
            relative_words = []
            for tok, edges in zip(tokens, word_edges):
                if edges is None:
                    raise RuntimeError(f'missing token timing for {u["id"]}')
                relative_words.append({
                    'text': tok.get('rom', tok.get('dev', '')),
                    'start': round(min(duration, tmap(edges[0])), 3),
                    'end': round(min(duration, tmap(edges[1])), 3),
                })
            candidate = {
                'file': filename,
                'engine': 'voxcpm2',
                'seed': take['seed'],
                'bytes': os.path.getsize(candidate_path),
                'sha256': hashlib.sha256(open(candidate_path, 'rb').read()).hexdigest(),
                'seconds': duration,
                'words': relative_words,
                'model': MODEL_REPO,
                'weightsSha256': actual_sha256,
                'asrScore': take['score'],
                'heard': take['heard'],
                'needsReview': True,
            }
            unit_entry['candidates'].append(candidate)
            if take['seed'] == unit_entry['defaultSeed']:
                selected_audio, selected_words = clean_audio, relative_words

        if selected_audio is None:
            raise RuntimeError(f'missing default candidate for {u["id"]}')
        candidates_manifest['units'].append(unit_entry)

        y, sr = selected_audio, 48000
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
        scene_words = [{'text': word['text'], 'start': round(u_start + word['start'], 3),
                        'end': round(u_start + word['end'], 3)} for word in selected_words]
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

    voice = np.concatenate(audio_pieces) if audio_pieces else np.zeros(int(0.5 * 48000), dtype=np.float32)
    sf.write(f'{OUT}/vo.wav', voice, 48000, subtype='PCM_16')
    json.dump(candidates_manifest, open(f'{OUT}/voice_candidates.json', 'w', encoding='utf-8'),
              indent=1, ensure_ascii=False)
    rep['candidateManifestVersion'] = 1
    if os.path.exists(f'{OUT}/candidate_work.wav'):
        os.remove(f'{OUT}/candidate_work.wav')  # clean up intermediate PCM file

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
say(json.dumps({k: rep.get(k) for k in ('outcome', 'minutes', 'weightsSha256')}, ensure_ascii=False))
