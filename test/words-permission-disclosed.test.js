// The sixth review of the words permission (Dec 2026), 1 and 2: a yes counts only for the reader the page really showed, with a file he adds (1) and with
// a press on the page of his takes or on the first edit (2). The upload, the presses and the jobs run as the app runs them; the network only counts,
// the clip is a made-up grey one. The tests with a number fail on the patch as it was reviewed; the others say what must keep working.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { FIRST, KEYS, call, freeOnly, page, press, pressed, video } from './words-permission-helpers.js';
import { NO_KEYS, metaOf, offlineModel } from './heard-here-helpers.js';
import { runNext } from './heard-run-helpers.js';
import { paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { registerContent } from '../src/web/api-content.js';
import { createRouter, fail as failed } from '../src/web/http.js';
import { sendsLines, truthOf as truthFor } from '../public/v5/core/send-truth.model.js';

const HEAR = 'takes.transcribe';
const FIRST_EDIT = 'editor.first-edit';
const SKIP = !ffmpegVersion() && 'FFmpeg not installed';
const HIS = /secret|bhaav|batana|grahak|invoice|naya maal/;
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
const readBy = (v, ai) => { v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, ai } }; };
const answerOf = (v, id) => { const { toldReader = null, toldRev = 0 } = metaOf(v, id); return [toldReader, toldRev]; };
const jobsOf = (v) => v.db.all('SELECT id, type, status FROM jobs ORDER BY rowid');

/* 1. A file he adds */

