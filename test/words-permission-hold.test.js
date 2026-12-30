// The third review of the words permission (Dec 2026), found by our own reader of its fixes: an AI edit he asked for is never made by the simple
// rules because something changed meanwhile, an order is about the draft it was sent with, "Hear it again" listens to what its page showed, and a
// "do not use" mark counts on either clock of the words. Fake network, made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE, KEYS, boundTo, busy, call, edited, freeOnly, hostsOf, kept, newVersion, page, press, pressed, queued, refused, reply, video, waiting, withSuggestions } from './words-permission-helpers.js';
import { addFile } from './heard-here-helpers.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { meaningForRecording } from '../src/content/recording-start.js';
import { currentVersion } from '../src/content/store.js';
import { enqueue } from '../src/jobs/queue.js';
import { parseJson } from '../src/core/util.js';

const [PROPOSE, CHAT, FIRST_EDIT, HEAR] = ['content.edit_propose', 'content.edit_chat', 'editor.first-edit', 'takes.transcribe'];
const url = (v, rest) => `/api/content/${v.contentId}/${rest}`;
const setMeta = (v, id, path, value) => v.db.run('UPDATE assets SET meta_json = json_set(meta_json, ?, json(?)) WHERE id = ?', path, JSON.stringify(value), id);
const metaOf = (v, id) => parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json);
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
const payloadOf = (v, type) => parseJson(v.db.get("SELECT payload_json FROM jobs WHERE type = ? AND status = 'queued'", type).payload_json);
const versionOf = (v) => currentVersion(v.db, v.contentId).id;
const SECRET = /secret|bhaav|batana/;

/* The first edit */

test('a mark comes while the AI is asked for the first edit, and it answers: no edit is made of it', async (t) => {
  const v = free(video('google', 'google'));
  const before = versionOf(v);
  const ran = await pressed(t, v, FIRST_EDIT, { answer: () => { setMeta(v, v.ids[1], '$.exclude', [{ from: 0, to: 3.2 }]); return reply({ lines: [], order: [], short: [] }); } });
  assert.deepEqual([ran.error?.code, versionOf(v)], ['conflict', before]);
  assert.match(ran.error.message, /changed while this waited\. Ask again/);
});

test('no AI answered and nothing changed: the first edit is made by the simple rules, as before', async (t) => {
  const v = free(video('google', 'google'));
  const before = versionOf(v);
  const ran = await pressed(t, v, FIRST_EDIT, { answer: () => busy() });
  assert.equal(ran.error, null);
  assert.ok(ran.sent.length > 0);
  assert.notEqual(versionOf(v), before);
});

test('words written anew while the lines are being fitted: the AI is not asked with the older ones', async () => {
  const v = free(video('google', 'google'));
  const log = [];
  let asked = 0;
  const run = meaningForRecording({ db: v.db, secrets: KEYS, settings: v.settings, contentId: v.contentId, all: true, log: (text) => log.push(text), ask: async ({ check }) => { check(); asked += 1; return {}; } });
  setMeta(v, v.ids[1], '$.transcript.words[1].text', 'gupt'); // the fitting runs on another thread now
  assert.deepEqual([await run, asked], [null, 0]);
  assert.match(log.join('\n'), /takes changed while this waited/);
});

/* The chat */

/** An edit with a draft row, and a newer version saved on another page, with another picture: the draft gets a new number when it is read for a step. */
async function draftBehind(t) {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  getEditorDraft(v.db, v.contentId);
  newVersion(v, (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, shot: s.shot === 'cutaway' ? 'face' : 'cutaway' })) }));
  return v;
}

test('a draft made before a new version from another page: his order goes on to the suggestions', async (t) => {
  const v = await draftBehind(t);
  assert.equal((await press(v, CHAT)).status, 202);
  const { error, sent } = await queued(t, v, CHAT);
  assert.deepEqual([error, sent, waiting(v, PROPOSE)], [null, [], 1]);
  const { about } = payloadOf(v, PROPOSE);
  assert.equal(about.draftRev, 1, 'the number did move');
  assert.deepEqual([about.baseVersionId, about.draftRev], [versionOf(v), getEditorDraft(v.db, v.contentId).rev]);
});

test('... and not when he changed the draft while the order waited', async (t) => {
  const v = await draftBehind(t);
  assert.equal((await press(v, CHAT)).status, 202);
  commandEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev, { type: 'pace.set', speed: 1.05 });
  refused(await queued(t, v, CHAT), 'conflict', /Your edit changed while this waited/);
  assert.equal(waiting(v, PROPOSE), 0);
});

