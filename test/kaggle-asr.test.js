// The takes' transcription on Kaggle and its clean-up (a fake Kaggle here): only the sound goes up,
// with the parts he left out silenced; what a run makes is noted before it is made and the note
// dropped only once the deletion is confirmed; "gone" is trusted only for the token's own account,
// and an item Kaggle may still be making is deleted but checked again later.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promptOf, romanisedWords, silenceFilter, soundArgs, transcribeOnKaggle } from '../src/cloud/asr-kaggle.js';
import { cleanupKaggle } from '../src/cloud/kaggle-cleanup.js';
import { AppError, IntegrationError } from '../src/core/errors.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';

const refused = () => new AppError('kaggle_auth', 'Kaggle refused the request (403)');

/** A Kaggle account in memory: items exist once made; a lookup of a missing one answers 403, as Kaggle does. */
function fakeKaggle({ owner = 'grv', who = owner, readyAfter = 1, kernel = 'complete', outputs = {}, visible = true } = {}) {
  const state = { datasets: new Set(), kernels: new Set(), calls: [], uploads: [], code: null };
  let polls = 0;
  return {
    state,
    async whoami() {
      if (who instanceof Error) throw who;
      return who;
    },
    async uploadFile(file, name) {
      state.calls.push(`upload ${name}`);
      state.uploads.push({ name, head: fs.readFileSync(file).subarray(0, 4).toString('latin1') });
      return `tok-${name}`;
    },
    async createDataset({ slug }) {
      state.calls.push(`create dataset ${slug}`);
      state.datasets.add(slug);
    },
    async datasetStatus({ slug }) {
      if (!state.datasets.has(slug) || !visible) throw refused();
      polls += 1;
      return polls >= readyAfter ? 'READY' : 'PENDING';
    },
    async saveKernel({ slug, code }) {
      state.calls.push(`save notebook ${slug}`);
      state.kernels.add(slug);
      state.code = code;
    },
    async kernelStatus({ slug }) {
      if (!state.kernels.has(slug)) throw refused();
      return { status: kernel };
    },
    async kernelOutput() {
      return { files: Object.keys(outputs).map((n) => ({ fileName: `out/${n}.json`, url: `https://kaggle.test/${encodeURIComponent(n)}` })) };
    },
    async download(url, out) {
      fs.writeFileSync(out, JSON.stringify(outputs[decodeURIComponent(url.split('/').pop())]));
    },
    async deleteDataset({ slug }) {
      state.calls.push(`delete dataset ${slug}`);
      state.datasets.delete(slug);
    },
    async deleteKernel({ slug }) {
      state.calls.push(`delete notebook ${slug}`);
      state.kernels.delete(slug);
    },
  };
}

test('promptOf: at most 600 characters, never through the middle of an emoji', () => {
  assert.equal(promptOf('a'.repeat(700)).length, 600);
  const cut = promptOf(`${'a'.repeat(599)}😀😀`);
  assert.equal(Array.from(cut).length, 600);
  assert.ok(cut.endsWith('😀'), 'the emoji kept whole');
  assert.equal(promptOf(null), '');
});

test('silenceFilter and soundArgs: the sound put on the picture clock, the parts he left out silenced; nothing else changes it', () => {
  assert.equal(silenceFilter([]), null);
  assert.equal(silenceFilter([{ from: 2, to: 1 }, { from: Number.NaN, to: 3 }, { from: 0, to: Infinity }]), null, 'only real, forward ranges');
  assert.equal(silenceFilter([{ from: 1, to: 2.5 }, { from: 4, to: 5 }]), "volume=enable='between(t,1.000,2.500)':volume=0,volume=enable='between(t,4.000,5.000)':volume=0");
  assert.deepEqual(soundArgs('in.mp4', 'out.flac'), ['-y', '-v', 'error', '-i', 'in.mp4', '-vn', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '16000', 'out.flac']);
  const args = soundArgs('in.mp4', 'out.flac', [{ from: 1, to: 2 }]);
  assert.equal(args[args.indexOf('-af') + 1], "aresample=async=1:first_pts=0,volume=enable='between(t,1.000,2.000)':volume=0", 'its start padded and gaps filled first, then the part left out silenced');
  assert.ok(args.includes('-vn'), 'never the picture');
});

