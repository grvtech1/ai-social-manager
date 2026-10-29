// Hindi CTC forced alignment within the Kaggle transcribe run (29 Oct 2026).
// The creator runs one-time notebook grvpal1/indicwav2vec-hindi-weights to snapshot
// ai4bharat/indicwav2vec-hindi into Kaggle output. The transcribe run attaches that output
// as a kernel source so the model loads with local_files_only=True — no network, no token.
//
// Setting production.captions.alignerSource: '' = skip alignment; 'slug' = resolved to
// '<run-owner>/slug'; 'owner/slug' = used as given. Alignment is always optional: any error
// falls back to Whisper times so the transcription never fails.
import { romaniseToken } from '../media/romanise.js';

export const ALIGNER_MODEL = 'ai4bharat/indicwav2vec-hindi';
// Pinned commit, confirmed from COMMIT.txt written by the weights notebook.
// TODO: verify by reading COMMIT.txt from the first real transcription run output.
export const ALIGNER_KNOWN_COMMIT = 'e746fa3e8de3f6629b9ded29d9c1c565c566f3db';

/** Kaggle slug charset: lower-case letters, digits and dashes, 3–50 chars. */
const SLUG = /^[a-z0-9][a-z0-9-]{2,49}$/;
const OWNER_SLUG = /^[a-z0-9][a-z0-9-]{2,49}\/[a-z0-9][a-z0-9-]{2,49}$/;

/**
 * Validate the alignerSource setting value. Returns a human-readable error string, or null when valid.
 * Accepts: '' (off), a bare Kaggle slug, or 'owner/slug'.
 */
export function validateAlignerSource(value) {
  if (value == null || value === '') return null;
  if (SLUG.test(value) || OWNER_SLUG.test(value)) return null;
  return 'Use an empty string (off), a bare Kaggle slug, or owner/slug (all lower-case letters, digits, dashes)';
}

/**
 * Resolve the alignerSource setting for a specific run owner.
 * 'bare-slug' → '<owner>/bare-slug'; 'owner/slug' → unchanged; '' or null → null.
 */
export function resolveAlignerSource(value, owner) {
  if (!value) return null;
  return value.includes('/') ? value : `${owner}/${value}`;
}

/**
 * Pure Python helper functions for the alignment kernel — no torch/transformers imports.
 * Exported as a string so the JS test can spawn Python on it with numpy only.
 */
