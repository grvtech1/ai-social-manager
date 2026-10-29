// Hindi CTC forced alignment in the Kaggle transcribe run (29 Oct 2026).
// Tests: slug validation; resolver; parallel aligned-times extraction; apply aligned times to
// heard words; saveKernel kernelSources extension; kernel code includes alignment when configured;
// transcribeOnKaggle attaches the aligner notebook; fingerprint unchanged when off, new key when on;
// Python: tokens_for nukta+ऑ, viterbi path on a synthetic emissions matrix.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  ALIGNER_MODEL, ALIGNER_KNOWN_COMMIT,
  validateAlignerSource, resolveAlignerSource,
  alignedTimesOf, applyTranscriptAligned,
  ALIGN_HELPERS_PY,
} from '../src/cloud/align-hindi.js';
import { gapCode, kernelCode, romanisedWords, transcribeOnKaggle } from '../src/cloud/asr-kaggle.js';
import { createKaggleClient } from '../src/cloud/kaggle.js';
import { facePython } from '../src/media/take-face.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { freshDb, settingsFor } from './helpers.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { sha256, canonicalJson } from '../src/core/util.js';

/** Find a Python 3 interpreter on PATH (python / py -3 / python3). Returns its path or null. */
function pathPython() {
  const candidates = [
    ['python', ['-c', 'import sys; print(sys.executable)']],
    ['py', ['-3', '-c', 'import sys; print(sys.executable)']],
    ['python3', ['-c', 'import sys; print(sys.executable)']],
  ];
  for (const [cmd, args] of candidates) {
    try {
      const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000 });
      if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
    } catch { /* not on PATH */ }
  }
  return null;
}

// SYNTAX_PY: PATH-based discovery first (any Python 3 works for syntax check — no numpy needed).
const SYNTAX_PY = pathPython() ?? facePython() ?? null;

// ── Slug validation ─────────────────────────────────────────────────────────

test('validateAlignerSource: empty string is always valid (alignment off)', () => {
  assert.equal(validateAlignerSource(''), null);
  assert.equal(validateAlignerSource(null), null);
  assert.equal(validateAlignerSource(undefined), null);
});

test('validateAlignerSource: accepts a bare Kaggle slug', () => {
  assert.equal(validateAlignerSource('indicwav2vec-hindi-weights'), null);
  assert.equal(validateAlignerSource('abc'), null);
});

test('validateAlignerSource: accepts owner/slug (exactly one slash)', () => {
  assert.equal(validateAlignerSource('grvpal1/indicwav2vec-hindi-weights'), null);
  assert.equal(validateAlignerSource('my-account/my-model'), null);
});

test('validateAlignerSource: rejects invalid forms', () => {
  assert.ok(validateAlignerSource('UPPERCASE') !== null, 'Kaggle slugs are lowercase');
  assert.ok(validateAlignerSource('has spaces') !== null);
  assert.ok(validateAlignerSource('a/b/c') !== null, 'two slashes — too many segments');
  assert.ok(validateAlignerSource('ab') !== null, 'slug too short (min 3 chars)');
  assert.ok(validateAlignerSource('/no-owner') !== null, 'leading slash');
  assert.ok(validateAlignerSource('no-slug/') !== null, 'trailing slash');
});

// ── Resolver ─────────────────────────────────────────────────────────────────

test('resolveAlignerSource: bare slug is prefixed with the run owner', () => {
  assert.equal(resolveAlignerSource('indicwav2vec-hindi-weights', 'grvpal1'), 'grvpal1/indicwav2vec-hindi-weights');
  assert.equal(resolveAlignerSource('indicwav2vec-hindi-weights', 'grvpal2'), 'grvpal2/indicwav2vec-hindi-weights');
});

test('resolveAlignerSource: owner/slug is used as-is regardless of the run owner', () => {
  assert.equal(resolveAlignerSource('grvpal1/indicwav2vec-hindi-weights', 'grvpal2'), 'grvpal1/indicwav2vec-hindi-weights');
});

