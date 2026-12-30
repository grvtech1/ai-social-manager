// The third review of the words permission (Dec 2026), second half: which takes a yes is about, which captions are told, where the stock search goes,
// and that nothing outside is asked when Settings says so. The tests with a number fail on 186c3680; the last ones say what must keep working,
// with the whole request written out here. Fake network, made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { CTX, GOOGLE, KEYS, SECOND, busy, call, edited, freeOnly, handlersOf, hostsOf, kept, newVersion, page, press, pressed, queued, refused, reply, sentBy, stockJob, stockRoute, video, waiting, withSuggestions, words } from './words-permission-helpers.js';
import { HERE, addFile, filmed } from './heard-here-helpers.js';
import { fakeSecrets, jobFixture } from './edit-propose-job-helpers.js';
import { settingsFor } from './helpers.js';
import { askOneLeg } from '../src/ai/llm.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { aboutNow } from '../src/content/edit-propose/job.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter } from '../src/web/http.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const [PROPOSE, CHAT, PLAN, FIRST_EDIT] = ['content.edit_propose', 'content.edit_chat', 'content.storyboard', 'editor.first-edit'];
const LEFT_OUT = [{ from: 0, to: 86_400 }];
const setMeta = (v, id, path, value) => v.db.run('UPDATE assets SET meta_json = json_set(meta_json, ?, json(?)) WHERE id = ?', path, JSON.stringify(value), id);
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
const ask = (v, more = {}) => ({ db: v.db, secrets: KEYS, settings: freeOnly(v.settings), task: 'scene', system: 's', user: 'dukaan', schema: z.object({}), schemaName: 'made-up', contentId: v.contentId, privacyClass: 'private', ...more });
const metaOf = (v, id) => parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json);

/** A video from a script alone. */
function scripted() {
  const v = filmed(HERE);
  v.contentId = createContentItem(v.db, { title: 'From a script', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' }).id;
  v.version = addVersion(v.db, v.contentId, packageFromIdea(getIdea('token-basics'), v.settings), { createdBy: 'owner' });
  return free(v);
}

/* 3. A take he left out whole gets no yes, and the first edit is made of the takes the press named */

test('3. the offer does not name a take he left out, and the press gives no yes for it', async () => {
  const v = free(video('none', 'none'));
  setMeta(v, v.ids[1], '$.exclude', LEFT_OUT);
  const { firstEdit } = await page(v, FIRST_EDIT);
  assert.deepEqual(firstEdit.takeIds, [v.ids[0]]);
  assert.equal((await press(v, FIRST_EDIT)).status, 202);
  assert.deepEqual(kept(v), ['google', 'none']);
});

test('3. a page that names a take he left out since is refused, and gives no yes', async () => {
  const v = free(video('none', 'none'));
  const shown = await page(v, FIRST_EDIT);
  setMeta(v, v.ids[1], '$.exclude', LEFT_OUT);
  const { status } = await press(v, FIRST_EDIT, { shown });
  assert.deepEqual([status, waiting(v, FIRST_EDIT), kept(v)], [409, 0, ['none', 'none']]);
});

test('3. a take that came, or was taken back in, while the first edit waited: the AI is not asked about another batch', async (t) => {
  for (const change of [
    (v) => addFile(v, 'new.mp4', { toldReader: 'google', transcript: words('nayi baat jo us waqt nahi thi') }),
    (v) => setMeta(v, v.ids[1], '$.exclude', []),
  ]) {
    const v = free(video('google', 'google'));
    setMeta(v, v.ids[1], '$.exclude', LEFT_OUT);
    assert.equal((await press(v, FIRST_EDIT)).status, 202);
    change(v);
    const before = currentVersion(v.db, v.contentId).id;
    refused(await queued(t, v, FIRST_EDIT), 'conflict', /Your files, .*changed while this waited\. Ask again/);
    assert.equal(currentVersion(v.db, v.contentId).id, before);
  }
});

/* 7. A caption of before does not carry words that were written anew since */

const captions = (captions) => (pkg) => ({ ...pkg, editSettings: { ...pkg.editSettings, captions } });
const lineOf = (v, word) => currentVersion(v.db, v.contentId).package.takePlan.lines.find((l) => word.test(l.text));

test('7. captions that still show the words of before are in no suggestion; the ones that say what the video says are', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  newVersion(v, captions({ cues: [{ id: 'c1', start: 0, end: 1, text: 'gupt daam pachaas' }, { id: 'c2', start: 2, end: 3, text: 'dukaan ka invoice' }] }));
  const { sent } = await pressed(t, v, PROPOSE);
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  for (const { body } of sent) {
    assert.doesNotMatch(body, /gupt|pachaas/);
    assert.match(body, /dukaan ka invoice/);
  }
});

test('7. a caption he typed for a sentence is told while his take says that sentence, and no more once the words were written anew', async (t) => {
  for (const [again, told] of [[false, true], [true, false]]) {
    const v = withSuggestions(await edited(t, 'google', 'google'));
    const line = lineOf(v, /secret/);
    newVersion(v, captions({ lines: [{ lineId: line.id, was: line.text, from: line.text, text: 'Mera raaz wala daam' }] }));
    if (again) setMeta(v, v.ids[1], '$.transcript.words[1].text', 'gupt');
    const { sent } = await pressed(t, v, PROPOSE);
    assert.ok(sent.length > 0);
    assert.deepEqual(sent.map((s) => /raaz wala/.test(s.body)), sent.map(() => told));
    if (again) for (const { body } of sent) assert.doesNotMatch(body, /secret/, 'nor the word that was there before');
  }
});

test('7. a video from a script with a voice file of his: a caption of another recording is not told', async (t) => {
  const v = withSuggestions(scripted());
  v.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, meta_json, content_id, created_at) VALUES (?, 'audio_narration', 'x.wav', 'x.wav', 'h', 'upload', 'owned', '[]', '{}', ?, ?)", newId('ast'), v.contentId, nowIso());
  const script = currentVersion(v.db, v.contentId).package.scenes[0].narration.split(' ').slice(0, 3).join(' ');
  newVersion(v, captions({ cues: [{ id: 'c1', start: 0, end: 1, text: 'gupt daam pachaas' }, { id: 'c2', start: 1, end: 2, text: script }] }));
  const { sent } = await pressed(t, v, PROPOSE);
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  for (const { body } of sent) {
    assert.doesNotMatch(body, /gupt|pachaas/);
    assert.ok(body.includes(script));
  }
});

