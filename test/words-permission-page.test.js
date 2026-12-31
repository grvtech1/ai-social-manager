// The fourth review of the words permission (Dec 2026), 2: a press is about exactly what its page showed. A "do not use" mark taken away, or a word
// written anew, in another window changes no file and no answer, so the page also says back a mark of the takes. The tests with "2." fail on 74412fda,
// because a job is queued and the new words go out; the last ones say what must keep working. Fake network, made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE, KEYS, WISH, busy, call, edited, freeOnly, hostsOf, kept, newVersion, page, press, queued, video, waiting, withSuggestions } from './words-permission-helpers.js';
import { HERE, addFile, filmed, metaOf } from './heard-here-helpers.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { keepReader } from '../src/content/words-reader.js';
import { offerFor } from '../src/web/api-editor-first.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { parseJson } from '../src/core/util.js';

const [PROPOSE, CHAT, PLAN, FIRST_EDIT, HEAR] = ['content.edit_propose', 'content.edit_chat', 'content.storyboard', 'editor.first-edit', 'takes.transcribe'];
const AI_PRESSES = [PROPOSE, CHAT, PLAN, FIRST_EDIT];
const url = (v, rest) => `/api/content/${v.contentId}/${rest}`;
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
const answers = (v) => v.ids.map((id) => { const { toldReader = null, toldRev = 0 } = parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json); return [toldReader, toldRev]; });
const jobsOf = (v) => v.db.get('SELECT COUNT(*) AS n FROM jobs').n;

/** The app's own button "do not use this part". */
const leaveOut = async (v, id, ranges) => assert.equal((await call(v, 'PUT', `/api/assets/${id}/exclude`, { ranges })).status, 200);
const SECRET_PART = [{ from: 0, to: 3.2 }]; // "mera secret bhaav kisi ko mat batana"

/** A video ready for this press, made by its own first edit where one is needed. */
async function readyFor(t, type) {
  if (type === FIRST_EDIT) return free(video('google', 'google'));
  const v = await edited(t, 'google', 'google');
  return type === PROPOSE ? withSuggestions(v) : free(v);
}

/** What came of a press: its status, whether a job waits, and which of the words its job then sent. */
async function outcome(t, v, type, shown, word) {
  const { status, error } = await press(v, type, { shown });
  const jobs = waiting(v, type);
  const { sent } = jobs ? await queued(t, v, type, null, busy) : { sent: [] };
  return { status, code: error?.code ?? null, jobs, told: sent.some((s) => word.test(s.body)) };
}

