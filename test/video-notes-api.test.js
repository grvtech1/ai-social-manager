// The notes' routes (src/web/api-video-notes.js): what is refused, that one press saves one note, that no refusal repeats his words,
// and the brief for the maker. No server: the handlers are called as the router would. All videos and words are made up.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { createRouter } from '../src/web/http.js';
import { registerVideoNotes } from '../src/web/api-video-notes.js';
import { notesBrief } from '../src/content/video-notes-brief.js';
import { addNote } from '../src/content/video-notes.js';
import { addVersion } from '../src/content/store.js';
import { POST_STATES } from '../src/publishing/post-states.js';
import { finishedVideo, newVersion, notePackage } from './video-notes-helpers.js';

const WORDS = 'the sky should be purple';

function api(db) {
  const router = createRouter();
  registerVideoNotes(router, { db });
  return async (method, url, body, { viaPhone = false, raw = null } = {}) => {
    let out = '';
    const sent = raw ?? (body === undefined ? null : JSON.stringify(body));
    const req = Object.assign(Readable.from(sent === null ? [] : [Buffer.from(sent)]), { method, url, viaPhone, headers: {} });
    const res = { writeHead: () => {}, setHeader: () => {}, end: (text) => { out = String(text); } };
    const { handler, params } = router.match(method, url);
    await handler(req, res, params);
    return JSON.parse(out).data;
  };
}

const base = (v) => `/api/content/${v.contentId}/notes`;
const press = (v, more = {}) => ({ versionId: v.versionId, renderId: v.renderId, second: 3.2, text: WORDS, key: 'press-key-0001', ...more });
const quiet = (status, code) => (err) => {
  assert.equal(err.status, status, err.message);
  if (code) assert.equal(err.code, code);
  assert.ok(!JSON.stringify([err.message, err.hint, err.details, err.stack]).includes('purple'), 'his words are in no refusal');
  return true;
};

test('a saved note comes back with the list; the same press twice is one note', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const call = api(db);
  const first = await call('POST', base(v), press(v, { text: `  ${WORDS}\r\nand bigger  ` }));
  assert.equal(first.versionId, v.versionId);
  assert.equal(first.renderId, v.renderId, 'the video on Check');
  assert.equal(first.notes.length, 1);
  assert.equal(first.notes[0].text, `${WORDS}\nand bigger`, 'spaces around it go, a new line stays one new line');
  const again = await call('POST', base(v), press(v, { text: `${WORDS}\u2028and bigger` }));
  assert.equal(again.notes.length, 1, 'the line break of a pasted text is a new line too');
  assert.deepEqual((await call('GET', base(v))).notes, again.notes);
});

test('text of 1 to 500 characters and a second inside the video; the body holds nothing else', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const call = api(db);
  const bad = [
    press(v, { text: '' }), press(v, { text: '   \n ' }), press(v, { text: 'purple'.repeat(84) }), press(v, { text: 7 }),
    press(v, { second: -1 }), press(v, { second: '3' }), press(v, { second: null }), press(v, { second: 24.5 }),
    press(v, { key: 'short' }), press(v, { versionId: '../../x' }), press(v, { renderId: undefined }), press(v, { extra: WORDS }),
    press(v, { sent: WORDS }), press(v, { sent: ['purple'.repeat(84)] }), press(v, { sent: Array(6).fill('x') }),
  ];
  for (const body of bad) await assert.rejects(call('POST', base(v), body), quiet(422), JSON.stringify(body).slice(0, 80));
  const infinite = JSON.stringify(press(v)).replace('"second":3.2', '"second":1e400');
  await assert.rejects(call('POST', base(v), undefined, { raw: infinite }), quiet(422));
  await assert.rejects(call('POST', base(v), undefined, { raw: `{"text":"${WORDS}` }), quiet(400, 'bad_json'));
  assert.equal((await call('GET', base(v))).notes.length, 0);
  const full = await call('POST', base(v), press(v, { text: 'x'.repeat(500), second: 0 }));
  assert.equal(full.notes[0].text.length, 500);
});

test('the version must belong to the item, and the item and note must exist', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const other = finishedVideo(db, { title: 'Another made-up video' });
  const call = api(db);
  await assert.rejects(call('POST', base(v), press(v, { versionId: other.versionId })), quiet(404));
  await assert.rejects(call('POST', base(v), press(v, { renderId: other.renderId })), quiet(409));
  await assert.rejects(call('POST', '/api/content/cnt_missing/notes', press(v)), quiet(404));
  await assert.rejects(call('GET', '/api/content/cnt_missing/notes'), quiet(404));
  const { notes: [note] } = await call('POST', base(v), press(v));
  await assert.rejects(call('PUT', `${base(other)}/${note.id}`, { text: WORDS }), quiet(404));
  await assert.rejects(call('DELETE', `${base(other)}/${note.id}`), quiet(404));
  await assert.rejects(call('PUT', `${base(v)}/fb_none`, { text: WORDS }), quiet(404));
  await assert.rejects(call('PUT', `${base(v)}/${note.id}`, { text: ' ' }), quiet(422));
  await assert.rejects(call('POST', `${base(other)}/${note.id}/answer`, { answer: 'fixed', versionId: other.versionId, renderId: other.renderId }), quiet(404));
  assert.equal((await call('GET', base(v))).notes[0].text, WORDS);
});