test('resolveAlignerSource: empty/null returns null (alignment skipped)', () => {
  assert.equal(resolveAlignerSource('', 'grvpal1'), null);
  assert.equal(resolveAlignerSource(null, 'grvpal1'), null);
});

// ── alignedTimesOf ────────────────────────────────────────────────────────────

// Synthetic result mirroring what the Kaggle kernel produces.
function makeResult(hindiWords, aligned = null) {
  return { hindi: { words: hindiWords, text: '', filled: 0, ...(aligned ? { aligned } : {}) } };
}

test('alignedTimesOf: returns null when no aligned field in kernel output', () => {
  const res = makeResult([{ w: ' क्लाउड', s: 0.5, e: 0.8, p: 0.9 }]);
  assert.equal(alignedTimesOf(res), null);
});

test('alignedTimesOf: returns null when aligned array length does not match words', () => {
  const res = makeResult([{ w: ' क्लाउड', s: 0.5, e: 0.8, p: 0.9 }], []);
  assert.equal(alignedTimesOf(res), null);
});

test('alignedTimesOf: parallel array same length as romanisedWords, null for Latin words', () => {
  const words = [
    { w: ' क्लाउड', s: 0.1, e: 0.4, p: 0.9 },   // Devanagari → aligned
    { w: ' police', s: 0.5, e: 0.8, p: 0.9 },  // Latin → null in aligned array
    { w: ' को', s: 0.9, e: 1.1, p: 0.9 },        // Devanagari → aligned
    { w: ' ,', s: 1.1, e: 1.2, p: 0.5 },           // punctuation-only → filtered by romanisedWords
  ];
  const aligned = [
    { s: 0.12, e: 0.38 },  // क्लाउड aligned
    null,                    // police: Latin, no alignment run
    { s: 0.91, e: 1.09 },  // को aligned
    null,                    // punctuation
  ];
  const res = makeResult(words, aligned);
  const rom = romanisedWords(res);
  const al = alignedTimesOf(res);
  assert.equal(al.length, rom.length, 'parallel to romanisedWords');
  assert.deepEqual(al[0], { s: 0.12, e: 0.38 }, 'Devanagari word: aligned times');
  assert.equal(al[1], null, 'Latin word: null');
  assert.deepEqual(al[2], { s: 0.91, e: 1.09 }, 'second Devanagari word: aligned times');
});

test('alignedTimesOf: out-of-order word dropped by romanisedWords is also dropped from aligned', () => {
  const words = [
    { w: ' पहले', s: 0.5, e: 0.8, p: 0.9 },
    { w: ' बाद', s: 0.3, e: 0.6, p: 0.9 },   // out of order → dropped
    { w: ' में', s: 1.0, e: 1.3, p: 0.9 },
  ];
  const aligned = [
    { s: 0.51, e: 0.79 },
    { s: 0.31, e: 0.59 },  // this is dropped because the word is dropped
    { s: 1.01, e: 1.29 },
  ];
  const res = makeResult(words, aligned);
  const rom = romanisedWords(res);
  const al = alignedTimesOf(res);
  assert.equal(rom.length, 2, 'romanisedWords drops the out-of-order word');
  assert.equal(al.length, 2);
  assert.deepEqual(al[0], { s: 0.51, e: 0.79 });
  assert.deepEqual(al[1], { s: 1.01, e: 1.29 });
});

test('alignedTimesOf: returns null for empty or null result', () => {
  assert.equal(alignedTimesOf(null), null);
  assert.equal(alignedTimesOf({}), null);
});

// ── applyTranscriptAligned ────────────────────────────────────────────────────

test('applyTranscriptAligned: substitutes start/end for aligned words, leaves null entries unchanged', () => {
  const words = [
    { text: 'klaud', start: 0.1, end: 0.4 },
    { text: 'police', start: 0.5, end: 0.8 },
    { text: 'ko', start: 0.9, end: 1.1 },
  ];
  const aligned = [{ s: 0.12, e: 0.38 }, null, { s: 0.91, e: 1.09 }];
  const out = applyTranscriptAligned(words, aligned);
  assert.notEqual(out, words, 'new array (no mutation)');
  assert.deepEqual(out[0], { text: 'klaud', start: 0.12, end: 0.38 }, 'aligned times substituted');
  assert.deepEqual(out[1], { text: 'police', start: 0.5, end: 0.8 }, 'null → Whisper times kept');
  assert.deepEqual(out[2], { text: 'ko', start: 0.91, end: 1.09 });
});