test('romanisedWords: in order, punctuation dropped, a word out of order dropped, an end before its start mended', () => {
  const words = romanisedWords({ hindi: { words: [
    { w: ' नमस्ते', s: 0.5, e: 0.9 },
    { w: ' ,', s: 0.9, e: 1 },
    { w: ' Claude', s: 1.0, e: 1.4 },
    { w: ' पहले', s: 0.7, e: 0.8 },
    { w: ' test', s: 2, e: 1.5 },
    { w: ' <b>', s: 3, e: 3.2 },
  ] } });
  assert.deepEqual(words.map((w) => w.text), ['namaste', 'Claude', 'test', 'b']);
  assert.deepEqual([words[2].start, words[2].end], [2, 2], 'the end mended to the start');
  assert.deepEqual(romanisedWords(null), []);
});

test('cleanupKaggle: deleted and checked for the token\'s own account; another account, a refused token or a young item is never called gone', async () => {
  const k = fakeKaggle();
  k.state.datasets.add('d1');
  k.state.kernels.add('n1');
  const done = await cleanupKaggle({ kaggle: k, owner: 'grv', dataset: { slug: 'd1', created: true }, notebook: { slug: 'n1', created: true } });
  assert.equal(done.allVerified, true);
  assert.deepEqual(k.state.calls, ['delete dataset d1', 'delete notebook n1']);

  // The token now belongs to someone else: Kaggle's 403 means nothing, so nothing is deleted or called gone.
  const other = fakeKaggle({ who: 'someone' });
  other.state.datasets.add('d2');
  const r = await cleanupKaggle({ kaggle: other, owner: 'grv', dataset: { slug: 'd2', created: true }, notebook: { slug: 'n2', created: false } });
  assert.equal(r.allVerified, false);
  assert.match(r.pending[0], /token is now someone's, not grv's .* delete it in Kaggle/);
  assert.equal(r.resources[1].verified, true, 'a notebook never made needs nothing');
  assert.deepEqual(other.state.calls, []);
  const bad = await cleanupKaggle({ kaggle: fakeKaggle({ who: refused() }), owner: 'grv', dataset: { slug: 'd3', created: true } });
  assert.match(bad.pending[0], /did not accept the token/);

  // Just made (its create timed out): deleted anyway, but only confirmed later.
  const young = fakeKaggle({ visible: false });
  young.state.datasets.add('d4');
  const y = await cleanupKaggle({ kaggle: young, owner: 'grv', dataset: { slug: 'd4', created: true }, young: { dataset: true } });
  assert.deepEqual(young.state.calls, ['delete dataset d4']);
  assert.match(y.pending[0], /only just created: checked again later/);

  // A dropped connection while checking is "could not check", never "gone".
  const flaky = { ...fakeKaggle(), datasetStatus: async () => { throw new IntegrationError('Kaggle could not be reached', { retryable: true }); } };
  const f = await cleanupKaggle({ kaggle: flaky, owner: 'grv', dataset: { slug: 'd5', created: true } });
  assert.match(f.pending[0], /could not check/);

  const kept = await cleanupKaggle({ kaggle: fakeKaggle(), owner: 'grv', notebook: { slug: 'n6', created: true }, keepNotebook: true });
  assert.match(kept.pending[0], /kept on request/);
});

