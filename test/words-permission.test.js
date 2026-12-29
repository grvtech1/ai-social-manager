// The words of his recording go to Google's free AI only when he was told so about every take of the video, whichever route asks: the first
// edit, the picture plan, the chat, the older take review, a Riso card. "Simple rules" is a no, and it stays one. Made-up words; the network
// is a stand-in that counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { HERE, addFile, filmed } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { registerEditorFirst } from '../src/web/api-editor-first.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { structuredCall } from '../src/ai/llm.js';
import { saidPackage } from '../src/content/his-words.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { startFullAi } from '../src/content/full-ai.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const KEYS = { has: (n) => ['gemini_api_key', 'groq_api_key', 'anthropic_api_key'].includes(n), get: async () => 'made-up' };
const words = (...lines) => ({ source: 'Whisper', method: 'asr', clock: 'file', words: take('t', lines).words });
const FIRST = words('aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai');
const SECOND = words('mera secret bhaav kisi ko mat batana', 'dukaan mein grahak ko paisa wapas turant milta');

/** A recording with two heard files; `told`: who he was told reads the words of each (undefined: nothing kept). */
function video(...told) {
  const v = filmed(HERE);
  v.ids = [FIRST, SECOND].map((transcript, i) => addFile(v, `${i}.mp4`, { transcript, ...(told[i] ? { toldReader: told[i] } : {}) }));
  return v;
}
const handlersOf = (v, settings = v.settings) => createHandlers({ db: v.db, secrets: KEYS, getSettings: () => settings, _transcribe: async () => ({ where: 'kaggle', takes: 2 }) });
const CTX = { log: () => {}, heartbeat: () => {}, signal: null, job: { id: 'job_t' } };

/** What went out while `work` ran: [{ host, body }]. */
async function sentBy(t, work) {
  const sent = [];
  const net = t.mock.method(globalThis, 'fetch', async (url, init) => { sent.push({ host: new URL(String(url)).host, body: String(init?.body ?? '') }); return new Response('{"error":{"message":"made up"}}', { status: 400 }); });
  let error = null;
  try { await work(); } catch (err) { error = err; } finally { net.mock.restore(); }
  return { sent, error };
}
const job = (t, v, type, payload = {}, settings = v.settings) => sentBy(t, () => handlersOf(v, settings)[type]({ contentId: v.contentId, ...payload }, CTX));

async function call(v, method, url, body) {
  const router = createRouter();
  const ctx = { db: v.db, secrets: KEYS, getSettings: () => v.settings };
  registerTakes(router, ctx);
  registerEditorFirst(router, ctx);
  registerStoryboard(router, ctx);
  const { handler, params } = router.match(method, url);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(text) { reply.data = JSON.parse(text).data; } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  try { await handler(req, res, params, new URL(url, 'http://127.0.0.1')); } catch (err) { fail(res, err); }
  return reply;
}
const kept = (v) => v.ids.map((id) => parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json).toldReader);
const label = (v, id, reader) => v.db.run('UPDATE assets SET meta_json = json_set(meta_json, \'$.toldReader\', ?) WHERE id = ?', reader, id);

/** The same with its first edit made by rules, whatever the takes say afterwards. */
async function edited(t, ...told) {
  const v = video('none', 'none');
  const { error } = await job(t, v, 'takes.transcribe');
  assert.equal(error, null);
  assert.ok(currentVersion(v.db, v.contentId).package.takePlan);
  v.ids.forEach((id, i) => (told[i] ? label(v, id, told[i]) : v.db.run('UPDATE assets SET meta_json = json_remove(meta_json, \'$.toldReader\') WHERE id = ?', id)));
  return v;
}

test('"simple rules" is kept as a no: nothing goes then, and nothing goes at a later step', async (t) => {
  const v = video('google', 'google');
  assert.equal((await call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, { ai: false, reader: 'google' })).status, 202);
  assert.ok(!kept(v).includes('google'), `kept: ${kept(v)}`);
  for (const [type, payload] of [['editor.first-edit', { ai: false }], ['takes.transcribe', {}], ['editor.first-edit', { ai: true }]]) {
    assert.deepEqual((await job(t, v, type, payload)).sent, [], type);
  }
  assert.equal((await call(v, 'GET', `/api/content/${v.contentId}/takes`)).data.aiNotAsked, false, 'he chose the rules: Edit does not say that the app forgot to tell him');
});

test('a no can be taken back with the next press', async (t) => {
  const v = video('google', 'google');
  const make = (body) => call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, body);
  await make({ ai: false, reader: 'google' });
  v.db.run("UPDATE jobs SET status = 'succeeded'");
  await make({ ai: true, reader: 'google' });
  assert.deepEqual(kept(v), ['google', 'google']);
  assert.ok((await job(t, v, 'editor.first-edit', { ai: true })).sent.length > 0);
});

