// The cut-out model is fetched once, from one address, and another file than the pinned one is thrown away. No network here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cutOutModels, FINDING, MATTING, modelFile, NOT_HERE, NOT_RIGHT } from '../src/media/cutout/model.js';
import { sha256 } from '../src/core/util.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutout-model-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const right = Buffer.from('a made-up model');
const wanted = { url: 'https://example.invalid/model.onnx', bytes: right.length, sha256: sha256(right), place: ['its place', 'model.onnx'], also: ['the studio', 'model.onnx'] };
const answer = (body, ok = true) => async (url) => { assert.equal(url, wanted.url); return { ok, status: ok ? 200 : 503, body: (async function* parts() { yield body.subarray(0, 4); yield body.subarray(4); })() }; };
const online = async (run) => {
  const before = process.env.ASM_NO_MODEL_DOWNLOADS;
  delete process.env.ASM_NO_MODEL_DOWNLOADS;
  try { return await run(); } finally { process.env.ASM_NO_MODEL_DOWNLOADS = before; }
};

test('cut-out model: both addresses, sizes and sha256 are fixed', () => {
  assert.match(MATTING.url, /^https:\/\/github\.com\/PeterL1n\/BackgroundMattingV2\/releases\/download\//);
  assert.match(FINDING.url, /^https:\/\/huggingface\.co\/Xenova\/modnet\/resolve\/[0-9a-f]{40}\//, 'one revision, not the newest one');
  for (const model of [MATTING, FINDING]) assert.match(model.sha256, /^[0-9a-f]{64}$/);
});

test('cut-out model: fetched on the first use, then read from this computer without asking again', async () => {
  const folder = path.join(dir, 'one');
  const file = path.join(folder, ...wanted.place);
  assert.deepEqual(await online(() => modelFile(wanted, { get: answer(right), folder })), { file });
  assert.deepEqual(fs.readFileSync(file), right);
  assert.deepEqual(await online(() => modelFile(wanted, { get: () => assert.fail('asked again'), folder })), { file });
  fs.writeFileSync(file, 'broken');
  assert.deepEqual(await online(() => modelFile(wanted, { get: answer(right), folder })), { file }, 'a broken file is fetched again');
});

test('cut-out model: the copy the studio background keeps is used when it is the same file, and never written to', async () => {
  const folder = path.join(dir, 'studio');
  const theirs = path.join(folder, ...wanted.also);
  fs.mkdirSync(path.dirname(theirs), { recursive: true });
  fs.writeFileSync(theirs, right);
  assert.deepEqual(await modelFile(wanted, { folder }), { file: theirs });
  fs.writeFileSync(theirs, 'half of it');
  assert.deepEqual(await online(() => modelFile(wanted, { get: answer(right), folder })), { file: path.join(folder, ...wanted.place) });
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'half of it');
});

test('cut-out model: without internet, or when another file comes, there is a sentence, a reason in the log and no half file', async () => {
  const folder = path.join(dir, 'two');
  const said = [];
  const failed = (get) => online(() => modelFile(wanted, { get, folder, log: (line) => said.push(line) }));
  assert.deepEqual(await failed(async () => { throw new TypeError('fetch failed', { cause: new Error('the certificate is too old') }); }), { failed: NOT_HERE });
  assert.match(said[0], /model\.onnx did not come from example\.invalid \(fetch failed: the certificate is too old\)/);
  assert.deepEqual(await failed(answer(right, false)), { failed: NOT_HERE });
  assert.match(said[1], /answer 503/);
  assert.deepEqual(await failed(answer(Buffer.from('b made-up model'))), { failed: NOT_RIGHT });
  assert.deepEqual(await failed(answer(Buffer.concat([right, right]))), { failed: NOT_RIGHT });
  assert.deepEqual(await modelFile(wanted, { get: () => assert.fail('no download is allowed here'), folder }), { failed: NOT_HERE });
  assert.deepEqual(await cutOutModels({ folder }), { failed: NOT_HERE });
  assert.equal(fs.existsSync(folder), false);
});

test('cut-out model: a cancel while it is fetched is a cancel', async () => {
  const stop = new AbortController();
  const reason = new Error('stopped by the owner');
  const get = async () => { stop.abort(reason); throw new Error('aborted'); };
  await assert.rejects(online(() => modelFile(wanted, { get, folder: path.join(dir, 'three'), signal: stop.signal })), reason);
});