async function takeFile(dir) {
  const file = path.join(dir, 'take.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:d=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return file;
}

test('transcribeOnKaggle: noted before anything is made, only FLAC sound goes up, outputs for other names ignored, deleted and checked, then un-noted', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-kasr-'));
  try {
    const file = await takeFile(dir);
    const result = { hindi: { words: [{ w: ' haan', s: 0.1, e: 0.4 }] } };
    const k = fakeKaggle({ outputs: { ast_1: result, evil: { hindi: { words: [] } }, '../../ast_1x': result } });
    const notes = [];
    const prompt = `Claude ne "police" ko\n${'x'.repeat(900)}`;
    const r = await transcribeOnKaggle({ kaggle: k, files: [{ name: 'ast_1', path: file, exclude: [{ from: 0.5, to: 1 }] }], prompt, sleep: async () => {}, pollMs: 0,
      track: (n) => { notes.push(n); k.state.calls.push('noted'); }, untrack: (n) => k.state.calls.push(`un-noted ${n.dataset === notes[0].dataset}`) });
    assert.equal(k.state.calls[0], 'noted', 'noted before the first upload');
    assert.deepEqual(k.state.uploads, [{ name: 'ast_1.flac', head: 'fLaC' }]);
    assert.deepEqual(Object.keys(r.results), ['ast_1']);
    assert.match(k.state.code, /faster-whisper>=1\.1,<2/);
    // The prompt goes in as a string literal holding JSON: nothing in it can end the literal or add code.
    const literal = k.state.code.match(/json\.loads\(("(?:[^"\\]|\\.)*")\) or None/);
    assert.ok(literal, 'one string literal');
    assert.equal(JSON.parse(JSON.parse(literal[1])), promptOf(prompt), 'the prompt, cut to 600 characters');
    assert.equal(r.cleanup.allVerified, true);
    assert.deepEqual(k.state.calls.slice(-3), [`delete dataset ${notes[0].dataset}`, `delete notebook ${notes[0].notebook}`, 'un-noted true']);
    assert.equal(notes[0].owner, 'grv');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('transcribeOnKaggle: a failed run is still deleted; a dataset Kaggle never showed stays noted for the later sweep', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-kasr-'));
  try {
    const file = await takeFile(dir);
    const failed = fakeKaggle({ kernel: 'error' });
    const un = [];
    await assert.rejects(transcribeOnKaggle({ kaggle: failed, files: [{ name: 'ast_1', path: file }], sleep: async () => {}, pollMs: 0, untrack: (n) => un.push(n) }), /ended: error/);
    assert.equal(failed.state.datasets.size + failed.state.kernels.size, 0, 'both deleted');
    assert.equal(un.length, 1);

    const hidden = fakeKaggle({ visible: false });
    const un2 = [];
    await assert.rejects(transcribeOnKaggle({ kaggle: hidden, files: [{ name: 'ast_1', path: file }], sleep: async () => {}, pollMs: 0, untrack: (n) => un2.push(n) }), /never became ready/);
    assert.ok(hidden.state.calls.some((c) => c.startsWith('delete dataset')), 'deleted anyway');
    assert.ok(!hidden.state.calls.some((c) => c.startsWith('save notebook')), 'no notebook for a dataset that never showed');
    assert.equal(un2.length, 0, 'not confirmed: the note stays for the sweep');

    await assert.rejects(transcribeOnKaggle({ kaggle: fakeKaggle(), files: [{ name: '../x', path: file }] }), /not safe/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('transcribeOnKaggle: a notebook Kaggle refused leaves nothing to check later; one lost to a dropped connection stays noted', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-kasr-'));
  try {
    const file = await takeFile(dir);
    const refusedRun = fakeKaggle();
    refusedRun.saveKernel = async () => { throw new IntegrationError('Kaggle saveKernel failed (400): bad request', { retryable: false }); };
    const un = [];
    const r1 = transcribeOnKaggle({ kaggle: refusedRun, files: [{ name: 'ast_1', path: file }], sleep: async () => {}, pollMs: 0, untrack: (n) => un.push(n) });
    await assert.rejects(r1, /failed \(400\)/);
    assert.equal(refusedRun.state.datasets.size, 0, 'the sound is deleted');
    assert.ok(!refusedRun.state.calls.some((c) => c.startsWith('delete notebook')), 'no notebook to delete');
    assert.equal(un.length, 1, 'confirmed: nothing left for the sweep, no false warning');

    const lost = fakeKaggle();
    lost.saveKernel = async ({ slug }) => {
      lost.state.kernels.add(slug);
      throw new IntegrationError('Kaggle could not be reached (saveKernel): socket hang up', { retryable: true });
    };
    const un2 = [];
    await assert.rejects(transcribeOnKaggle({ kaggle: lost, files: [{ name: 'ast_1', path: file }], sleep: async () => {}, pollMs: 0, untrack: (n) => un2.push(n) }), /could not be reached/);
    assert.ok(lost.state.calls.some((c) => c.startsWith('delete notebook')), 'deleted anyway');
    assert.equal(lost.state.kernels.size, 0);
    assert.equal(un2.length, 0, 'a notebook that may exist stays noted until the sweep confirms it');

    const noDataset = fakeKaggle();
    noDataset.createDataset = async () => { throw new AppError('kaggle_auth', 'Kaggle refused the request (createDataset: 403)'); };
    const un3 = [];
    await assert.rejects(transcribeOnKaggle({ kaggle: noDataset, files: [{ name: 'ast_1', path: file }], sleep: async () => {}, pollMs: 0, untrack: (n) => un3.push(n) }), /refused/);
    assert.equal(un3.length, 1, 'a refused dataset was never made');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