/* 8. The stock search, by itself and by hand */

const PEXELS = { has: () => true, get: async () => 'made-up' };
/** What he types in the search box, sent by the app's own route. */
function search(t, v, q) {
  const router = createRouter();
  registerPresenter(router, { db: v.db, secrets: PEXELS, getSettings: () => v.settings });
  const url = new URL(`http://127.0.0.1/api/stock/search?q=${encodeURIComponent(q)}`);
  const { handler, params } = router.match('GET', '/api/stock/search');
  return sentBy(t, () => handler(Readable.from([]), { writeHead: () => {}, end: () => {} }, params, url), () => new Response('{"videos":[]}', { status: 200, headers: { 'content-type': 'application/json' } }));
}

test('8. a video from a script with a filmed take: no box opens with a sentence he left out, and the job looks for none', async (t) => {
  const f = jobFixture();
  const v = { ...f, settings: freeOnly(settingsFor(f.db)) };
  const { package: pkg } = currentVersion(f.db, f.contentId);
  const line = pkg.takePlan.lines.find((l) => l.status === 'kept');
  const at = pkg.scenes.findIndex((s) => s.id === line.sceneId);
  const secret = 'gupt daam pachaas';
  addVersion(f.db, f.contentId, { ...pkg,
    scenes: pkg.scenes.map((s, i) => (i === at ? { ...s, narration: secret, visual: { ...s.visual, ...(s.visual.headline ? { headline: 'ok' } : {}), ...(s.visual.heading ? { heading: 'ok' } : {}) } } : s)),
    takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.filter((l) => l.sceneId !== line.sceneId).concat({ ...line, text: secret, status: 'dropped' }) } }, { createdBy: 'owner', actor: 'owner', note: 'left out' });
  const { scenes } = (await stockRoute(v, 'GET', 'presenter')).data;
  assert.equal(scenes.length, pkg.scenes.length);
  assert.doesNotMatch(scenes.map((s) => s.suggestedQuery).join(' '), /gupt|daam|pachaas/);
  const { sent } = await stockJob(t, v);
  assert.doesNotMatch(sent.map((s) => s.query).join(' '), /gupt|daam|pachaas/);
});

test('by hand: only the words he typed go to Pexels, in one request, and opening the page sends none', async (t) => {
  const v = await edited(t, 'google', 'google');
  const opened = await sentBy(t, () => stockRoute(v, 'GET', 'presenter'));
  assert.deepEqual([opened.sent, opened.error], [[], null]);
  assert.deepEqual(new Set(opened.result.data.scenes.map((s) => s.suggestedQuery)), new Set(['']));
  const { sent, error } = await search(t, v, 'busy market');
  assert.equal(error, null);
  assert.deepEqual(sent, [{ host: 'api.pexels.com', query: 'busy market', body: '' }]);
  const none = await search(t, v, '');
  assert.deepEqual(none.sent, []);
});

/* 10. "The AI on this PC does all the work" */

test('10. with the AI on this PC set for everything, no other AI is asked by name', async (t) => {
  const v = scripted();
  const settings = { ...v.settings, ai: { ...v.settings.ai, provider: 'local' } };
  for (const leg of ['gemini', 'openrouter', 'groq']) {
    const { sent, error } = await sentBy(t, () => askOneLeg(leg, ask(v, { settings })));
    assert.deepEqual([sent, error?.code], [[], 'ai_leg_unavailable'], leg);
  }
});