let clip = null;
/** Half a second of grey with a tone: no person, no real sound. */
async function madeUpClip() {
  if (clip) return clip;
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `src-${newId('t')}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=160x284:r=30:d=0.5', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=0.5', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  clip = fs.readFileSync(file);
  return clip;
}

/** One request on the routes of api-content.js, as the server runs it. */
async function ask(v, method, url, req = Readable.from([])) {
  const router = createRouter();
  const keys = () => v.secrets ?? KEYS; // as they are at each moment
  registerContent(router, { db: v.db, secrets: { has: (n) => keys().has(n), get: (n) => keys().get(n) }, getSettings: () => v.settings });
  const u = new URL(url, 'http://127.0.0.1');
  const { handler, params } = router.match(method, u.pathname);
  const got = {};
  const res = { writeHead(status) { got.status = status; }, end(text) { const { data, error } = JSON.parse(text); Object.assign(got, { data, error }); } };
  try { await handler(req, res, params, u); } catch (err) { failed(res, err); }
  return got;
}
const truthOf = async (v) => (await ask(v, 'GET', `/api/content/${v.contentId}/record-truth`)).data;
const address = (v, { key, reader }) => `/api/assets?${new URLSearchParams({ kind: 'take_video', content_id: v.contentId, usage_rights: 'owned', voice_consent: '1', filename: 'new.mp4', ...(key === undefined ? {} : { truth_key: key }), ...(reader === undefined ? {} : { reader }) })}`;
const upload = async (v, sent) => ask(v, 'POST', address(v, sent), Object.assign(Readable.from([await madeUpClip()]), { viaPhone: false }));
/** The same while something changes before the last byte has come. */
async function slowUpload(v, sent, change) {
  const bytes = await madeUpClip();
  const req = Object.assign(new PassThrough(), { viaPhone: false });
  const pending = ask(v, 'POST', address(v, sent), req);
  req.write(bytes.subarray(0, 100));
  await new Promise((r) => { setTimeout(r, 30); });
  await change();
  req.end(bytes.subarray(100));
  return pending;
}
/** A recording with an edit and two files that Google may read; `ai`: who reads now. */
async function withEdit(t, ai) {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  assert.equal((await pressed(t, v, FIRST_EDIT)).error, null);
  readBy(v, ai);
  return v;
}
/** The new file gets words, Google may be asked again, and he asks for a change: did his words go out? */
async function laterChat(t, v, id) {
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.transcript', json(?)) WHERE id = ?", JSON.stringify(FIRST), id);
  readBy(v, 'free');
  const { sent } = await pressed(t, v, 'content.edit_chat');
  return sent.filter((s) => HIS.test(s.body)).length;
}
const lastTake = (v) => v.db.get("SELECT id FROM assets WHERE kind = 'take_video' AND content_id = ? ORDER BY rowid DESC LIMIT 1", v.contentId).id;
const takesIn = (v) => v.db.get("SELECT COUNT(*) AS n FROM assets WHERE kind = 'take_video' AND content_id = ?", v.contentId).n;

test('1. the page said "AI on this PC", the upload says Google: refused before the file is kept, no yes, no job', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'local');
  const { reader, keys } = await truthOf(v);
  assert.equal(reader, 'here');
  const before = jobsOf(v);
  const up = await upload(v, { key: keys.camera, reader: 'google' });
  assert.deepEqual([up.status, up.error?.code, takesIn(v), jobsOf(v)], [409, 'record_changed', 2, before]);
});

test('1. who reads changed since the page was opened, where the sound goes did not: refused, and the page as it is now is taken', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  const old = await truthOf(v);
  readBy(v, 'local');
  const now = await truthOf(v);
  assert.equal(old.soundGoes, now.soundGoes);
  const up = await upload(v, { key: old.keys.camera, reader: old.keys.reader });
  assert.deepEqual([up.status, up.error?.code, takesIn(v)], [409, 'record_changed', 2]);
  const again = await upload(v, { key: now.keys.camera, reader: now.keys.reader });
  assert.deepEqual([again.status, answerOf(v, again.data.id)], [201, ['here', 1]]);
});

test('1. who reads changes while the file is coming: the file is kept, nothing is told, nothing starts, and a later chat sends no word', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  const { keys } = await truthOf(v);
  const before = jobsOf(v);
  const up = await slowUpload(v, { key: keys.camera, reader: 'google' }, () => readBy(v, 'local'));
  assert.deepEqual([up.status, up.data?.promiseBroken, answerOf(v, up.data?.id), jobsOf(v)], [201, true, [null, 0], before]);
  assert.equal(await laterChat(t, v, up.data.id), 0);
});

test('1. the free AI is gone when the file has come: no yes is kept', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  const { keys } = await truthOf(v);
  const up = await slowUpload(v, { key: keys.camera, reader: 'google' }, () => { v.secrets = NO_KEYS; });
  assert.deepEqual([up.status, up.data?.promiseBroken, answerOf(v, up.data?.id)], [201, true, [null, 0]]);
});

for (const [what, keyOf] of [['with no key', () => undefined], ['with the key of an older page', (k) => k.replace(/\|reader=.*$/, '')]]) {
  test(`1. an upload ${what} says Google: the file is kept, and that is no yes`, { skip: SKIP }, async (t) => {
    const v = await withEdit(t, 'free');
    const { keys } = await truthOf(v);
    const up = await upload(v, { key: keyOf(keys.camera), reader: 'google' });
    assert.deepEqual([up.status, up.data?.promiseBroken, answerOf(v, up.data?.id)], [201, undefined, [null, 0]]);
    assert.ok(up.data.aiEditStarts, 'its words are still found, as before');
    assert.equal(await laterChat(t, v, up.data.id), 0);
  });
}

test('1. the page said "no AI", the upload says Google: refused', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  v.secrets = NO_KEYS;
  const { reader, keys } = await truthOf(v);
  assert.equal(reader, 'none');
  v.secrets = KEYS;
  const up = await upload(v, { key: keys.camera, reader: 'google' });
  assert.deepEqual([up.status, up.error?.code, takesIn(v)], [409, 'record_changed', 2]);
});

for (const [why, off] of [['off', { fromRecorder: false }], ['points', { engine: 'points' }]]) {
  test(`1. the app does not find the words by itself (${why}), so the page says that nothing is sent and names no AI: an upload from it is no yes`, { skip: SKIP }, async (t) => {
    const v = await withEdit(t, 'free');
    v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, ...off } };
    const truth = await truthOf(v);
    assert.deepEqual([truth.soundGoes, truth.why, sendsLines('camera', truthFor(truth), 'add').some((line) => /Google/.test(line))], ['nowhere', why, false]);
    const up = await upload(v, { key: truth.keys.camera, reader: truth.keys.reader });
    assert.deepEqual([up.status, answerOf(v, up.data?.id)], [201, ['none', 1]]);
    const lie = await upload(v, { key: truth.keys.camera, reader: 'google' });
    assert.deepEqual([lie.status, lie.error?.code], [409, 'record_changed']);
    assert.equal(await laterChat(t, v, up.data.id), 0);
  });
}

test('1. from the phone nothing starts by itself: the page names no AI, and the file is no yes', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  const truth = (await ask(v, 'GET', `/api/content/${v.contentId}/record-truth`, { viaPhone: true })).data;
  assert.deepEqual([truth.why, truth.reader], ['phone', 'none']);
  const up = await ask(v, 'POST', address(v, { key: truth.keys.camera, reader: truth.keys.reader }), Object.assign(Readable.from([await madeUpClip()]), { viaPhone: true }));
  assert.deepEqual([up.status, answerOf(v, up.data?.id)], [201, ['none', 1]]);
});

test('a video that was taken back meanwhile: "not found" at once, and not "a setting changed"', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  const { keys } = await truthOf(v);
  const up = await upload({ ...v, contentId: 'cnt_gone' }, { key: keys.camera, reader: keys.reader });
  assert.deepEqual([up.status, up.error?.code], [404, 'not_found']);
});

test('the page said Google and Google it is: the yes is kept with the file, its run waits, and a later chat may send its words', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  const { keys } = await truthOf(v);
  const up = await upload(v, { key: keys.camera, reader: keys.reader });
  assert.deepEqual([up.status, up.data?.promiseBroken, answerOf(v, up.data?.id)], [201, undefined, ['google', 1]]);
  assert.ok(up.data.aiEditStarts);
  assert.equal(metaOf(v, up.data.id).promise, 'pc|false', 'the promise about the sound says nothing about the reader');
  assert.ok(await laterChat(t, v, up.data.id) > 0);
});

test('the page said "no AI" and nobody reads: that is kept, also when Google could read by the time the file has come', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  v.secrets = NO_KEYS;
  const { keys } = await truthOf(v);
  const up = await slowUpload(v, { key: keys.camera, reader: 'none' }, () => { v.secrets = KEYS; });
  assert.deepEqual([up.status, up.data?.promiseBroken, answerOf(v, up.data?.id)], [201, undefined, ['none', 1]]);
  assert.equal(await laterChat(t, v, up.data.id), 0);
});

test('only the reader changed after his file was queued: the sound still goes where the page said, by its own promise', { skip: SKIP }, async (t) => {
  const v = await withEdit(t, 'free');
  const { keys } = await truthOf(v);
  const up = await upload(v, { key: keys.camera, reader: keys.reader });
  readBy(v, 'local');
  const { heard, sent } = await runNext(t, v, { said: { 'new.mp4': FIRST.words } });
  assert.deepEqual([up.status, heard, sent], [201, ['new.mp4'], []]);
});

/* 2. A press on a page that showed another reader */

for (const type of [HEAR, FIRST_EDIT]) {
  for (const [said, showed, change] of [
    ['google', 'none', (v) => { v.secrets = KEYS; }],
    ['google', undefined, () => {}],
  ]) {
    test(`2. ${type}: the page showed ${showed ? '"no AI"' : 'nobody (an older page)'}, the press says Google: refused, no answer kept, no job`, async () => {
      const v = free(video());
      if (showed) v.secrets = NO_KEYS;
      const shown = await page(v, type);
      if (showed) assert.deepEqual([shown.reader, shown.asks.shown], [showed, showed]);
      else delete shown.asks.shown;
      change(v);
      const got = await press(v, type, { shown });
      assert.deepEqual([got.status, got.error?.code, v.ids.map((id) => answerOf(v, id)), jobsOf(v)], [409, 'reader_changed', [[null, 0], [null, 0]], []], said);
      const now = await press(v, type);
      assert.equal(now.status, 202, 'the page as it is now is taken');
      assert.equal(answerOf(v, v.ids[0])[0], type === HEAR ? null : 'google');
    });
  }
}

test('2. "Write the words again" on a page that showed "no AI": Google is no yes there either', async () => {
  const v = free(video());
  v.secrets = NO_KEYS;
  const { asks, toHear } = await page(v, HEAR);
  v.secrets = KEYS;
  const got = await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'google', again: [v.ids[0]], takeIds: toHear, asks });
  assert.deepEqual([got.status, got.error?.code, answerOf(v, v.ids[0]), jobsOf(v)], [409, 'reader_changed', [null, 0], []]);
});

test('a page that showed "no AI" may still say so when Google can read now: the take is heard, and that is no yes', async () => {
  const v = free(video());
  v.secrets = NO_KEYS;
  const { asks, toHear } = await page(v, HEAR);
  v.secrets = KEYS;
  const got = await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'none', again: [v.ids[0]], takeIds: toHear, asks });
  assert.deepEqual([got.status, answerOf(v, v.ids[0])], [202, ['none', 1]]);
});

test('"Simple rules" is taken from any page, also one that shows nobody', async () => {
  const v = free(video('google', 'google'));
  const got = await call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, { ai: false, reader: 'google' });
  assert.deepEqual([got.status, v.ids.map((id) => answerOf(v, id)[0])], [202, ['rules', 'rules']]);
});

test('the same press twice on a page that showed Google is one job and one yes, on both buttons', async () => {
  for (const type of [HEAR, FIRST_EDIT]) {
    const v = free(video());
    const shown = await page(v, type);
    const send = () => (type === HEAR ? call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'google', again: [v.ids[0]], takeIds: shown.toHear, asks: shown.asks }) : press(v, type, { shown }));
    const [one, two] = [await send(), await send()];
    assert.deepEqual([one.status, two.status, jobsOf(v).length, answerOf(v, v.ids[0])], [202, 202, 1, ['google', 1]], type);
  }
});
