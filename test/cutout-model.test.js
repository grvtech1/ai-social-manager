// The cut-out model is fetched once, from one address, and another file than the pinned one is thrown away. No network here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MATTING, mattingModel, mattingPlace, NOT_HERE, NOT_RIGHT } from '../src/media/cutout/model.js';
import { sha256 } from '../src/core/util.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutout-model-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const right = Buffer.from('a made-up model');
const wanted = { url: 'https://example.invalid/model.onnx', bytes: right.length, sha256: sha256(right) };
const answer = (body, ok = true) => async (url) => { assert.equal(url, wanted.url); return { ok, body: (async function* parts() { yield body.subarray(0, 4); yield body.subarray(4); })() }; };
const online = async (run) => {
  const before = process.env.ASM_NO_MODEL_DOWNLOADS;
  delete process.env.ASM_NO_MODEL_DOWNLOADS;
  try { return await run(); } finally { process.env.ASM_NO_MODEL_DOWNLOADS = before; }
};

test('cut-out model: its address, size and sha256 are fixed, and it lies in the app\'s own model folder', () => {
  assert.match(MATTING.url, /^https:\/\/github\.com\/PeterL1n\/BackgroundMattingV2\/releases\/download\//);
  assert.match(MATTING.sha256, /^[0-9a-f]{64}$/);
  assert.equal(path.basename(mattingPlace()), 'onnx_mobilenetv2_hd.onnx');
});

test('cut-out model: fetched on the first use, then read from this computer without asking again', async () => {
  const file = path.join(dir, 'one', 'model.onnx');
  assert.deepEqual(await online(() => mattingModel({ get: answer(right), wanted, file })), { file });
  assert.deepEqual(fs.readFileSync(file), right);
  assert.deepEqual(await online(() => mattingModel({ get: () => assert.fail('asked again'), wanted, file })), { file });
  fs.writeFileSync(file, 'broken');
  assert.deepEqual(await online(() => mattingModel({ get: answer(right), wanted, file })), { file }, 'a broken file is fetched again');
});

test('cut-out model: without internet, or when another file comes, there is a sentence and no half file', async () => {
  const file = path.join(dir, 'two', 'model.onnx');
  const failed = (get) => online(() => mattingModel({ get, wanted, file }));
  assert.deepEqual(await failed(async () => { throw new TypeError('fetch failed'); }), { failed: NOT_HERE });
  assert.deepEqual(await failed(answer(right, false)), { failed: NOT_HERE });
  assert.deepEqual(await failed(answer(Buffer.from('b made-up model'))), { failed: NOT_RIGHT });
  assert.deepEqual(await failed(answer(Buffer.concat([right, right]))), { failed: NOT_RIGHT });
  assert.deepEqual(await mattingModel({ get: () => assert.fail('no download is allowed here'), wanted, file }), { failed: NOT_HERE });
  assert.equal(fs.existsSync(path.dirname(file)), false);
});

test('cut-out model: a cancel while it is fetched is a cancel', async () => {
  const stop = new AbortController();
  const reason = new Error('stopped by the owner');
  const get = async () => { stop.abort(reason); throw new Error('aborted'); };
  await assert.rejects(online(() => mattingModel({ get, wanted, file: path.join(dir, 'three.onnx'), signal: stop.signal })), reason);
});