test('applyTranscriptAligned: returns original array when lengths differ', () => {
  const words = [{ text: 'ek', start: 0, end: 0.3 }];
  const out = applyTranscriptAligned(words, [{ s: 0.01, e: 0.29 }, null]);
  assert.equal(out, words, 'length mismatch → original unchanged');
});

test('applyTranscriptAligned: returns original array when aligned is null/missing', () => {
  const words = [{ text: 'ek', start: 0, end: 0.3 }];
  assert.equal(applyTranscriptAligned(words, null), words);
  assert.equal(applyTranscriptAligned(words, undefined), words);
});

test('applyTranscriptAligned: clamps times to ≥0 and ensures end ≥ start', () => {
  const words = [{ text: 'ek', start: 0.5, end: 0.8 }];
  const out = applyTranscriptAligned(words, [{ s: -0.1, e: 0.3 }]);
  assert.ok(out[0].start >= 0, 'start clamped to 0');
  assert.ok(out[0].end >= out[0].start, 'end >= start');
});

// ── kaggle.js: saveKernel kernelSources extension ────────────────────────────

function fakeFetchForKernel(body = {}) {
  const calls = [];
  const impl = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body ?? '{}') });
    return new Response(JSON.stringify({ id: 1, ...body }), { status: 200 });
  };
  return { impl, calls };
}

test('saveKernel: kernelSources present → sent as kernelDataSources in API body', async () => {
  const { impl, calls } = fakeFetchForKernel();
  const k = createKaggleClient({ token: 'tok', fetchImpl: impl });
  await k.saveKernel({
    owner: 'grv', slug: 'asm-asr-abc', title: 't', code: 'pass',
    datasets: ['grv/asm-audio-x'],
    kernelSources: ['grvpal1/indicwav2vec-hindi-weights'],
    machineShape: 'NvidiaTeslaT4', timeoutSeconds: 3600,
  });
  const sent = calls.at(-1).body;
  assert.deepEqual(sent.kernelDataSources, ['grvpal1/indicwav2vec-hindi-weights'], 'aligner notebook attached');
  assert.deepEqual(sent.datasetDataSources, ['grv/asm-audio-x'], 'audio dataset still present');
});

test('saveKernel: no kernelSources → kernelDataSources stays [] (existing calls unchanged)', async () => {
  const { impl, calls } = fakeFetchForKernel();
  const k = createKaggleClient({ token: 'tok', fetchImpl: impl });
  await k.saveKernel({
    owner: 'grv', slug: 'asm-asr-abc', title: 't', code: 'pass',
    datasets: ['grv/asm-audio-x'], machineShape: 'NvidiaTeslaT4', timeoutSeconds: 3600,
  });
  const sent = calls.at(-1).body;
  assert.deepEqual(sent.kernelDataSources, [], 'no aligner = empty as before');
});

// ── kernelCode: alignment code present iff alignerSource set ─────────────────

test('kernelCode: no alignerSource → no alignment Python code in the kernel', () => {
  const code = kernelCode('ek test script');
  assert.doesNotMatch(code, /COMMIT\.txt/, 'no COMMIT.txt search when aligner not configured');
  assert.doesNotMatch(code, /_align_take/, 'no alignment function');
});

test('kernelCode: with alignerSource → alignment code appended after Whisper loop', () => {
  const code = kernelCode('ek test script', 'grvpal1/indicwav2vec-hindi-weights');
  assert.match(code, /COMMIT\.txt/, 'searches for COMMIT.txt');
  assert.match(code, /_align_take/, 'alignment function present');
  assert.match(code, /local_files_only/, 'model loaded from local files');
  assert.match(code, /alignment_stats/, 'per-take stats recorded');
  // Whisper part still present and unchanged
  assert.match(code, /faster-whisper/, 'Whisper install still present');
  assert.match(code, /large-v3/, 'Whisper model still present');
});