test('with no AI to ask, the rules are not a no: a key saved later is still said in Edit', async (t) => {
  const v = video('none', 'none');
  await call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, { ai: false, reader: 'none' });
  assert.deepEqual(kept(v), ['none', 'none']);
  await job(t, v, 'editor.first-edit', { ai: false });
  assert.equal((await call(v, 'GET', `/api/content/${v.contentId}/takes`)).data.aiNotAsked, true);
});

test('a take with nothing kept, alone or beside one he was told about: nothing goes', async (t) => {
  for (const told of [[], ['google'], [undefined, 'google']]) assert.deepEqual((await job(t, video(...told), 'takes.transcribe')).sent, [], JSON.stringify(told));
  assert.ok((await job(t, video('google', 'google'), 'takes.transcribe')).sent.length > 0);
});

test('"Write the words again" on one take speaks for that take only', async () => {
  const v = video('none', 'none');
  assert.equal((await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { again: [v.ids[1]], reader: 'google' })).status, 202);
  assert.deepEqual(kept(v), ['none', 'google']);
});

test('the picture plan and the chat ask no AI about a recording he was not told about', async (t) => {
  for (const told of [['none', 'none'], ['google'], ['rules', 'rules']]) {
    const v = await edited(t, ...told);
    const plan = await job(t, v, 'content.storyboard');
    assert.deepEqual([plan.sent, plan.error], [[], null], 'the plan is made by the rules');
    const chat = await job(t, v, 'content.edit_chat', { text: 'make the middle part more exciting' });
    assert.deepEqual(chat.sent, []);
    assert.equal(chat.error.code, 'words_not_told');
  }
});

test('when he was told, only Google gets them, and not what he left out', async (t) => {
  const v = await edited(t, 'google', 'google');
  const version = currentVersion(v.db, v.contentId);
  const secret = version.package.takePlan.lines.find((l) => /secret/.test(l.text));
  const pkg = { ...version.package, takePlan: { ...version.package.takePlan, lines: version.package.takePlan.lines.map((l) => (l === secret ? { ...l, status: 'dropped' } : l)) } };
  assert.match(pkg.scenes.map((s) => s.narration).join(' '), /secret/, 'the script still holds the sentence');
  addVersion(v.db, v.contentId, pkg, { createdBy: 'owner', note: 'one sentence left out', actor: 'owner' });
  for (const [type, payload] of [['content.storyboard', {}], ['content.edit_chat', { text: 'make the middle part more exciting' }]]) {
    const { sent } = await job(t, v, type, payload);
    assert.ok(sent.length > 0, type);
    assert.deepEqual([...new Set(sent.map((s) => s.host))], ['generativelanguage.googleapis.com'], type);
    assert.ok(sent.every((s) => /dukaan/.test(s.body) && !/secret/.test(s.body)), type);
  }
});

test('words cut inside a sentence are left out too', async (t) => {
  const v = await edited(t, 'google', 'google');
  const { package: pkg } = currentVersion(v.db, v.contentId);
  const at = SECOND.words.findIndex((w) => w.text === 'secret');
  const cut = SECOND.words[at];
  const next = { ...pkg, takePlan: { ...pkg.takePlan, wordCuts: [{ takeId: v.ids[1], ranges: [{ firstWord: at, lastWord: at, from: cut.start, to: cut.end }] }] } };
  const said = saidPackage(v.db, v.contentId, next).scenes.map((s) => s.narration).join(' ');
  assert.match(said, /mera bhaav kisi ko mat batana/);
  assert.doesNotMatch(said, /secret/);
  assert.match(next.scenes.map((s) => s.narration).join(' '), /secret/, 'the package itself is not changed');
});

test('the door itself: no AI but the one he was told about, for any task that names the video', async (t) => {
  const ask = (v, task, settings = v.settings) => sentBy(t, () => structuredCall({ db: v.db, secrets: KEYS, settings, task, system: 's', user: 'dukaan', schema: z.object({}), schemaName: 'made-up', contentId: v.contentId }));
  const free = (v) => ({ ...v.settings, ai: { ...v.settings.ai, provider: 'template', freeFallbacks: true, cacheResponses: false } });
  const main = (v) => ({ ...v.settings, ai: { ...v.settings.ai, provider: 'anthropic', freeFallbacks: true, cacheResponses: false } });
  for (const task of ['take_review', 'riso_from_content', 'transliterate', 'a_task_of_next_year']) {
    const not = await edited(t, 'google');
    for (const settings of [free(not), main(not)]) {
      const { sent, error } = await ask(not, task, settings);
      assert.deepEqual([sent, error.code], [[], 'words_not_told'], task);
    }
    const told = await edited(t, 'google', 'google');
    for (const settings of [free(told), main(told)]) {
      const { sent } = await ask(told, task, settings);
      assert.deepEqual([...new Set(sent.map((s) => s.host))], ['generativelanguage.googleapis.com'], task);
    }
  }
});