test('change and remove answer with the list as it is now', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const call = api(db);
  const { notes: [note] } = await call('POST', base(v), press(v));
  assert.equal((await call('PUT', `${base(v)}/${note.id}`, { text: 'green instead' })).notes[0].text, 'green instead');
  assert.deepEqual((await call('DELETE', `${base(v)}/${note.id}`)).notes, []);
  assert.deepEqual((await call('DELETE', `${base(v)}/${note.id}`)).notes, []);
});

test('Fixed and Still there on a new version; a stale screen or a missing second is refused', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const call = api(db);
  await call('POST', base(v), press(v));
  const { notes: two } = await call('POST', base(v), press(v, { second: 12, key: 'press-key-0002', text: 'purple again' }));
  const next = newVersion(db, v.contentId);
  const answer = (note, body) => call('POST', `${base(v)}/${note.id}/answer`, { renderId: next.renderId, ...body });
  await assert.rejects(answer(two[0], { answer: 'fixed', versionId: next.versionId, renderId: v.renderId }), quiet(409, 'version_stale'));
  await assert.rejects(answer(two[0], { answer: 'still', versionId: next.versionId }), quiet(422));
  await assert.rejects(answer(two[0], { answer: 'maybe', versionId: next.versionId }), quiet(422));
  await assert.rejects(answer(two[0], { answer: 'fixed', versionId: v.versionId }), quiet(409, 'version_stale'));
  assert.equal((await answer(two[0], { answer: 'fixed', versionId: next.versionId })).notes.length, 1);
  const { notes, versionId } = await answer(two[1], { answer: 'still', versionId: next.versionId, second: 10.5 });
  assert.equal(versionId, next.versionId);
  assert.deepEqual(notes.map((n) => [n.text, n.second, n.versionId]), [['purple again', 10.5, next.versionId]]);
});

test('the words of a try whose answer was lost find that note again; "undo" opens a fixed one', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const call = api(db);
  await call('POST', base(v), press(v));
  const once = await call('POST', base(v), press(v, { text: 'better words', sent: [WORDS] }));
  assert.deepEqual(once.notes.map((n) => n.text), ['better words']);
  const next = newVersion(db, v.contentId);
  const answer = (kind) => call('POST', `${base(v)}/${once.notes[0].id}/answer`, { answer: kind, versionId: next.versionId, renderId: next.renderId });
  assert.equal((await answer('fixed')).notes.length, 0);
  assert.equal((await answer('undo')).notes.length, 1);
});

test('the brief ends with what the maker may do now: an approved video is asked about first, a posted one is a new video', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  addNote(db, v.contentId, { versionId: v.versionId, second: 3.2, text: 'The button should be green', key: 'press-key-0001' });
  const last = () => notesBrief(db, v.contentId).text.split('\n').at(-1);
  const send = `When the new video is ready, send it back into this same video: import it with contentId "${v.contentId}".`;
  assert.equal(last(), send);
  const state = (s) => db.run('UPDATE content_items SET state = ? WHERE id = ?', s, v.contentId);
  const ask = `The owner has approved this video. Ask them before you send a new one: it takes back their OK and cancels a planned post. After their yes, import it with contentId "${v.contentId}".`;
  for (const s of ['approved', 'scheduled']) { state(s); assert.equal(last(), ask, s); }
  state('published');
  assert.equal(last(), 'This video is already on a platform. The repaired one is a new video: import it without a contentId.');
  state('uploading');
  assert.equal(last(), 'This video is with a platform just now, and no new version is taken until that is settled. Ask the owner first.');
  state('cancelled');
  assert.equal(last(), 'This video was put away. The repaired one is a new video: import it without a contentId.');
  // his OK counts, whatever the state says
  state('failed');
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, 'h', 'approved', 'owner', '2026-12-31T00:00:00Z')", v.contentId, v.versionId);
  assert.equal(last(), ask);
  db.run("UPDATE approvals SET revoked_at = '2026-12-31T01:00:00Z'");
  state('review_required');
  assert.equal(last(), send);
});

test('the brief and the app agree for every state a post can have: where it says "import with contentId", a new version is taken', () => {
  const ends = {};
  for (const post of POST_STATES) {
    const db = freshDb();
    const v = finishedVideo(db);
    addNote(db, v.contentId, { versionId: v.versionId, second: 3, text: 'x', key: 'press-key-0001' });
    // one platform is planned under his OK, the other stands as `post` says
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, 'h', 'approved', 'owner', '2026-12-31T00:00:00Z')", v.contentId, v.versionId);
    db.run("UPDATE content_items SET state = 'scheduled', approved_version_id = ? WHERE id = ?", v.versionId, v.contentId);
    for (const [platform, state] of [['instagram', 'scheduled'], ['youtube', post]]) {
      db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, ?, ?, 'apr_1', ?, 'publish_approved', '2026-12-31T00:00:00Z', '2026-12-31T00:00:00Z')", platform, v.contentId, platform, v.versionId, state);
    }
    const end = notesBrief(db, v.contentId).text.split('\n').at(-1);
    let taken = true;
    try { addVersion(db, v.contentId, notePackage(db), { createdBy: 'test' }); } catch { taken = false; }
    if (end.includes('with contentId')) assert.ok(taken, `${post}: ${end}`);
    if (!taken) assert.match(end, /no new version is taken until that is settled/, post);
    ends[post] = end.replace(/^This video is |^The owner has /, '').split(/[ ,]/)[0];
  }
  assert.deepEqual(ends, {
    pending: 'approved', scheduled: 'approved', missed: 'approved', failed: 'approved', cancelled: 'approved', held_for_review: 'approved',
    uploading: 'with', processing_remote: 'with', needs_reconciliation: 'with', scheduled_remote: 'with',
    published: 'already', uploaded_private: 'already', uploaded_unlisted: 'already',
  });
});