/* "Hear it again" */

/** One take with words and one without. */
function halfHeard() {
  const v = video('google');
  v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript') WHERE id = ?", v.ids[1]);
  return v;
}
/** He presses it on the page as it was when he opened it (`shown`), else as it is now. */
const hearAgain = async (v, body, shown = null) => call(v, 'POST', url(v, 'takes/transcribe'), { reader: 'google', asks: (shown ?? await page(v, HEAR)).asks, ...body });

test('one take is heard again, and the page shows another without words: a yes for both, and the job listens to both alone', async () => {
  const v = halfHeard();
  const { toHear } = await page(v, HEAR);
  assert.deepEqual(toHear, [v.ids[1]]);
  const { status } = await hearAgain(v, { again: [v.ids[0]], takeIds: toHear });
  assert.deepEqual([status, kept(v)], [202, ['google', 'google']]);
  const { only, press: pressedFor, bound, ...rest } = payloadOf(v, HEAR);
  assert.ok(pressedFor && bound);
  assert.deepEqual([rest, [...only ?? []].sort()], [{ contentId: v.contentId, again: [v.ids[0]] }, [...v.ids].sort()]);
});

test('a take added since that page was opened: hearing one again is refused, with no yes and no job', async () => {
  const v = halfHeard();
  const shown = await page(v, HEAR);
  v.ids.push(addFile(v, 'new.mp4', {}));
  const { status } = await hearAgain(v, { again: [v.ids[0]], takeIds: shown.toHear }, shown);
  assert.deepEqual([status, waiting(v, HEAR), kept(v)], [409, 0, ['google', undefined, undefined]]);
});

test('a page that names only the take to hear again: that one alone is heard, and the yes is for it alone', async () => {
  const v = halfHeard();
  assert.equal((await hearAgain(v, { again: [v.ids[0]] })).status, 202);
  assert.deepEqual([payloadOf(v, HEAR).only, kept(v)], [[v.ids[0]], ['google', undefined]]);
});

test('every take has words, and one is heard again: the page shows none without words, and the job hears that one', async () => {
  const v = video('google');
  const { toHear } = await page(v, HEAR);
  assert.deepEqual(toHear, []);
  assert.equal((await hearAgain(v, { again: [v.ids[1]], takeIds: toHear })).status, 202);
  assert.deepEqual([payloadOf(v, HEAR).only, kept(v)], [[v.ids[1]], ['google', 'google']]);
});

test('one take named twice to hear again is refused', async () => {
  const v = halfHeard();
  const { status } = await hearAgain(v, { again: [v.ids[0], v.ids[0]] });
  assert.deepEqual([status, waiting(v, HEAR)], [422, 0]);
});

/* A mark on either clock */

const LATER = 20; // s: how far the second reading of the times is from the first in these samples
/** The second take has a second reading of its times, `LATER` seconds on, and a part of `seconds` marked on that one. */
function markedLater(v, seconds) {
  const { words } = metaOf(v, v.ids[1]).transcript;
  setMeta(v, v.ids[1], '$.transcriptAligned', words.map((w) => ({ s: w.start + LATER, e: w.end + LATER })));
  setMeta(v, v.ids[1], '$.exclude', [{ from: LATER, to: LATER + seconds }]);
  return v;
}

for (const [what, type] of [['the first edit', FIRST_EDIT], ['the spelling', HEAR]]) {
  test(`a part marked "do not use" on the exact times is not in the question about ${what}`, async (t) => {
    const v = markedLater(free(video('google', 'google')), 3.2);
    if (type === FIRST_EDIT) await press(v, type);
    else enqueue(v.db, { type, payload: { contentId: v.contentId, ...boundTo(v) }, idempotencyKey: 'hear', maxAttempts: 1 });
    const { sent } = await queued(t, v, type, null, busy);
    assert.deepEqual(hostsOf(sent), [GOOGLE]);
    for (const { body } of sent) { assert.match(body, /invoice/); assert.doesNotMatch(body, SECRET); }
  });
}

test('a take marked whole on the exact times needs no yes', async (t) => {
  const v = markedLater(free(video('google')), 40);
  const { sent } = await pressed(t, v, FIRST_EDIT, { answer: () => busy() });
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  for (const { body } of sent) assert.doesNotMatch(body, /secret|bhaav|grahak/);
});
