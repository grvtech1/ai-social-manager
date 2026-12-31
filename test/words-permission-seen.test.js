// The third review of the words permission (Dec 2026), first half: a press is about what its page showed, and its job about what it was at the press,
// up to the last request. Every test fails on 186c3680, because a job is queued or a request leaves that may not. Fake network, made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { GOOGLE, KEYS, WISH, busy, call, edited, freeOnly, kept, newVersion, page, press, queued, refused, sentBy, video, waiting, withSuggestions, words } from './words-permission-helpers.js';
import { addFile } from './heard-here-helpers.js';
import { structuredCall } from '../src/ai/llm.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { keepReader } from '../src/content/words-reader.js';
import { currentVersion } from '../src/content/store.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { parseJson } from '../src/core/util.js';

const [PROPOSE, CHAT, PLAN, FIRST_EDIT, HEAR] = ['content.edit_propose', 'content.edit_chat', 'content.storyboard', 'editor.first-edit', 'takes.transcribe'];
const url = (v, rest) => `/api/content/${v.contentId}/${rest}`;
const setMeta = (v, id, path, value) => v.db.run('UPDATE assets SET meta_json = json_set(meta_json, ?, json(?)) WHERE id = ?', path, JSON.stringify(value), id);
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
const payloadOf = (v, type) => parseJson(v.db.get("SELECT payload_json FROM jobs WHERE type = ? AND status = 'queued'", type).payload_json);

/** What may change in a video between two moments. */
const CHANGES = {
  'the draft': (v) => commandEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev, { type: 'pace.set', speed: 1.05 }),
  'the version': (v) => newVersion(v, (pkg) => ({ ...pkg, cover: { text: 'Another cover' } })),
  'his answer, taken back and given again': (v) => { keepReader(v.db, v.contentId, 'rules'); keepReader(v.db, v.contentId, 'google'); },
  'the heard words': (v) => setMeta(v, v.ids[1], '$.transcript.words[1].text', 'gupt'),
  'a part he marked "do not use"': (v) => setMeta(v, v.ids[1], '$.exclude', [{ from: 0, to: 0.8 }]),
};

/* 1. The press is about the edit its page showed */

test('1. "Ask for changes" on a page that shows another draft, version or answer than there is now: refused, and nothing is queued', async () => {
  for (const [what, code] of [['the draft', 'suggest_stale'], ['the version', 'suggest_stale'], ['his answer, taken back and given again', 'suggest_files_changed']]) {
    const v = withSuggestions(await editedNow());
    const shown = await page(v, PROPOSE);
    CHANGES[what](v);
    const { status, error } = await press(v, PROPOSE, { shown });
    assert.deepEqual([status, error?.code, waiting(v, PROPOSE)], [409, code, 0], what);
  }
});

test('1. a page that does not say which draft it shows gets no suggestion for his recording', async () => {
  const v = withSuggestions(await editedNow());
  const { reader, files } = await page(v, PROPOSE);
  const { status, error } = await call(v, 'POST', url(v, 'editor/propose'), { request: WISH, reader, files });
  assert.deepEqual([status, error?.code, waiting(v, PROPOSE)], [409, 'suggest_stale', 0]);
});

test('1. an order to the chat on a page that shows another draft, version or answer: refused, and nothing is queued', async () => {
  for (const what of ['the draft', 'the version', 'his answer, taken back and given again']) {
    const v = withSuggestions(await editedNow());
    const shown = await page(v, CHAT);
    CHANGES[what](v);
    const { status, error } = await press(v, CHAT, { shown });
    assert.deepEqual([status, error?.code, waiting(v, CHAT)], [409, 'conflict', 0], what);
    assert.match(error.message, /changed since the page was opened/, what);
  }
});

test('1. an order that waited while the draft, his answer, the words or a mark changed is not handed to the suggestions', async (t) => {
  for (const [what, code] of [['the draft', 'conflict'], ['his answer, taken back and given again', 'suggest_files_changed'], ['the heard words', 'suggest_files_changed'], ['a part he marked "do not use"', 'suggest_files_changed']]) {
    const v = withSuggestions(await editedNow());
    assert.equal((await press(v, CHAT)).status, 202);
    CHANGES[what](v);
    refused(await queued(t, v, CHAT), code);
    assert.equal(waiting(v, PROPOSE), 0, what);
  }
});