test('kernelCode with alignerSource is valid Python syntax', { skip: !SYNTAX_PY && 'no local Python' }, () => {
  const r = spawnSync(SYNTAX_PY, ['-c', 'import ast, sys; ast.parse(sys.stdin.read())'], {
    input: kernelCode('namaste', 'grvpal1/indicwav2vec-hindi-weights'), encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
});

// ── transcribeOnKaggle: aligner kernel source attachment ─────────────────────

function fakeKaggle({ owner = 'grv', kernel = 'complete', outputs = {}, readyAfter = 1 } = {}) {
  const state = { datasets: new Set(), kernels: new Set(), calls: [], uploads: [], kernelSourcesSent: null };
  let polls = 0;
  return {
    state,
    async whoami() { return owner; },
    async uploadFile(file, name) {
      state.calls.push(`upload ${name}`);
      state.uploads.push({ name, head: fs.readFileSync(file).subarray(0, 4).toString('latin1') });
      return `tok-${name}`;
    },
    async createDataset({ slug }) { state.datasets.add(slug); },
    async datasetStatus({ slug }) {
      if (!state.datasets.has(slug)) throw new Error('not found');
      polls += 1;
      return polls >= readyAfter ? 'READY' : 'PENDING';
    },
    async saveKernel({ slug, code, kernelSources }) {
      state.kernels.add(slug);
      state.kernelSourcesSent = kernelSources ?? null;
      state.code = code;
    },
    async kernelStatus({ slug }) {
      if (!state.kernels.has(slug)) throw new Error('not found');
      return { status: kernel };
    },
    async kernelOutput() {
      return { files: Object.keys(outputs).map((n) => ({ fileName: `out/${n}.json`, url: `https://kaggle.test/${encodeURIComponent(n)}` })) };
    },
    async download(url, out) {
      fs.writeFileSync(out, JSON.stringify(outputs[decodeURIComponent(url.split('/').pop())]));
    },
    async deleteDataset() {},
    async deleteKernel() {},
  };
}

async function takeFile(dir) {
  const file = path.join(dir, 'take.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:d=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return file;
}

test('transcribeOnKaggle with alignerSource: aligner kernel source is attached to saveKernel', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-aligntest-'));
  try {
    const file = await takeFile(dir);
    const output = {
      ast_1: {
        hindi: { words: [{ w: ' क्लाउड', s: 0.1, e: 0.4, p: 0.9 }], text: '', filled: 0,
          aligned: [{ s: 0.12, e: 0.38 }], alignment_stats: { aligned: 1, mean_score: 0.9, skipped_reason: null } },
        english: { words: [], text: '' },
      },
    };
    const k = fakeKaggle({ outputs: output });
    const r = await transcribeOnKaggle({
      kaggle: k,
      files: [{ name: 'ast_1', path: file }],
      prompt: 'ek test',
      alignerSource: 'indicwav2vec-hindi-weights',
      sleep: async () => {}, pollMs: 0,
    });
    assert.deepEqual(k.state.kernelSourcesSent, ['grv/indicwav2vec-hindi-weights'], 'bare slug resolved to owner/slug');
    assert.match(k.state.code, /_align_take/, 'alignment code in kernel');
    assert.ok(r.results['ast_1'].hindi.aligned, 'aligned field passed through to results');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('transcribeOnKaggle without alignerSource: no kernel source, no alignment code', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-aligntest-'));
  try {
    const file = await takeFile(dir);
    const k = fakeKaggle({ outputs: { ast_1: { hindi: { words: [], text: '', filled: 0 }, english: { words: [], text: '' } } } });
    await transcribeOnKaggle({ kaggle: k, files: [{ name: 'ast_1', path: file }], prompt: '', sleep: async () => {}, pollMs: 0 });
    assert.equal(k.state.kernelSourcesSent, null, 'no kernelSources when aligner not configured');
    assert.doesNotMatch(k.state.code, /_align_take/, 'no alignment code in kernel');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── Fingerprint: OFF = unchanged; ON = captionAlignedTimes: true added ────────

test('settings schema accepts alignedTimes and alignerSource with correct defaults', () => {
  const db = freshDb();
  const s = getSettings(db);
  assert.equal(s.production.captions.alignedTimes, false, 'alignedTimes defaults to false');
  assert.equal(s.production.captions.alignerSource, '', 'alignerSource defaults to empty string');
  // Round-trip: validate that non-default values are accepted
  updateSettings(db, { production: { captions: { alignedTimes: true, alignerSource: 'grvpal1/indicwav2vec-hindi-weights' } } }, 'test');
  const s2 = getSettings(db);
  assert.equal(s2.production.captions.alignedTimes, true);
  assert.equal(s2.production.captions.alignerSource, 'grvpal1/indicwav2vec-hindi-weights');
  db.close();
});

test('render fingerprint: alignedTimes OFF and alignerSource do not affect the hash; ON adds captionAlignedTimes', async () => {
  // renderSettings must be exported (same pattern as feat/caption-face-guard).
  const mod = await import('../src/media/render.js');
  const rs = mod.renderSettings;
  assert.ok(typeof rs === 'function', 'renderSettings must be exported — add `export` to function renderSettings');

  const db = freshDb();
  const sDefault = getSettings(db);
  // sDefault carries alignedTimes:false and alignerSource:'' (schema defaults).

  // Simulate pre-feature settings: identical captions but without the two new keys.
  // renderSettings must produce the same hash for both — proving the IIFE destructure strips them.
  const sPreFeature = {
    ...sDefault,
    production: {
      ...sDefault.production,
      captions: (() => {
        const { alignedTimes: _at, alignerSource: _as, ...rest } = sDefault.production.captions;
        return rest;
      })(),
    },
  };

  const rsDefault = rs(sDefault, null);
  const rsPreFeature = rs(sPreFeature, null);

  // (a) captions field identical — new keys are stripped by the IIFE destructuring in renderSettings.
  //     Removing the destructure (using `captions: p.captions` directly) makes this assertion fail.
  assert.deepEqual(
    rsDefault.captions, rsPreFeature.captions,
    'new fields must be stripped from renderSettings captions when alignedTimes is off',
  );
  // (b) full fingerprint hash identical
  assert.equal(
    sha256(canonicalJson(rsDefault)),
    sha256(canonicalJson(rsPreFeature)),
    'render fingerprint must be unchanged when alignedTimes:false — existing renders must not be invalidated',
  );
  // (c) alignedTimes:true adds captionAlignedTimes key and changes the hash
  const sOn = {
    ...sDefault,
    production: { ...sDefault.production, captions: { ...sDefault.production.captions, alignedTimes: true } },
  };
  const rsOn = rs(sOn, null);
  assert.equal(rsOn.captionAlignedTimes, true, 'captionAlignedTimes:true must appear in fingerprint when alignedTimes is ON');
  assert.notEqual(
    sha256(canonicalJson(rsOn)),
    sha256(canonicalJson(rsDefault)),
    'fingerprint must change when alignedTimes:true so re-renders are not skipped',
  );

  db.close();
});

test('kernelCode: top-level _load_aligner() call is wrapped in try/except (kernel never exits non-zero post-Whisper)', () => {
  const code = kernelCode('test', 'grvpal1/indicwav2vec-hindi-weights');
  // The top-level _load_aligner() call must sit inside a try block so that any uncaught
  // exception there cannot make the kernel exit non-zero after Whisper has already written
  // its per-take JSON files.
  assert.match(
    code,
    /try:\n\s+_aligner_state, _aligner_skip_reason = _load_aligner\(\)/,
    '_load_aligner() must be called inside a try block',
  );
  assert.match(
    code,
    /except Exception as _aload_exc:/,
    'outer except must catch any exception from _load_aligner',
  );
});

// ── Python: tokens_for and viterbi in numpy ───────────────────────────────────

const LIVE_TOOLS = path.join(process.env.USERPROFILE ?? '', 'Documents', 'AI-PopUp-work', 'venv-mp', 'Scripts', 'python.exe');
const PY = [process.env.ASM_TEST_PYTHON, facePython(), LIVE_TOOLS].find((p) => p && fs.existsSync(p)) ?? null;

test('Python tokens_for: nukta pair is joined, ऑ is folded to ओ, space becomes pipe', { skip: !PY && 'no local Python with numpy' }, () => {
  const script = `
import json
import sys
import unicodedata

${ALIGN_HELPERS_PY}

# Minimal vocab for the test
vocab = {'क': 0, 'ल': 1, 'ओ': 2, 'ड': 3, '|': 4, 'फ': 5, '़': 6}
# फ़ = फ + ़ as NFD; the vocab has no joined form, so parts are added separately
out1 = _tokens_for('क ल', vocab)
assert [t for _, t in out1] == [0, 4, 1], f'space→pipe, got {out1}'

# ऑ folds to ओ
out2 = _tokens_for('ऑ', vocab)
assert [t for _, t in out2] == [2], f'ऑ→ओ fold, got {out2}'

# joined nukta: add 'फ़' to vocab (precomposed form)
import unicodedata as ud
fazz = ud.normalize('NFC', 'फ़')  # फ़ precomposed
vocab2 = {fazz: 99, 'फ': 5, '़': 6}
text_nfc = ud.normalize('NFC', 'फ़')  # precomposed फ़
out3 = _tokens_for(text_nfc, vocab2)
# should use the joined form (99)
assert [t for _, t in out3] == [99], f'nukta joined, got {out3}'

print(json.dumps({'ok': True}))
`;
  const r = spawnSync(PY, ['-I', '-'], { input: script, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim()).ok, true);
});

test('Python viterbi_align_numpy: correct path on a synthetic 3-token, 10-frame emissions matrix', { skip: !PY && 'no local Python with numpy' }, () => {
  const script = `
import json, sys
import numpy as np

${ALIGN_HELPERS_PY}

# vocab: blank=0, A=1, B=2, C=3 ; targets = [A, B, C]
# emissions: 10 frames × 4 vocab; each target dominates 2-3 frames
T, V = 10, 4
em = np.full((T, V), -10.0)
em[0, 0] = 0; em[1, 0] = 0          # blank
em[2, 1] = 0; em[3, 1] = 0          # A (frames 2-3)
em[4, 0] = 0                          # blank
em[5, 2] = 0; em[6, 2] = 0          # B (frames 5-6)
em[7, 0] = 0                          # blank
em[8, 3] = 0; em[9, 3] = 0          # C (frames 8-9)

path = _viterbi_align_numpy(em, [1, 2, 3], 0)
assert len(path) == 10, f'path length {len(path)}'
# States: 0=blank, 1=A, 2=blank, 3=B, 4=blank, 5=C
# Odd states are tokens: state 1 = A, state 3 = B, state 5 = C
a_frames = [f for f, s in enumerate(path) if s == 1]
b_frames = [f for f, s in enumerate(path) if s == 3]
c_frames = [f for f, s in enumerate(path) if s == 5]
assert len(a_frames) > 0, f'A not found in path {path}'
assert len(b_frames) > 0, f'B not found in path {path}'
assert len(c_frames) > 0, f'C not found in path {path}'
# A should appear before B, B before C
assert a_frames[0] < b_frames[0] < c_frames[0], f'order wrong: A@{a_frames}, B@{b_frames}, C@{c_frames}'
print(json.dumps({'path': path, 'a_frames': a_frames, 'b_frames': b_frames, 'c_frames': c_frames}))
`;
  const r = spawnSync(PY, ['-I', '-'], { input: script, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim());
  assert.ok(out.a_frames.length > 0);
  assert.ok(out.b_frames.length > 0);
  assert.ok(out.c_frames.length > 0);
  assert.ok(out.a_frames[0] < out.b_frames[0]);
  assert.ok(out.b_frames[0] < out.c_frames[0]);
});

test('ALIGNER_MODEL and ALIGNER_KNOWN_COMMIT are defined', () => {
  assert.equal(ALIGNER_MODEL, 'ai4bharat/indicwav2vec-hindi');
  assert.match(ALIGNER_KNOWN_COMMIT, /^[0-9a-f]{40}$/, 'full git commit hash');
});