test('live on one platform and planned on another: the owner is asked about the planned post, which would go out as it is', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  addNote(db, v.contentId, { versionId: v.versionId, second: 3, text: 'x', key: 'press-key-0001' });
  for (const [platform, state] of [['youtube', 'published'], ['instagram', 'scheduled']]) {
    db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, ?, ?, 'apr_1', ?, 'publish_approved', '2026-12-31T00:00:00Z', '2026-12-31T00:00:00Z')", platform, v.contentId, platform, v.versionId, state);
  }
  assert.match(notesBrief(db, v.contentId).text, /import it without a contentId\. Ask the owner about the post that is still planned: it goes out as it is\.$/);
});

test('a posted video whose newest version has no film yet: "Fixed" and Undo work, "Still there" needs a film', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const call = api(db);
  const { notes: [note] } = await call('POST', base(v), press(v));
  db.run("UPDATE content_items SET state = 'published' WHERE id = ?", v.contentId);
  const words = addVersion(db, v.contentId, notePackage(db, { title: 'Another made-up title' }), { createdBy: 'test' });
  const answer = (body) => call('POST', `${base(v)}/${note.id}/answer`, { versionId: words.id, renderId: null, ...body });
  assert.equal((await answer({ answer: 'fixed' })).notes.length, 0);
  assert.equal((await answer({ answer: 'undo' })).notes.length, 1);
  await assert.rejects(answer({ answer: 'still', second: 3 }), quiet(422));
  await assert.rejects(call('POST', `${base(v)}/${note.id}/answer`, { answer: 'still', second: 3, versionId: words.id, renderId: v.renderId }), quiet(409, 'version_stale'));
  await assert.rejects(call('POST', `${base(v)}/${note.id}/answer`, { answer: 'fixed', versionId: v.versionId, renderId: null }), quiet(409, 'version_stale'));
});

test('a sentence of more than one line stands on one line of the brief', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  db.run('UPDATE content_versions SET package_json = replace(package_json, ?, ?) WHERE id = ?', 'Open the settings', 'Open the\\nsettings', v.versionId);
  addNote(db, v.contentId, { versionId: v.versionId, second: 3, text: 'Slower', key: 'press-key-0001' });
  assert.match(notesBrief(db, v.contentId).text, /Said then: "Open the settings page\."/);
});

test('the brief: every open note with its second, the sentence, the file and the version', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const call = api(db);
  await call('POST', base(v), press(v, { text: 'The button should be green.\nAnd bigger.' }));
  const next = newVersion(db, v.contentId, { seconds: 30 });
  await call('POST', base(v), press(v, { versionId: next.versionId, renderId: next.renderId, second: 23.4, key: 'press-key-0002', text: 'End sooner' }));
  const brief = await call('GET', `${base(v)}/brief`);
  assert.equal(brief.open, 2);
  assert.equal(brief.text, [
    'Notes for the maker',
    `Video: Made-up video (id ${v.contentId})`,
    '2 open notes. Each time is counted in the file named above it.',
    '',
    'Version 2 (the video on Check now)',
    `File: ${next.file} (0:30 long)`,
    '',
    '1. At 0:23 (23.4 s)',
    '   Change: End sooner',
    '   Said then: "That is the whole trick."',
    '',
    'Version 1 (an earlier video: not yet marked Fixed or Still there)',
    `File: ${v.file} (0:24 long)`,
    '',
    '2. At 0:03 (3.2 s)',
    '   Change: The button should be green.',
    '           And bigger.',
    '   Said then: "Open the settings page."',
    '',
    `When the new video is ready, send it back into this same video: import it with contentId "${v.contentId}".`,
  ].join('\n'));
  const phone = await call('GET', `${base(v)}/brief`, undefined, { viaPhone: true });
  assert.ok(!phone.text.includes(paths.data), 'the laptop’s folders stay on the laptop');
  assert.ok(phone.text.includes(`File: ${path.relative(paths.data, next.file).replaceAll('\\', '/')} (in the app's data folder, 0:30 long)`), phone.text);
});

test('the brief with no open note says so', async () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const brief = await api(db)('GET', `${base(v)}/brief`);
  assert.equal(brief.open, 0);
  assert.match(brief.text, /No open notes\.$/);
});