test('1. the press keeps exactly what the page showed, and the chat hands the same on', async (t) => {
  const v = withSuggestions(await editedNow());
  CHANGES['the draft'](v);
  const versionId = currentVersion(v.db, v.contentId).id;
  const files = [...v.ids].sort().map((id) => ({ id, rev: 3 }));
  v.ids.forEach((id) => setMeta(v, id, '$.toldRev', 3));
  assert.equal((await press(v, PROPOSE)).status, 202);
  const { about: { takes, ...about }, ...rest } = payloadOf(v, PROPOSE);
  assert.deepEqual(rest, { contentId: v.contentId, request: WISH, attempt: 1 });
  assert.deepEqual(about, { baseVersionId: versionId, draftRev: 1, reader: 'google', files, told: true });
  assert.match(takes, /^[0-9a-f]{64}$/);
  v.db.run("UPDATE jobs SET status = 'succeeded'");
  assert.equal((await press(v, CHAT)).status, 202);
  assert.deepEqual(payloadOf(v, CHAT), { contentId: v.contentId, asked: { versionId, reader: 'google', files, takes, draftRev: 1 }, text: WISH });
  const chat = await queued(t, v, CHAT);
  assert.deepEqual([chat.sent, chat.error], [[], null]);
  assert.deepEqual(payloadOf(v, PROPOSE).about, { baseVersionId: versionId, draftRev: 1, reader: 'google', files, takes, told: false });
});

/* 2. What it was at the press, up to the last request */

const editedNow = async () => edited(T, 'google', 'google');
let T = null; // the running test, for the fake network of its first edit
test.beforeEach((t) => { T = t; });

/** A video ready for this press, with the free AI alone. */
const readyFor = async (type) => (type === FIRST_EDIT ? free(video('google', 'google')) : type === PROPOSE ? withSuggestions(await editedNow()) : free(await editedNow()));
const REASON = {
  [PROPOSE]: { code: 'suggest_files_changed' },
  [CHAT]: { code: 'conflict' },
  [PLAN]: { code: 'conflict' },
  [FIRST_EDIT]: { code: 'conflict' },
};

for (const what of ['his answer, taken back and given again', 'the heard words', 'a part he marked "do not use"']) {
  test(`2. changed while the job waited: ${what}. Nothing is sent, also when the job is run again`, async (t) => {
    for (const type of [PROPOSE, CHAT, PLAN, FIRST_EDIT]) {
      const v = await readyFor(type);
      assert.equal((await press(v, type)).status, 202);
      CHANGES[what](v);
      for (const again of [false, true]) {
        const before = currentVersion(v.db, v.contentId).id;
        refused(await queued(t, v, type, null, undefined, { again }), REASON[type].code);
        assert.equal(currentVersion(v.db, v.contentId).id, before, `${type}: no edit by the simple rules in its place`);
      }
    }
  });

  test(`2. changed while the first model was busy: ${what}. No second request`, async (t) => {
    for (const type of [PROPOSE, CHAT, PLAN, FIRST_EDIT]) {
      const v = await readyFor(type);
      assert.equal((await press(v, type)).status, 202);
      const before = currentVersion(v.db, v.contentId).id;
      const { sent, error } = await queued(t, v, type, null, (n) => { if (n === 1) CHANGES[what](v); return busy(); });
      assert.deepEqual(sent.map((s) => s.host), [GOOGLE], type);
      if (type === FIRST_EDIT) assert.deepEqual([error?.code, currentVersion(v.db, v.contentId).id], ['conflict', before]);
    }
  });
}

test('2. a job that failed and is run again asks the same once more when nothing changed', async (t) => {
  for (const type of [PROPOSE, CHAT]) { // the other two make their plan by the rules then, and do not fail
    const v = await readyFor(type);
    assert.equal((await press(v, type)).status, 202);
    const first = await queued(t, v, type);
    const second = await queued(t, v, type, null, undefined, { again: true });
    assert.ok(first.error && first.sent.length > 0, type);
    assert.deepEqual(second.sent, first.sent, type);
  }
});

test('2. a job that waited since an older app does not say what it was about: nothing is sent', async (t) => {
  const v = free(video('google', 'google'));
  await press(v, FIRST_EDIT);
  v.db.run("UPDATE jobs SET payload_json = json_remove(payload_json, '$.asked') WHERE type = ?", FIRST_EDIT);
  const ran = await queued(t, v, FIRST_EDIT);
  refused(ran, 'conflict', /The app does not know what this was about\. Ask again/);
});

/* 4. The picture plan keeps who reads his words */

test('4. the picture plan asked with the AI on this PC does not go to Google when that setting changed', async (t) => {
  const v = free(await editedNow());
  v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, ai: 'local' } };
  assert.equal((await press(v, PLAN)).status, 202);
  assert.equal(payloadOf(v, PLAN).asked?.reader ?? 'not kept', 'here');
  v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, ai: 'free' } };
  refused(await queued(t, v, PLAN), 'reader_changed');
});

/* 5. The settings are read again before every request */