export const ALIGN_HELPERS_PY = `
import unicodedata as _ud

# Characters the model never saw, spelled as the nearest sound it knows (ऑ "aw" → ओ "o").
_FOLD = {'\\u0911': '\\u0913', '\\u094b\\u093c': '\\u094b', '\\u0945': '\\u0947', '\\u090d': '\\u090f'}

def _tokens_for(text, vocab):
    """(char index in text, token id) for every alignable char; spaces become '|'.
    NFC normally splits nukta letters (\\u091e\\u093c = ज़) but this model's vocab has the
    pre-composed form, so a letter + nukta pair becomes the joined token when the vocab knows it."""
    joined = {}
    for k in vocab:
        d = _ud.normalize('NFD', k)
        if len(d) == 2 and d[1] == '\\u093c':
            joined[d] = k
    out = []
    skip = False
    for i, ch in enumerate(text):
        if skip:
            skip = False
            continue
        pair = text[i:i + 2]
        if pair in joined:
            out.append((i, vocab[joined[pair]]))
            skip = True
            continue
        ch = _FOLD.get(ch, ch)
        if ch == ' ':
            if '|' in vocab:
                out.append((i, vocab['|']))
            continue
        if ch in vocab:
            out.append((i, vocab[ch]))
            continue
        for part in _ud.normalize('NFD', ch):
            if part in vocab:
                out.append((i, vocab[part]))
    return out

def _viterbi_align_numpy(emissions, targets, blank):
    """CTC Viterbi in numpy — mirrors ctc_viterbi in hindi_align_kernel.py for test parity.
    emissions: [T, V] float64/float32; returns the state per frame (odd state 2k+1 = target k)."""
    import numpy as _np
    T, L = emissions.shape[0], len(targets)
    if L == 0 or T == 0:
        return []
    S = 2 * L + 1
    ext = [blank] * S
    for k, t in enumerate(targets):
        ext[2 * k + 1] = t
    skip = [False] * S
    for s in range(2, S):
        skip[s] = ext[s] != blank and ext[s] != ext[s - 2]
    NEG = -1e30
    dp = _np.full((T, S), NEG, dtype=_np.float64)
    bp = _np.zeros((T, S), dtype=_np.int32)
    dp[0, 0] = emissions[0, ext[0]]
    if S > 1:
        dp[0, 1] = emissions[0, ext[1]]
    for t in range(1, T):
        for s in range(S):
            best, best_b = dp[t - 1, s], 0
            if s > 0 and dp[t - 1, s - 1] > best:
                best, best_b = dp[t - 1, s - 1], 1
            if skip[s] and s > 1 and dp[t - 1, s - 2] > best:
                best, best_b = dp[t - 1, s - 2], 2
            dp[t, s] = best + emissions[t, ext[s]]
            bp[t, s] = best_b
    s = S - 1 if S == 1 or dp[T - 1, S - 1] >= dp[T - 1, S - 2] else S - 2
    path = [0] * T
    for t in range(T - 1, -1, -1):
        path[t] = s
        s -= int(bp[t, s])
    return path

def _align_word(word_text, audio_seg, proc, model, device, blank):
    """Align one Devanagari word; returns (start_s, end_s, score) relative to audio_seg, or None."""
    import torch as _torch
    import numpy as _np
    text = _ud.normalize('NFC', word_text)
    vocab = proc.tokenizer.get_vocab()
    toks = _tokens_for(text, vocab)
    if not toks:
        return None
    inputs = proc(audio_seg, sampling_rate=16000, return_tensors='pt').input_values.to(device)
    with _torch.inference_mode():
        logp = _torch.log_softmax(model(inputs).logits[0].float(), dim=-1).cpu().numpy()
    path = _viterbi_align_numpy(logp, [t for _, t in toks], blank)
    fdur = len(audio_seg) / 16000 / max(1, logp.shape[0])
    chars = {}
    for f, state in enumerate(path):
        if state % 2 == 1:
            ci = toks[state // 2][0]
            c = chars.setdefault(ci, {'f0': f, 'f1': f, 'p': []})
            c['f1'] = f
            c['p'].append(float(_np.exp(logp[f, toks[state // 2][1]])))
    if not chars:
        return None
    first_frame = min(c['f0'] for c in chars.values())
    last_frame = max(c['f1'] for c in chars.values())
    score = round(sum(sum(c['p']) / max(1, len(c['p'])) for c in chars.values()) / max(1, len(chars)), 3)
    return round(first_frame * fdur, 3), round((last_frame + 1) * fdur, 3), score

_PAD_S = 0.15  # seconds of audio padding around each Whisper word

def _align_take(words, audio, proc, model, device, blank):
    """Align a list of Whisper hindi words; returns a parallel list of {s,e} or None.
    Latin/English words keep None (Whisper times); Devanagari words get CTC-aligned times."""
    sr = 16000
    results = []
    for w in words:
        text = _ud.normalize('NFC', w.get('w', ''))
        # Skip Latin/English words: no Devanagari letters present.
        if not any(_ud.category(ch) == 'Lo' and ord(ch) >= 0x0900 for ch in text):
            results.append(None)
            continue
        a = max(0.0, w['s'] - _PAD_S)
        b = min(len(audio) / sr, w['e'] + _PAD_S)
        seg = audio[int(a * sr):int(b * sr)]
        if len(seg) < int(sr * 0.04):
            results.append(None)
            continue
        try:
            r = _align_word(text, seg, proc, model, device, blank)
            if r is None:
                results.append(None)
            else:
                rel_s, rel_e, score = r
                results.append({'s': round(a + rel_s, 3), 'e': round(a + rel_e, 3), 'p': score})
        except Exception:
            results.append(None)
    return results
`;

/**
 * Python driver that finds the aligner model, loads it, and aligns every take's Whisper words.
 * Appended to the kernel AFTER the Whisper loop (so Whisper JSON is already written).
 * Every per-take failure is caught; the kernel always completes, never crashes here.
 */