test('10. his words stay here when Settings says so, also from an AI asked by name', async (t) => {
  const v = await edited(t, 'google', 'google');
  const settings = { ...freeOnly(v.settings), aiEdit: { ...v.settings.aiEdit, ai: 'local' } };
  const { sent, error } = await sentBy(t, () => askOneLeg('gemini', ask(v, { settings })));
  assert.deepEqual([sent, error?.code], [[], 'words_stay_here']);
});

/* 11. A take he left out holds nothing back */

test('11. one take left out and never answered about: the other one, with his yes, is still asked about, everywhere', async (t) => {
  for (const type of [FIRST_EDIT, PROPOSE, PLAN, CHAT]) {
    const v = type === FIRST_EDIT ? free(video('google')) : await edited(t, 'google', 'google');
    setMeta(v, v.ids[1], '$.exclude', LEFT_OUT);
    if (type !== FIRST_EDIT) {
      v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.toldReader') WHERE id = ?", v.ids[1]);
      free(v);
      if (type === PROPOSE) withSuggestions(v);
    }
    const { sent } = await pressed(t, v, type);
    assert.ok(sent.length > 0, type);
    assert.deepEqual(hostsOf(sent), [GOOGLE], type);
    for (const { body } of sent) {
      assert.match(body, /invoice/, type);
      assert.doesNotMatch(body, /secret|bhaav|batana|grahak/, type);
    }
  }
});

test('11. with a take left out, "Find my words" still gets the spelling of the other one read', async (t) => {
  const v = free(video('google'));
  setMeta(v, v.ids[1], '$.exclude', LEFT_OUT);
  const { sent } = await sentBy(t, () => handlersOf(v)['takes.transcribe']({ contentId: v.contentId }, CTX), busy);
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  for (const { body } of sent) assert.doesNotMatch(body, /secret|bhaav|grahak/);
});

/* What must keep working, with the request written out */

test('a spelling put right: one question with exactly his sentences, and the answer is in his words', async (t) => {
  const v = free(filmed(HERE));
  v.ids = [addFile(v, 'one.mp4', { toldReader: 'google', transcript: words('dukaan ka invoise printer se nikalta hai', 'grahak ko paisa wapas milta hai') })];
  const { sent, error } = await sentBy(t, () => handlersOf(v)['takes.transcribe']({ contentId: v.contentId }, CTX), (n) => (n === 1 ? reply({ fixes: [{ sentence: 's1', heard: 'invoise', right: 'invoice' }] }) : null));
  assert.equal(error, null);
  assert.equal(sent[0].host, GOOGLE);
  const { messages } = JSON.parse(sent[0].body);
  assert.equal(messages.length, 2);
  const told = [...messages[1].content.matchAll(/^\{"id":.*\}$/gm)].map(([row]) => JSON.parse(row));
  assert.deepEqual(told, [{ id: 's1', text: 'dukaan ka invoise printer se nikalta hai.' }, { id: 's2', text: 'grahak ko paisa wapas milta hai.' }]);
  const { transcript, toldReader } = metaOf(v, v.ids[0]);
  assert.deepEqual(transcript.words.slice(0, 7).map((w) => w.text), ['dukaan', 'ka', 'invoice', 'printer', 'se', 'nikalta', 'hai.']);
  assert.equal(transcript.words[2].was, 'invoise');
  assert.equal(toldReader, 'google', 'a spelling put right keeps his answer');
  assert.ok(sent.length > 1 && sent.slice(1).every((s) => s.host === GOOGLE && !/invoise/.test(s.body)), 'what follows is asked about the words put right');
});

test('a video from a script with a kept take: the script, its words and its captions are all told', async (t) => {
  const f = jobFixture();
  const settings = freeOnly(settingsFor(f.db));
  const { package: pkg } = currentVersion(f.db, f.contentId);
  assert.ok(pkg.takePlan.lines.some((l) => l.status === 'kept'), 'the sample has a kept line');
  const about = { ...aboutNow(f.db, settings, f.contentId), told: true };
  const { sent } = await sentBy(t, () => proposeEdits({ db: f.db, secrets: fakeSecrets, settings, contentId: f.contentId, request: 'make it faster', about }), () => reply({ reply: 'ok', items: [] }));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].host, GOOGLE);
  for (const line of pkg.takePlan.lines.filter((l) => l.status === 'kept')) assert.ok(sent[0].body.includes(line.text), line.text);
});

test('the words of a take that is all in: nothing about it is marked, so every kept word is told', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  const { sent } = await pressed(t, v, PROPOSE, { answer: () => reply({ reply: 'ok', items: [] }) });
  assert.equal(sent.length, 1);
  const told = [...JSON.parse(sent[0].body).messages[1].content.matchAll(/^W\d+ (\S+) /gm)].map(([, text]) => text);
  for (const { text } of SECOND.words) assert.ok(told.includes(text), text);
});