for (const [what, before, change, word] of [
  ['a mark was taken away', (v) => leaveOut(v, v.ids[1], SECRET_PART), (v) => leaveOut(v, v.ids[1], []), /secret/],
  ['a word was written anew', () => {}, (v) => v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.transcript.words[1].text', 'gupt') WHERE id = ?", v.ids[1]), /gupt/],
]) {
  for (const type of AI_PRESSES) {
    test(`2. ${what} in another window since the page was opened (${type}): refused, no answer is kept, no job, nothing is sent`, async (t) => {
      const v = await readyFor(t, type);
      await before(v);
      const shown = await page(v, type);
      await change(v);
      const had = answers(v);
      const got = await outcome(t, v, type, shown, word);
      assert.deepEqual({ ...got, code: null }, { status: 409, code: null, jobs: 0, told: false });
      assert.ok(['conflict', 'suggest_files_changed'].includes(got.code), got.code);
      assert.deepEqual(answers(v), had);
      // The page is read again, and he presses once more: now it is about the words there are.
      const fresh = await outcome(t, v, type, null, word);
      assert.deepEqual([fresh.status, fresh.jobs], [202, 1]);
      if (type !== CHAT) assert.ok(fresh.told, 'and those go to the AI he was told about'); // the chat asks for one change a line, by its own words
    });
  }
}

test('2. "Find my words" and "Write the words again" on such a page: refused, no yes is kept, no job', async () => {
  const v = video('none', 'none');
  await leaveOut(v, v.ids[1], SECRET_PART);
  const { asks, toHear } = await page(v, HEAR);
  await leaveOut(v, v.ids[1], []);
  const { status } = await call(v, 'POST', url(v, 'takes/transcribe'), { reader: 'google', takeIds: toHear, again: [v.ids[0]], asks });
  assert.deepEqual([status, waiting(v, HEAR), kept(v)], [409, 0, ['none', 'none']]);
});

test('2. a page that says nothing of the takes it showed asks no AI about his recording', async (t) => {
  for (const [type, rest, body] of [
    [PROPOSE, 'editor/propose', ({ reader, files, draft }) => ({ request: WISH, reader, files, ...draft })],
    [PROPOSE, 'editor/propose', ({ draft }) => ({ request: WISH, ...draft })], // the older screen of before
    [CHAT, 'chat', () => ({ text: WISH })],
    [PLAN, 'storyboard', ({ versionId }) => ({ versionId })],
    [FIRST_EDIT, 'editor/first/make', ({ firstEdit }) => ({ ai: true, reader: 'google', takeIds: firstEdit.takeIds })],
  ]) {
    const v = await readyFor(t, type);
    const { status } = await call(v, 'POST', url(v, rest), body(await page(v, type)));
    assert.deepEqual([status, waiting(v, type)], [409, 0], `${type} ${body}`);
  }
});

test('2. a page that said "on this PC", and Google is set since: refused, also for the older screen, and no yes is kept', async (t) => {
  for (const type of AI_PRESSES) {
    const v = await readyFor(t, type);
    const { settings } = v;
    v.settings = { ...settings, aiEdit: { ...settings.aiEdit, ai: 'local' } };
    const shown = await page(v, type);
    v.settings = settings;
    const had = answers(v);
    const { status, error } = await press(v, type, { shown: type === PROPOSE ? { ...shown, reader: 'here' } : shown });
    assert.deepEqual([status, error?.code, waiting(v, type), answers(v)], [409, 'reader_changed', 0, had], type);
  }
});

test('2. his answer taken back and given again since the page was opened: the first edit, the hearing and the plan of the takes are refused', async () => {
  for (const [type, rest, body] of [
    [FIRST_EDIT, 'editor/first/make', ({ firstEdit, asks }) => ({ ai: true, reader: 'google', takeIds: firstEdit.takeIds, asks })],
    [HEAR, 'takes/transcribe', ({ toHear, asks }) => ({ reader: 'google', takeIds: toHear, again: [], asks })],
  ]) {
    const v = free(video('google', 'google'));
    const shown = await page(v, type);
    keepReader(v.db, v.contentId, 'rules');
    keepReader(v.db, v.contentId, 'google');
    const had = answers(v);
    const { status } = await call(v, 'POST', url(v, rest), body(shown));
    assert.deepEqual([status, waiting(v, type), answers(v)], [409, 0, had], type);
  }
});

test('2. the plan of the takes, where an AI may compare them: only on the page as it is now', async (t) => {
  const v = free(await edited(t, 'google', 'google'));
  const plan = (asks) => call(v, 'POST', url(v, 'takes/plan'), asks ? { asks } : {});
  const old = (await page(v, HEAR)).asks;
  await leaveOut(v, v.ids[1], SECRET_PART);
  for (const asks of [old, null]) assert.deepEqual([(await plan(asks)).status, waiting(v, 'takes.plan')], [409, 0]);
  assert.deepEqual([(await plan((await page(v, HEAR)).asks)).status, waiting(v, 'takes.plan')], [202, 1]);
});

test('2. a press on an old page while a job of the same kind waits is refused too; the same page again gets that job', async (t) => {
  for (const type of [PROPOSE, FIRST_EDIT]) {
    const v = await readyFor(t, type);
    const shown = await page(v, type);
    const first = await press(v, type, { shown });
    const second = await press(v, type, { shown });
    assert.deepEqual([first.status, second.status, waiting(v, type)], [202, 202, 1], type);
    const idOf = ({ data }) => data.jobId ?? data.job.id;
    assert.equal(idOf(second), idOf(first), type);
    await leaveOut(v, v.ids[1], SECRET_PART);
    assert.equal((await press(v, type, { shown })).status, 409, type);
    assert.equal(waiting(v, type), 1, type);
  }
});

/* The fifth review, 1: his answer about a take that is not heard yet is part of what the page showed */

const told = (v, id) => { const { toldReader = null, toldRev = 0 } = metaOf(v, id); return [toldReader, toldRev]; };
const small = { source: 'this PC (Whisper)', method: 'asr', provenance: { source: 'this PC (Whisper)' }, words: [{ text: 'kuch', start: 0.4, end: 0.7 }] };
for (const [what, meta] of [['without words', {}], ['with only the small model\'s words', { transcript: small }]]) {
  test(`fifth 1. "simple rules" in another window about a take ${what}: the old page of "Find my words" cannot turn it into a yes`, async () => {
    const v = free(video('rules', 'rules'));
    const c = addFile(v, 'c.mp4', { toldReader: 'google', ...meta });
    const { toHear, asks } = await page(v, HEAR);
    assert.deepEqual(toHear, [c]);
    assert.equal((await call(v, 'POST', url(v, 'editor/first/make'), { ai: false, reader: 'google' })).status, 202);
    assert.deepEqual(told(v, c), ['rules', 1]);
    const find = (seen) => call(v, 'POST', url(v, 'takes/transcribe'), { reader: 'google', takeIds: toHear, asks: seen });
    const { status, error } = await find(asks);
    assert.deepEqual([status, error?.code, told(v, c), waiting(v, HEAR)], [409, 'conflict', ['rules', 1], 0]);
    assert.deepEqual([(await find((await page(v, HEAR)).asks)).status, told(v, c), waiting(v, HEAR)], [202, ['google', 2], 1], 'the page as it is now still works');
  });
}

test('fifth 1. a take that is not heard needs no yes for the first edit, and the page does not name it as one that is sent', async () => {
  const v = free(video('google', 'google'));
  const c = addFile(v, 'c.mp4', { toldReader: 'rules' });
  const { asks, firstEdit } = await page(v, FIRST_EDIT);
  assert.deepEqual([asks.files.map((f) => f.id).sort(), firstEdit.takeIds.includes(c)], [[...v.ids].sort(), false]);
  assert.equal((await press(v, FIRST_EDIT)).status, 202);
  assert.deepEqual(told(v, c), ['rules', 0]);
});

/* The fifth review, 2: a yes is only what the page said, and what is so now */

const LOCAL = (v) => ({ ...v.settings, aiEdit: { ...v.settings.aiEdit, ai: 'local' } });
const PAID = (v) => ({ ...v.settings, ai: { ...v.settings.ai, gemini: { ...v.settings.ai.gemini, freeTier: false } } });
/** Keys that change the settings at the moment they are looked at: another window, while this answer is made. */
const changing = (v, next) => ({ has: (n) => { v.settings = next; return KEYS.has(n); }, get: async (n) => { v.settings = next; return KEYS.get(n); } });
for (const [type, rest, body] of [
  [FIRST_EDIT, 'editor/first/make', ({ firstEdit, asks }, reader) => ({ ai: true, reader, takeIds: firstEdit.takeIds, asks })],
  [HEAR, 'takes/transcribe', ({ toHear, asks }, reader, again) => ({ reader, takeIds: toHear, again, asks })],
]) {
  const send = (v, shown, reader) => call(v, 'POST', url(v, rest), body(shown, reader, [v.ids[0]]));
  test(`fifth 2. the page said "on this PC" and the press says Google (${type}): refused, no yes is kept, no job`, async () => {
    const v = free(video('rules', 'rules'));
    v.settings = LOCAL(v);
    const shown = await page(v, type);
    assert.equal(shown.asks.reader, 'here');
    const { status, error } = await send(v, shown, 'google');
    assert.deepEqual([status, error?.code, answers(v), waiting(v, type)], [409, 'reader_changed', [['rules', 0], ['rules', 0]], 0]);
  });

  for (const [what, change] of [['the free tier was switched off', PAID], ['this PC was chosen', LOCAL]]) {
    for (const during of [false, true]) {
      test(`fifth 2. ${what} ${during ? 'while the press is read' : 'since the page was opened'} (${type}): no yes is kept, no job`, async () => {
        const v = free(video('rules', 'rules'));
        const shown = await page(v, type);
        if (during) v.secrets = changing(v, change(v)); else v.settings = change(v);
        const { status, error } = await send(v, shown, 'google');
        assert.deepEqual([status, error?.code, answers(v), waiting(v, type)], [409, 'reader_changed', [['rules', 0], ['rules', 0]], 0]);
      });
    }
  }

  test(`fifth 2. what is right goes on (${type}): Google where the page says so, this PC, and no AI at all`, async () => {
    for (const [settings, reader] of [[(v) => v.settings, 'google'], [LOCAL, 'here'], [(v) => ({ ...v.settings, aiEdit: { ...v.settings.aiEdit, ai: 'main' } }), 'none']]) {
      const v = free(video('rules', 'rules'));
      v.settings = settings(v);
      const shown = await page(v, type);
      assert.equal(shown.reader, reader);
      assert.equal((await send(v, shown, reader)).status, 202, reader);
      assert.equal(told(v, v.ids[0])[0], reader);
    }
  });
}

test('fifth 2. such a press leaves nothing behind: with Google set again later, the chat is still refused and sends nothing', async (t) => {
  for (const contradicts of [false, true]) {
    const v = free(await edited(t, 'rules', 'rules'));
    const { settings } = v;
    v.settings = LOCAL(v);
    if (contradicts) {
      const { asks, toHear } = await page(v, HEAR);
      await call(v, 'POST', url(v, 'takes/transcribe'), { reader: 'google', takeIds: toHear, again: v.ids, asks });
    }
    v.settings = settings;
    v.db.run("UPDATE jobs SET status = 'cancelled' WHERE type = ?", HEAR);
    assert.equal((await press(v, CHAT)).status, 202);
    const { sent, error } = await queued(t, v, CHAT, null, busy);
    assert.deepEqual([sent, error?.code], [[], 'words_not_told'], `contradicts: ${contradicts}`);
  }
});

test('fifth 2. the offer of a first edit is of one moment, also when the settings change while it is made', async () => {
  const v = free(video('rules', 'rules'));
  const { firstEdit } = await offerFor({ db: v.db, secrets: changing(v, LOCAL(v)), getSettings: () => v.settings }, v.contentId);
  assert.equal(firstEdit.ai, firstEdit.asks.reader);
});

test('fifth 2. a press that does not say who reads the words ends the yes about the take it hears again', async () => {
  const v = free(video('google', 'google'));
  const { asks } = await page(v, HEAR);
  assert.equal((await call(v, 'POST', url(v, 'takes/transcribe'), { again: [v.ids[0]], asks })).status, 202);
  assert.deepEqual(answers(v), [[null, 1], ['google', 0]]);
});

/* What must keep working */

test('a page as it is now: the job is queued, and the words go to Google alone', async (t) => {
  for (const type of AI_PRESSES) {
    const v = await readyFor(t, type);
    assert.equal((await press(v, type)).status, 202, type);
    const { sent } = await queued(t, v, type, null, busy);
    assert.ok(sent.length > 0, type);
    assert.deepEqual(hostsOf(sent), [GOOGLE], type);
    assert.ok(sent.some((s) => /invoice/.test(s.body)), type);
  }
});

test('the picture plan is made of the saved version: another draft since does not refuse it', async (t) => {
  const v = free(await edited(t, 'google', 'google'));
  const shown = await page(v, PLAN);
  commandEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev, { type: 'pace.set', speed: 1.05 });
  assert.equal((await press(v, PLAN, { shown })).status, 202);
});