export const alignDriverPy = (alignerSource) => `
# 29 Oct 2026: Hindi CTC forced alignment — refines caption word times.
# Model from notebook output: ${alignerSource}
# Runs after all Whisper JSON files are written; any failure skips that take and is logged.
import glob as _aglob, json as _ajson, os as _aos, traceback as _atb
import numpy as _anp
import soundfile as _asf

${ALIGN_HELPERS_PY}

def _load_aligner():
    """Find the model folder via COMMIT.txt (Kaggle may change the mount path). Returns state or (None, reason)."""
    hits = _aglob.glob('/kaggle/input/**/COMMIT.txt', recursive=True)
    if not hits:
        return None, 'model not attached (COMMIT.txt not found in /kaggle/input)'
    model_dir = _aos.path.dirname(hits[0])
    try:
        commit = open(hits[0], encoding='utf-8').read().strip()
        print(f'aligner: model at {model_dir}, COMMIT={commit}', flush=True)
        import torch as _t
        from transformers import Wav2Vec2ForCTC as _W2V, Wav2Vec2Processor as _P
        # weights_only safe unpickling is enforced in torch >= 2.6; refuse older torch so
        # an untrusted pytorch_model.bin cannot execute arbitrary pickle code.
        _tv = tuple(int(x) for x in _t.__version__.split('.')[:2] if x.isdigit())
        if _tv < (2, 6):
            raise RuntimeError(f'torch {_t.__version__} < 2.6: weights_only not enforced — refusing to load')
        _device = 'cuda' if _t.cuda.is_available() else 'cpu'
        _proc = _P.from_pretrained(model_dir, local_files_only=True)
        _model = _W2V.from_pretrained(model_dir, local_files_only=True).to(_device).eval()
        _blank = _proc.tokenizer.pad_token_id
        print(f'aligner: loaded ${ALIGNER_MODEL} on {_device}', flush=True)
        return (_proc, _model, _device, _blank, commit), None
    except Exception as _e:
        msg = _atb.format_exc()[-400:]
        print(f'aligner: model load failed — {msg}', flush=True)
        return None, f'model load failed: {str(_e)[:200]}'

try:
    _aligner_state, _aligner_skip_reason = _load_aligner()
except Exception as _aload_exc:
    _aligner_state = None
    _aligner_skip_reason = f'_load_aligner raised: {str(_aload_exc)[:200]}'
    print(f'aligner: unexpected error in _load_aligner — {_aligner_skip_reason}', flush=True)

for _af in sorted(_aglob.glob('/kaggle/input/**/*.flac', recursive=True)):
    _aname = _aos.path.splitext(_aos.path.basename(_af))[0]
    _ajson_path = f'/kaggle/working/out/{_aname}.json'
    if not _aos.path.exists(_ajson_path):
        continue
    _ares = _ajson.load(open(_ajson_path, encoding='utf-8'))
    if _aligner_state is None:
        _ares['hindi']['alignment_stats'] = {'aligned': 0, 'mean_score': None, 'skipped_reason': _aligner_skip_reason}
        _ajson.dump(_ares, open(_ajson_path, 'w', encoding='utf-8'), ensure_ascii=False)
        continue
    _aproc, _amodel, _adevice, _ablank, _acommit = _aligner_state
    try:
        _aaudio, _asr = _asf.read(_af, dtype='float32')
        if _aaudio.ndim > 1:
            _aaudio = _aaudio.mean(axis=1)
        # Audio is already 16 kHz (soundArgs converts before upload).
        if _asr != 16000:
            from scipy.signal import resample_poly as _rp
            _aaudio = _rp(_aaudio, 16000, _asr).astype('float32')
        _aaligned = _align_take(_ares['hindi']['words'], _aaudio, _aproc, _amodel, _adevice, _ablank)
        _aaligned_n = sum(1 for x in _aaligned if x is not None)
        _scores = [x['p'] for x in _aaligned if x is not None and 'p' in x]
        _amean = round(float(_anp.mean(_scores)), 3) if _scores else None
        _ares['hindi']['aligned'] = _aaligned
        _ares['hindi']['alignment_stats'] = {
            'aligned': _aaligned_n, 'mean_score': _amean,
            'skipped_reason': None, 'commit': _acommit
        }
        print(f'{_aname}: aligned {_aaligned_n}/{len(_ares["hindi"]["words"])} words', flush=True)
    except Exception as _ae:
        _ares['hindi']['alignment_stats'] = {'aligned': 0, 'mean_score': None, 'skipped_reason': str(_ae)[:200]}
        print(f'{_aname}: alignment failed — {str(_ae)[:200]}', flush=True)
    _ajson.dump(_ares, open(_ajson_path, 'w', encoding='utf-8'), ensure_ascii=False)
`;

const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * Extract aligned times from a kernel result, as a parallel array to romanisedWords(result).
 * Each entry is { s, e } (aligned start/end seconds) or null (Latin word or alignment skipped).
 * Returns null when the result has no `aligned` field or its length does not match `words`.
 */
export function alignedTimesOf(result) {
  const words = result?.hindi?.words ?? [];
  const aligned = result?.hindi?.aligned ?? null;
  if (!aligned || aligned.length !== words.length) return null;

  // Apply the same map/filter/reduce as romanisedWords so the indices stay 1:1.
  const pairs = words
    .map((w, i) => ({
      text: romaniseToken(String(w.w ?? '').trim()).replace(/[<>]/g, '').slice(0, 40),
      start: Number(w.s),
      end: Number(w.e),
      al: aligned[i],
    }))
    .filter((w) => /[\p{L}\p{N}]/u.test(w.text) && Number.isFinite(w.start) && Number.isFinite(w.end))
    .map((w) => ({ ...w, start: Math.max(0, r3(w.start)), end: Math.max(Math.max(0, r3(w.start)), r3(w.end)) }))
    .reduce((kept, w) => (kept.length && w.start < kept.at(-1).start ? kept : [...kept, w]), []);

  return pairs.map((w) => {
    const al = w.al;
    if (!al || !Number.isFinite(al.s) || !Number.isFinite(al.e)) return null;
    return { s: al.s, e: al.e };
  });
}

/**
 * Apply a transcriptAligned array (parallel to heardWords) to heardWords, substituting
 * start/end from the aligned entry when non-null. Returns a new array; never mutates input.
 * When lengths differ or transcriptAligned is absent, the original array is returned as-is.
 */
export function applyTranscriptAligned(heardWords, transcriptAligned) {
  if (!Array.isArray(transcriptAligned) || transcriptAligned.length !== heardWords.length) {
    return heardWords;
  }
  return heardWords.map((w, k) => {
    const al = transcriptAligned[k];
    if (!al || !Number.isFinite(al.s) || !Number.isFinite(al.e)) return w;
    const s = Math.max(0, r3(al.s));
    const e = Math.max(s, r3(al.e));
    return { ...w, start: s, end: e };
  });
}