test('he takes his yes back while the job waits: it is asked again at the moment of sending', async (t) => {
  const v = video('google', 'google');
  await call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, { ai: true, reader: 'google' });
  label(v, v.ids[0], 'rules');
  assert.deepEqual((await job(t, v, 'editor.first-edit', { ai: true })).sent, []);
});

test('the edit changed while the plan or the chat waited: neither goes on with other words', async (t) => {
  const v = await edited(t, 'google', 'google');
  const { id: versionId, package: pkg } = currentVersion(v.db, v.contentId);
  addVersion(v.db, v.contentId, { ...pkg, cover: { text: 'Another cover' } }, { createdBy: 'owner', note: 'changed', actor: 'owner' });
  for (const [type, payload] of [['content.storyboard', { versionId }], ['content.edit_chat', { versionId, text: 'make the middle part more exciting' }]]) {
    const { sent, error } = await job(t, v, type, payload);
    assert.deepEqual([sent, error?.code], [[], 'conflict'], type);
  }
});

test('a video that began with a script and has no take of his keeps its AI as set', async (t) => {
  const v = filmed(HERE);
  const { id } = createContentItem(v.db, { title: 'From a script', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const settings = { ...v.settings, ai: { ...v.settings.ai, provider: 'template', freeFallbacks: true, cacheResponses: false } };
  for (const task of ['edit_propose', 'storyboard']) {
    const { sent } = await sentBy(t, () => structuredCall({ db: v.db, secrets: KEYS, settings, task, system: 's', user: 'script', schema: z.object({}), schemaName: 'made-up', contentId: id }));
    assert.ok(sent.length > 0, task);
  }
});

test('suggestions for a recording read only what its video still says: no sentence he left out, no word he cut', async (t) => {
  const v = await edited(t, 'google', 'google');
  const { package: pkg } = currentVersion(v.db, v.contentId);
  const at = FIRST.words.findIndex((w) => w.text === 'ek');
  const cut = FIRST.words[at];
  const lines = pkg.takePlan.lines.map((l) => (/secret/.test(l.text) ? { ...l, status: 'dropped' } : l));
  const wordCuts = [{ takeId: v.ids[0], ranges: [{ firstWord: at, lastWord: at, from: cut.start, to: cut.end }] }];
  addVersion(v.db, v.contentId, { ...pkg, takePlan: { ...pkg.takePlan, lines, wordCuts } }, { createdBy: 'owner', note: 'left out', actor: 'owner' });
  getEditorDraft(v.db, v.contentId);
  let asked = null;
  const settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, proposals: true } };
  await assert.rejects(proposeEdits({ db: v.db, secrets: KEYS, settings, contentId: v.contentId, request: 'make it faster', aiCall: async (args) => { asked = args.user; throw new Error('made up'); } }), (e) => asked !== null || assert.fail(e.message));
  assert.match(asked, /dukaan ka invoice printer/);
  assert.doesNotMatch(asked, /secret|bhaav/);
  const listed = [...asked.matchAll(/^W(\d+) (\S+) /gm)].map(([, i, text]) => [Number(i), text]);
  assert.ok(listed.length > 5);
  assert.ok(!listed.some(([i, text]) => i === at && text === 'ek'), 'the cut word is not listed');
  assert.ok(listed.filter(([, text]) => text === 'invoice').every(([i]) => FIRST.words[i].text === 'invoice'), 'a listed word keeps its own number');
  assert.doesNotMatch(asked, /dukaan ke ek kaam/, 'and it is not in the sentence or the caption');
});

test('a version made since then in another way does not make them anyone else\'s words', async (t) => {
  const v = await edited(t, 'here', 'here');
  const { package: pkg } = currentVersion(v.db, v.contentId);
  addVersion(v.db, v.contentId, { ...pkg, generation: { ...pkg.generation, method: 'ai', provider: 'gemini' } }, { createdBy: 'owner', note: 'other origin', actor: 'owner' });
  const { sent } = await job(t, v, 'content.storyboard');
  assert.deepEqual(sent, []);
});

