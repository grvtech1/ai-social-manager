// P08 C5: src/web/upload-head.js reads a raw upload whose first bytes are a small note (a timeline) and whose rest is one file: the note stays in memory, the file goes
// to disk, the limit is on the file, and a failure leaves no half-written file. Streams stand in for the request; nothing else is touched.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { streamWithHead } from '../src/web/upload-head.js';

const folder = () => fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'asm-head-'));
const body = (...chunks) => Readable.from(chunks.map((c) => Buffer.from(c)));

test('the note is cut off the first bytes, whatever the chunks are, and the rest is the file on disk', async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.src');
  for (const chunks of [['{"fps":30}clip-bytes'], ['{"f', 'ps":30}cl', 'ip-', 'bytes'], ['{"fps":30}', 'clip-bytes']]) {
    fs.rmSync(file, { force: true });
    const got = await streamWithHead(body(...chunks), { headBytes: 10, file, limit: 100 });
    assert.equal(got.head.toString(), '{"fps":30}', JSON.stringify(chunks));
    assert.equal(got.size, 10);
    assert.equal(fs.readFileSync(file, 'utf8'), 'clip-bytes');
  }
});

test('no note: the whole body is the file; a body of the note alone is an empty file', async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const one = await streamWithHead(body('abc', 'def'), { headBytes: 0, file: path.join(dir, 'one.src'), limit: 100 });
  assert.deepEqual([one.head.length, one.size, fs.readFileSync(path.join(dir, 'one.src'), 'utf8')], [0, 6, 'abcdef']);
  const only = await streamWithHead(body('{"a":1}'), { headBytes: 7, file: path.join(dir, 'two.src'), limit: 100 });
  assert.deepEqual([only.head.toString(), only.size], ['{"a":1}', 0]);
});

test('a file over the limit is 413 and leaves no file (the note does not count)', async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'big.src');
  await assert.rejects(() => streamWithHead(body('{}', '0123456789', '0123456789'), { headBytes: 2, file, limit: 15 }), (err) => err.code === 'payload_too_large' && err.status === 413);
  assert.equal(fs.existsSync(file), false);
  const fits = await streamWithHead(body('{}', '0123456789'), { headBytes: 2, file: path.join(dir, 'fits.src'), limit: 10 });
  assert.equal(fits.size, 10, 'a file exactly at the limit is fine');
});

test('a body shorter than the note is refused in plain words and leaves no file; a dropped connection leaves none either', async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const short = path.join(dir, 'short.src');
  await assert.rejects(() => streamWithHead(body('{"a'), { headBytes: 7, file: short, limit: 100 }), (err) => err.status === 400 && err.message === 'The timeline file did not arrive whole.' && err.hint === 'Choose the clip and its timeline file again.');
  assert.equal(fs.existsSync(short), false);
  const dropped = path.join(dir, 'dropped.src');
  const req = new Readable({ read() {} });
  const pending = streamWithHead(req, { headBytes: 0, file: dropped, limit: 100 });
  req.push('half');
  req.destroy(new Error('socket hang up'));
  await assert.rejects(() => pending, (err) => err.code === 'upload_aborted' && err.status === 400);
  assert.equal(fs.existsSync(dropped), false);
});

// ---- P08 fix round (S-L1, L4, S-L3) ----

test('S-L1 a failed upload leaves no file behind, even at once and even when the file is opened after the call (many tries)', async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (let i = 0; i < 25; i += 1) {
    const file = path.join(dir, `a${i}.src`);
    const req = new Readable({ read() {} });
    req.destroy(new Error('socket hang up')); // the error comes in the same breath as the call: the file is not even open yet
    const pending = streamWithHead(req, { headBytes: 0, file, limit: 100 });
    await assert.rejects(() => pending, (err) => err.code === 'upload_aborted');
    assert.equal(fs.existsSync(file), false, `try ${i}: nothing at once`);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(fs.existsSync(file), false, `try ${i}: and nothing a moment later`);
  }
  for (let i = 0; i < 10; i += 1) {
    const file = path.join(dir, `b${i}.src`);
    await assert.rejects(() => streamWithHead(body('0123456789'), { headBytes: 0, file, limit: 4 }), (err) => err.code === 'payload_too_large');
    assert.equal(fs.existsSync(file), false, `too large, try ${i}`);
  }
});

test('L4 a write that fails while the request waits for it does not leave the request paused: the rest is read and dropped; the error says nothing of this PC', async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const req = Readable.from([Buffer.alloc(300_000), Buffer.alloc(300_000), Buffer.alloc(300_000)]);
  const ended = new Promise((resolve) => req.on('end', () => resolve('read to the end')));
  const file = path.join(dir, 'no-such-folder', 'x.src'); // the open fails after the first chunk was written (a full buffer: the request is paused)
  await assert.rejects(() => streamWithHead(req, { headBytes: 0, file, limit: 10e6 }), (err) => err.status === 500 && err.message === 'The file could not be saved.' && !err.message.includes(dir) && !/[A-Za-z]:|\\/.test(`${err.message} ${err.hint ?? ''}`));
  const outcome = await Promise.race([ended, new Promise((r) => setTimeout(() => r('left paused'), 1500))]);
  assert.equal(outcome, 'read to the end');
});

test('S-L3 an interrupted upload says one fixed plain sentence, never the system message with a path in it', async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const req = new Readable({ read() {} });
  const pending = streamWithHead(req, { headBytes: 0, file: path.join(dir, 'c.src'), limit: 100 });
  req.destroy(new Error('read ECONNRESET C:\\Users\\someone\\AppData\\Local\\Temp\\x.src'));
  await assert.rejects(() => pending, (err) => err.code === 'upload_aborted' && err.message === 'The upload was interrupted.' && err.hint === 'Try again.' && !/[A-Za-z]:|\\/.test(err.message));
});

test('a file that cannot be removed (EBUSY) after a failed upload does not crash or hang: the upload still ends with its own error, and one warning says the code only', async (t) => {
  const dir = folder();
  const original = fs.rmSync;
  t.after(() => { fs.rmSync = original; fs.rmSync(dir, { recursive: true, force: true }); });
  const file = path.join(dir, 'busy.src');
  fs.rmSync = (target, ...rest) => {
    if (String(target) === file) throw Object.assign(new Error(`EBUSY: unlink '${target}'`), { code: 'EBUSY' });
    return original(target, ...rest);
  };
  const said = [];
  const req = new Readable({ read() {} });
  req.destroy(new Error('socket hang up'));
  await assert.rejects(() => streamWithHead(req, { headBytes: 0, file, limit: 100, log: { warn: (...args) => said.push(args) } }), (err) => err.code === 'upload_aborted');
  assert.equal(said.length, 1);
  assert.doesNotMatch(JSON.stringify(said), /busy\.src|[A-Za-z]:\\\\/);
  fs.rmSync = original;
  fs.rmSync(file, { force: true });
});