test('5. "stay on this PC", or no free Google key any more, set while the first model is busy: no second request', async (t) => {
  for (const [what, change] of [
    ['the AI on this PC', (s) => ({ ...s, aiEdit: { ...s.aiEdit, ai: 'local' } })],
    ['not the free tier', (s) => ({ ...s, ai: { ...s.ai, gemini: { ...s.ai.gemini, freeTier: false } } })],
  ]) {
    for (const type of [PROPOSE, CHAT, PLAN, FIRST_EDIT]) {
      const v = await readyFor(type);
      assert.equal((await press(v, type)).status, 202);
      const { sent } = await queued(t, v, type, null, (n) => { if (n === 1) v.settings = change(v.settings); return busy(); });
      assert.deepEqual(sent.map((s) => s.host), [GOOGLE], `${what}: ${type}`);
    }
  }
});

test('5. the door itself reads the saved settings again before a backup model is asked', async (t) => {
  for (const change of [{ aiEdit: { ai: 'local' } }, { ai: { gemini: { freeTier: false } } }]) {
    const v = await editedNow();
    const ask = { db: v.db, secrets: KEYS, settings: freeOnly(v.settings), task: 'storyboard', system: 's', user: 'dukaan', schema: z.object({}), schemaName: 'made-up', contentId: v.contentId };
    const { sent, error } = await sentBy(t, () => structuredCall(ask), (n) => {
      if (n === 1) { const now = getSettings(v.db); updateSettings(v.db, Object.fromEntries(Object.entries(change).map(([k, x]) => [k, { ...now[k], ...x, ...(x.gemini ? { gemini: { ...now[k].gemini, ...x.gemini } } : {}) }]))); }
      return busy();
    });
    assert.deepEqual([sent.map((s) => s.host), error?.code], [[GOOGLE], 'reader_changed'], JSON.stringify(change));
  }
});

/* 6. Each file once, and exactly those */

test('6. a press that names one take twice, one too few, one too many or another one: refused, no yes is kept, nothing is queued', async () => {
  const v = video('none', 'none');
  const [a, b] = v.ids;
  for (const takeIds of [[a, a], [a, b, b], [a], [a, b, 'ast_other'], [a, 'ast_other'], []]) {
    const { status } = await call(v, 'POST', url(v, 'editor/first/make'), { ai: true, reader: 'google', takeIds });
    assert.ok([409, 422].includes(status), `${takeIds}: ${status}`);
    assert.deepEqual([kept(v), waiting(v, FIRST_EDIT)], [['none', 'none'], 0], String(takeIds));
  }
});

test('6. a suggestion that names one file twice, one too few or one too many: refused, nothing is queued', async () => {
  const v = withSuggestions(await editedNow());
  const shown = await page(v, PROPOSE);
  const [a, b] = shown.files;
  for (const files of [[a, a], [a, b, b], [a], [a, b, typeof a === 'string' ? 'ast_other' : { id: 'ast_other', rev: 0 }], []]) {
    const { status } = await press(v, PROPOSE, { shown: { ...shown, files } });
    assert.ok([409, 422].includes(status), `${JSON.stringify(files)}: ${status}`);
    assert.equal(waiting(v, PROPOSE), 0, JSON.stringify(files));
  }
});

/* 9. "Find my words" speaks of the takes it showed */

/** A video with two takes nobody has listened to. */
function unheard() {
  const v = video();
  v.ids.forEach((id) => v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript') WHERE id = ?", id));
  return v;
}

test('9. a take added after the page was opened: "Find my words" is refused, no yes is kept, nothing is queued', async () => {
  const v = unheard();
  const shown = await page(v, HEAR);
  v.ids.push(addFile(v, 'new.mp4', {}));
  const { status, error } = await press(v, HEAR, { shown });
  assert.deepEqual([status, waiting(v, HEAR), kept(v)], [409, 0, [undefined, undefined, undefined]]);
  assert.match(error.message, /takes changed since this page was opened/);
});

test('9. the press gives a yes for the takes it showed, and its job listens to those alone', async () => {
  const v = unheard();
  assert.equal((await press(v, HEAR)).status, 202);
  assert.deepEqual(kept(v), ['google', 'google']);
  const { only, press: pressedFor, bound, ...rest } = payloadOf(v, HEAR);
  assert.deepEqual([rest, [...only ?? []].sort()], [{ contentId: v.contentId }, [...v.ids].sort()]);
  assert.ok(pressedFor && bound, 'and it keeps what the press was about');
});

test('9. a page that does not name the takes gives no yes for any', async () => {
  const v = unheard();
  await call(v, 'POST', url(v, 'takes/transcribe'), { reader: 'google' });
  assert.deepEqual(kept(v), [undefined, undefined]);
});

test('9. a take that got words from somewhere else since the page was opened is another question', async () => {
  const v = unheard();
  const shown = await page(v, HEAR);
  setMeta(v, v.ids[0], '$.transcript', words('mera secret bhaav'));
  const { status } = await press(v, HEAR, { shown });
  assert.deepEqual([status, waiting(v, HEAR), kept(v)], [409, 0, [undefined, undefined]]);
});