test('"simple rules" on an old page is still a no, and it makes the edit by rules', async (t) => {
  const v = free(video('google', 'google'));
  const shown = await page(v, FIRST_EDIT);
  await leaveOut(v, v.ids[1], SECRET_PART);
  const { status } = await call(v, 'POST', url(v, 'editor/first/make'), { ai: false, reader: 'google', asks: shown.asks });
  assert.deepEqual([status, kept(v)], [202, ['rules', 'rules']]);
  const before = currentVersion(v.db, v.contentId).id;
  const { sent, error } = await queued(t, v, FIRST_EDIT);
  assert.deepEqual([sent, error], [[], null]);
  assert.notEqual(currentVersion(v.db, v.contentId).id, before);
});

test('asking once keeps no answer for later: the page of "Ask for changes" is a yes for that press alone', async (t) => {
  const v = withSuggestions(await edited(t, 'none', 'none'));
  assert.equal((await press(v, PROPOSE)).status, 202);
  const { sent } = await queued(t, v, PROPOSE, null, busy);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  assert.deepEqual(kept(v), ['none', 'none']);
});

test('a video from a script alone needs none of it: a page that says nothing gets its suggestion, its chat and its plan', async (t) => {
  for (const [type, rest, body] of [[PROPOSE, 'editor/propose', { request: WISH }], [CHAT, 'chat', { text: WISH }], [PLAN, 'storyboard', {}]]) {
    const v = filmed(HERE);
    v.contentId = createContentItem(v.db, { title: 'From a script', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' }).id;
    addVersion(v.db, v.contentId, packageFromIdea(getIdea('token-basics'), v.settings), { createdBy: 'owner' });
    if (type === PROPOSE) withSuggestions(v); else free(v);
    const had = jobsOf(v);
    assert.equal((await call(v, 'POST', url(v, rest), body)).status, 202, type);
    assert.equal(jobsOf(v), had + 1, type);
    assert.ok((await queued(t, v, type, null, busy)).sent.length > 0, type);
  }
});

test('no page hands out his words for this: the mark of the takes is a mark', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  const { takes } = await page(v, PROPOSE);
  assert.match(takes, /^[0-9a-f]{64}$/);
  assert.equal((await page(v, PLAN)).asks.takes, takes);
  assert.equal((await page(v, HEAR)).asks.takes, takes);
  newVersion(v, (pkg) => ({ ...pkg, cover: { text: 'Another cover' } }));
  assert.equal((await page(v, PROPOSE)).takes, takes, 'it is about the takes, not the edit');
});