test('an AI voice does not read a recording: its words would go to the voice service', async (t) => {
  const v = await edited(t, 'google', 'google');
  const before = currentVersion(v.db, v.contentId).id;
  const { sent, error } = await sentBy(t, () => startFullAi(v.db, { ...v.settings, production: { ...v.settings.production, voice: { ...v.settings.production.voice, elevenlabsVoiceId: 'made-up' } } }, { has: () => true, get: async () => 'made-up' }, v.contentId, { voiceEngine: 'elevenlabs', aiClipsEngine: null }));
  assert.deepEqual([sent, error?.message], [[], 'This video uses your recording. Change it in Edit.']);
  assert.equal(currentVersion(v.db, v.contentId).id, before);
});

test('suggestions for a script video with a clip or a voice file of his: the page must have told him', async (t) => {
  for (const kind of ['presenter_video', 'audio_narration']) {
    const v = filmed(HERE);
    const { id } = createContentItem(v.db, { title: 'From a script', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
    const file = newId('ast');
    v.db.run("INSERT INTO assets (id, content_id, kind, path, original_name, origin, license, attribution, usage_rights, created_at) VALUES (?, ?, ?, 'x.mp4', 'x.mp4', 'user_upload', '', '', 'owned', ?)", file, id, kind, nowIso());
    const ask = (task, toldNow) => sentBy(t, () => structuredCall({ db: v.db, secrets: KEYS, settings: { ...v.settings, ai: { ...v.settings.ai, provider: 'template', freeFallbacks: true, cacheResponses: false } }, task, system: 's', user: 'dukaan', schema: z.object({}), schemaName: 'made-up', contentId: id, toldNow }));
    const not = await ask('edit_propose', []);
    assert.deepEqual([not.sent, not.error.code], [[], 'words_not_told'], kind);
    const told = await ask('edit_propose', [file]);
    assert.deepEqual([...new Set(told.sent.map((s) => s.host))], ['generativelanguage.googleapis.com'], kind);
    assert.ok((await ask('storyboard', [])).sent.length > 0, 'his script alone goes as before');
  }
});

test('a "google" kept by an older app is not a yes: it was kept for "simple rules" too', async (t) => {
  const v = video();
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.reader', 'google') WHERE content_id = ?", v.contentId);
  assert.deepEqual((await job(t, v, 'takes.transcribe')).sent, []);
  assert.equal((await call(v, 'GET', `/api/content/${v.contentId}/takes`)).data.aiNotAsked, true, 'and Edit says how to ask the AI');
});

test('"simple rules" pressed while the AI edit waits: that press is refused, the no is kept, and the waiting edit sends nothing', async (t) => {
  const v = video('google', 'google');
  const make = (ai) => call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, { ai, reader: 'google' });
  assert.equal((await make(true)).status, 202);
  assert.equal((await make(false)).status, 409);
  assert.deepEqual(kept(v), ['rules', 'rules']);
  assert.deepEqual((await job(t, v, 'editor.first-edit', { ai: true })).sent, []);
});

test('he was told, and the other free AIs are switched off: Google still answers', async (t) => {
  const v = await edited(t, 'google', 'google');
  const settings = { ...v.settings, ai: { ...v.settings.ai, freeFallbacks: false, cacheResponses: false } };
  const { sent } = await sentBy(t, () => structuredCall({ db: v.db, secrets: KEYS, settings, task: 'transliterate', system: 's', user: 'dukaan', schema: z.object({}), schemaName: 'made-up', contentId: v.contentId }));
  assert.deepEqual([...new Set(sent.map((s) => s.host))], ['generativelanguage.googleapis.com']);
});

test('a refusal names a way out that works for every video: the page where he asks says who reads the words', async (t) => {
  const v = await edited(t, 'none', 'none');
  const { error } = await job(t, v, 'content.edit_chat', { text: 'make the middle part more exciting' });
  assert.match(error.hint, /Ask for changes/);
});

test('the picture plan and the chat keep which edit he pressed for', async () => {
  const v = video('none', 'none');
  v.db.run("UPDATE jobs SET status = 'succeeded'");
  const { error } = await (async () => { try { await handlersOf(v)['takes.transcribe']({ contentId: v.contentId }, CTX); return {}; } catch (err) { return { error: err }; } })();
  assert.equal(error, undefined);
  const { id } = currentVersion(v.db, v.contentId);
  for (const [url, body, type] of [['storyboard', { versionId: id }, 'content.storyboard'], ['chat', { text: 'make the middle part more exciting' }, 'content.edit_chat']]) {
    const res = await call(v, 'POST', `/api/content/${v.contentId}/${url}`, body);
    assert.equal(res.status, 202, url);
    assert.equal(parseJson(v.db.get('SELECT payload_json FROM jobs WHERE type = ? ORDER BY created_at DESC LIMIT 1', type).payload_json).versionId, id, url);
  }
});
