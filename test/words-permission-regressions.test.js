// The second review of the words permission (Dec 2026) found ways his words still went out. One test for each: every one fails on 041e38ca
// because a request leaves (or a job is queued) that may not. What must keep working is in words-permission-kept.test.js.
// Each test counts the requests and reads their hosts and bodies; another error alone never counts as "nothing was sent".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { CTX, GOOGLE, KEYS, SECOND, call, edited, freeOnly, hostsOf, job, kept, newVersion, otherOrigin, queued, sentBy, stockJob, stockRoute, video, withSuggestions, words } from './words-permission-helpers.js';
import { HERE, addFile, filmed } from './heard-here-helpers.js';
import { settingsFor } from './helpers.js';
import { fakeSecrets, jobFixture } from './edit-propose-job-helpers.js';
import { fakeEngine, hinglishVideo, timelineOf } from './riso-from-content.helpers.js';
import { paths } from '../src/config.js';
import { createRouter } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { askOneLeg, structuredCall } from '../src/ai/llm.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { saidPackage } from '../src/content/his-words.js';
import { keepReader } from '../src/content/words-reader.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { comparePlanFor, startCompare } from '../src/jobs/compare-job.js';
import { regenerateScene } from '../src/scripting/variants.js';
import { dispatchVoiceRun, queueVoiceRun } from '../src/cloud/voice-runs.js';
import { paidTts } from '../src/media/tts.js';
import { queueRisoVoiceRun, unitsSha } from '../src/riso/voice/launch.js';
import { dispatchRisoVoiceRun } from '../src/riso/voice/dispatch.js';
import { insertEpisode, insertStep, updateStep } from '../src/riso/steps-store.js';
import { risoFromContentJob } from '../src/jobs/riso-from-content.js';
import { risoTimelineJob } from '../src/jobs/riso-timeline.js';
import { publishDraft, writeDraft } from '../src/riso/from-content/folder.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const WISH = 'make the middle part more exciting';
const url = (v, rest) => `/api/content/${v.contentId}/${rest}`;
/** He opens "Ask for changes" and presses it: the body is what that page sends (it names the files it was given). */
async function pressAsk(v, page = null) {
  const { reader, files } = page ?? (await call(v, 'GET', url(v, 'editor/proposal'))).data;
  return call(v, 'POST', url(v, 'editor/propose'), { request: WISH, reader, ...(files ? { files } : {}) });
}
const ask = (v, more = {}) => ({ db: v.db, secrets: KEYS, settings: freeOnly(v.settings), task: 'storyboard', system: 's', user: 'dukaan', schema: z.object({}), schemaName: 'made-up', contentId: v.contentId, ...more });
const suggestionsOf = (v) => v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.edit_propose'").n;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const busy = () => json(503, { error: { message: 'busy' } });
/** Nothing went out, and the reason is the app's own refusal. */
const refused = ({ sent, error }, code) => assert.deepEqual([sent, error?.code], [[], code]);

/* 1. A press that waits, and a later no */

test('1. "simple rules" said after the press: the suggestion that waits sends nothing', async (t) => {
  const v = withSuggestions(await edited(t, 'none', 'none'));
  assert.equal((await pressAsk(v)).status, 202);
  keepReader(v.db, v.contentId, 'rules');
  refused(await queued(t, v, 'content.edit_propose'), 'words_not_told');
});

/* 2. A press is about one edit, one reader and the files on the page */

test('2. the draft or the version changed after the press: the suggestion that waits sends nothing', async (t) => {
  for (const change of [
    (v) => commandEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev, { type: 'pace.set', speed: 1.05 }),
    (v) => newVersion(v, (pkg) => ({ ...pkg, cover: { text: 'Another cover' } })),
  ]) {
    const v = withSuggestions(await edited(t, 'google', 'google'));
    assert.equal((await pressAsk(v)).status, 202);
    change(v);
    refused(await queued(t, v, 'content.edit_propose'), 'suggest_stale');
  }
});

test('2. a file added after the page was opened: the press on that page is refused, and nothing is queued', async (t) => {
  const v = withSuggestions(await edited(t, 'none', 'none'));
  const page = (await call(v, 'GET', url(v, 'editor/proposal'))).data;
  addFile(v, 'new.mp4', { transcript: words('nayi baat jo page par nahi thi') });
  const { status } = await pressAsk(v, page);
  assert.deepEqual([status, suggestionsOf(v)], [409, 0]);
});

test('2. he asked while his words stayed on this PC, then Google was set: nothing goes to Google', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'), 'local');
  assert.equal((await pressAsk(v, { reader: 'here', files: (await call(v, 'GET', url(v, 'editor/proposal'))).data.files })).status, 202);
  withSuggestions(v, 'free');
  refused(await queued(t, v, 'content.edit_propose'), 'reader_changed');
});

test('2. the chat hands its request to the suggestions only for the edit he asked it about', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  assert.equal((await call(v, 'POST', url(v, 'chat'), { text: WISH })).status, 202);
  newVersion(v, (pkg) => ({ ...pkg, cover: { text: 'Another cover' } }));
  const chat = await queued(t, v, 'content.edit_chat');
  assert.equal(suggestionsOf(v), 0, 'no suggestion is queued');
  refused(chat, 'conflict');
});

test('2. the chat asked with the AI on this PC does not go to Google when that setting changed', async (t) => {
  for (const proposals of [true, false]) {
    const v = withSuggestions(await edited(t, 'google', 'google'), 'local');
    v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, proposals } };
    assert.equal((await call(v, 'POST', url(v, 'chat'), { text: WISH })).status, 202);
    v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, ai: 'free' } };
    const chat = await queued(t, v, 'content.edit_chat');
    assert.equal(suggestionsOf(v), 0, 'no suggestion is queued');
    refused(chat, 'reader_changed');
  }
});

/* 3. One calculation of what the video still says */

/** The bodies of the suggestion, the chat and the picture plan of a video he was told about. */
async function bodies(t, v) {
  const out = [];
  withSuggestions(v);
  assert.equal((await pressAsk(v)).status, 202);
  out.push(...(await queued(t, v, 'content.edit_propose')).sent);
  v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, proposals: false } };
  const { id: versionId } = currentVersion(v.db, v.contentId);
  for (const [type, more] of [['content.edit_chat', { text: WISH }], ['content.storyboard', {}]]) out.push(...(await job(t, v, type, { versionId, ...more })).sent);
  return out;
}

test('3. words trimmed off a sentence in Edit are in no request', async (t) => {
  const v = await edited(t, 'google', 'google');
  const { package: pkg } = currentVersion(v.db, v.contentId);
  const point = pkg.takePlan.points.find((p) => p.takeId === v.ids[1]);
  const at = SECOND.words.findIndex((w) => w.text === 'bhaav'); // "mera secret bhaav" is taken off the start
  const { project } = commandEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev, { type: 'trim.atWord', sceneIndex: pkg.scenes.findIndex((s) => s.id === point.sceneId), wordIndex: at + 1, side: 'start' });
  assert.equal(project.package.takePlan.takeExcludes.length, 1, 'the trim is in the edit');
  // The chat, the picture plan and a Riso reel are asked about this copy (they wait until his takes are joined again after a trim).
  const told = saidPackage(v.db, v.contentId, project.package).scenes.map((s) => s.narration).join(' ');
  assert.deepEqual([/kisi ko mat batana/.test(told), /secret|bhaav/.test(told)], [true, false]);
  withSuggestions(v);
  assert.equal((await pressAsk(v)).status, 202);
  const { sent } = await queued(t, v, 'content.edit_propose');
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  assert.ok(sent.some((s) => /batana/.test(s.body)), 'the rest of the sentence is told');
  assert.deepEqual(sent.filter((s) => /secret|bhaav/.test(s.body)), []);
});

test('3. his words were heard again after a cut: which words are left is not sure, so nothing is sent', async (t) => {
  const v = await edited(t, 'google', 'google');
  const at = SECOND.words.findIndex((w) => w.text === 'secret');
  const { start: from, end: to } = SECOND.words[at];
  newVersion(v, (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, wordCuts: [{ takeId: v.ids[1], ranges: [{ firstWord: at, lastWord: at, from, to }] }] } }));
  const heardAgain = [{ text: 'haan', start: 0, end: 0.2 }, ...SECOND.words];
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.transcript.words', json(?)) WHERE id = ?", JSON.stringify(heardAgain), v.ids[1]);
  assert.deepEqual(await bodies(t, v), []);
});

test('3. a video from a script with a filmed take: cut, trimmed and left-out words are in no suggestion, nor in the captions of it', async (t) => {
  const f = jobFixture({ patch: (pkg) => ({ ...pkg,
    editSettings: { ...pkg.editSettings, captions: { cues: [{ id: 'c0', start: 1, end: 2, text: 'matlab matlab' }, { id: 'c1', start: 3, end: 4, text: 'so today we look' }] } },
    takePlan: { ...pkg.takePlan, takeExcludes: [{ takeId: 'ast_take_real_1', ranges: [{ from: 12.4, to: 13.45 }] }] } }) });
  keepReader(f.db, f.contentId, 'google');
  const { sent } = await sentBy(t, () => proposeEdits({ db: f.db, secrets: fakeSecrets, settings: freeOnly(settingsFor(f.db)), contentId: f.contentId, request: WISH, ...aboutOf(f) }));
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  assert.ok(sent.every((s) => /so today we look/.test(s.body)));
  assert.deepEqual(sent.filter((s) => /matlab/.test(s.body)), []);
});
/** What a press would keep for the job now (an older app keeps the ids of the takes). */
function aboutOf(f) {
  const { baseVersionId, rev: draftRev } = getEditorDraft(f.db, f.contentId);
  const [{ id, meta_json: meta }] = f.db.all("SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = 'take_video'", f.contentId);
  return { about: { baseVersionId, draftRev, reader: 'google', files: [{ id, rev: parseJson(meta).toldRev ?? 0 }], told: true }, toldNow: [id] };
}

/* 4. The offer of a first edit is about the takes it named */

test('4. a take added after the offer was shown: the press gives no yes for it, and nothing is queued', async (t) => {
  const v = video('none', 'none');
  const { takeIds } = (await call(v, 'GET', url(v, 'takes'))).data.firstEdit;
  v.ids.push(addFile(v, 'new.mp4', { toldReader: 'none', transcript: words('nayi baat jo page par nahi thi') }));
  const { status } = await call(v, 'POST', url(v, 'editor/first/make'), { ai: true, reader: 'google', ...(takeIds ? { takeIds } : {}) });
  assert.deepEqual([kept(v), status], [['none', 'none', 'none'], 409]);
  assert.deepEqual((await job(t, v, 'editor.first-edit', { ai: true })).sent, []);
});

test('4. a press that names no takes (a page of an older app) gives no yes for any', async () => {
  const v = video('none', 'none');
  const { status } = await call(v, 'POST', url(v, 'editor/first/make'), { ai: true, reader: 'google' });
  assert.deepEqual([kept(v), status], [['none', 'none'], 409]);
});

/* 5. New words need a new answer */

test('5. "write the words again" without saying who reads them ends the earlier yes for that take', async (t) => {
  const v = video('google', 'google');
  assert.equal((await call(v, 'POST', url(v, 'takes/transcribe'), { again: [v.ids[1]] })).status, 202);
  assert.deepEqual(kept(v), ['google', undefined]);
  assert.deepEqual((await job(t, v, 'editor.first-edit', { ai: true })).sent, []);
});

/* 6. Asked again before every request */

test('6. he takes his yes back while the first model is busy: no backup model and no other AI is asked', async (t) => {
  const v = await edited(t, 'google', 'google');
  const { sent, error } = await sentBy(t, () => structuredCall(ask(v)), () => { keepReader(v.db, v.contentId, 'rules'); return busy(); });
  assert.deepEqual([sent.map((s) => s.host), error?.code], [[GOOGLE], 'words_not_told']);
});

test('6. he takes his yes back in the wait before the second try of the same request: it is not sent', async (t) => {
  const v = await edited(t, 'google', 'google');
  const later = () => json(429, [{ error: { code: 429, message: 'slow down', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.1s' }] } }]);
  const { sent, error } = await sentBy(t, () => structuredCall(ask(v)), () => { keepReader(v.db, v.contentId, 'rules'); return later(); });
  assert.deepEqual([sent.map((s) => s.host), error?.code], [[GOOGLE], 'words_not_told']);
});

test('6. a video from a script gets his recording while the AI is asked: no other AI gets the call', async (t) => {
  const v = filmed(HERE);
  const { id } = createContentItem(v.db, { title: 'From a script', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const pkg = packageFromIdea(getIdea('token-basics'), v.settings);
  addVersion(v.db, id, pkg, { createdBy: 'owner' });
  const record = () => { addVersion(v.db, id, { ...pkg, generation: { ...pkg.generation, provider: 'recording' } }, { createdBy: 'owner' }); return busy(); };
  const { sent } = await sentBy(t, () => structuredCall({ ...ask(v), contentId: id }), record);
  assert.equal(sent.length, 1);
});

test('6. the edit changed while the first model is busy: the plan and the chat ask no other model about the old one', async (t) => {
  for (const [type, more] of [['content.storyboard', {}], ['content.edit_chat', { text: WISH }]]) {
    const v = await edited(t, 'google', 'google');
    v.settings = freeOnly(v.settings);
    const { id: versionId } = currentVersion(v.db, v.contentId);
    const { sent, error } = await job(t, v, type, { versionId, ...more }, v.settings, (n) => { if (n === 1) newVersion(v, (pkg) => ({ ...pkg, cover: { text: 'Another cover' } })); return busy(); });
    assert.deepEqual([sent.map((s) => s.host), error?.code], [[GOOGLE], 'conflict'], type);
  }
});

/* 7. Several AIs side by side, and a rewrite: never what he said, whichever version is open */

test('7. one named AI gets none of his words when he was not told, and only Google when he was', async (t) => {
  for (const [told, hosts] of [[['rules', 'rules'], []], [['google', 'google'], [GOOGLE]]]) {
    const v = await edited(t, ...told);
    otherOrigin(v);
    const sent = [];
    for (const leg of ['gemini', 'openrouter']) sent.push(...(await sentBy(t, () => askOneLeg(leg, ask(v, { task: 'scene', privacyClass: 'private' })))).sent);
    assert.deepEqual(hostsOf(sent), hosts, told[0]);
  }
});

test('7. a compare of a scene or a script, and a scene rewrite, are refused for a video of his recording', async (t) => {
  const v = await edited(t, 'rules', 'rules');
  otherOrigin(v);
  const settings = freeOnly(v.settings);
  const target = currentVersion(v.db, v.contentId).package.scenes.find((s) => !['hook', 'cta'].includes(s.role))?.id ?? currentVersion(v.db, v.contentId).package.scenes[0].id;
  for (const task of ['scene', 'script']) {
    assert.throws(() => comparePlanFor({ db: v.db, secrets: KEYS, settings, task, contentId: v.contentId, target }), (e) => e.code === 'conflict' && /uses your recording/.test(e.message), task);
    assert.throws(() => startCompare({ db: v.db, secrets: KEYS, settings, task, contentId: v.contentId, target, instructions: WISH }), (e) => /uses your recording/.test(e.message), task);
  }
  assert.equal(v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'ai.compare'").n, 0);
  const rewrite = await sentBy(t, () => regenerateScene({ db: v.db, secrets: KEYS, settings: { ...settings, ai: { ...settings.ai, provider: 'gemini' } }, contentId: v.contentId, sceneId: target, instructions: WISH }));
  assert.deepEqual([rewrite.sent, /uses your recording/.test(rewrite.error?.message)], [[], true]);
});

/* 8. An AI voice, and a Riso reel */

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'made-up' };
/** A Kaggle that only counts what it is given. */
function kaggle() {
  const got = [];
  const note = (name) => async (...args) => { got.push([name, args[1] ?? args[0]?.slug]); return `tok-${got.length}`; };
  return { got, client: { whoami: async () => 'tester', uploadFile: note('uploadFile'), createDataset: note('createDataset'), saveKernel: note('saveKernel') } };
}

test('8. no AI voice is queued for a video of his recording, whichever version is open', async (t) => {
  const v = await edited(t, 'google', 'google');
  const { id: versionId } = otherOrigin(v);
  assert.throws(() => queueVoiceRun(v.db, v.settings, KAGGLE, { contentId: v.contentId, versionId, refAssetId: null, engine: 'voxcpm2' }), (e) => /uses your recording/.test(e.message));
  assert.equal(v.db.get('SELECT COUNT(*) AS n FROM voice_runs').n, 0);
});

test('8. a voice run that waited since before: nothing is uploaded', async (t) => {
  const v = await edited(t, 'google', 'google');
  const { id: versionId } = otherOrigin(v);
  const ref = newId('ast');
  const file = path.join(paths.uploads, `${ref}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(100));
  v.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at) VALUES (?, 'voice_ref', ?, 'ref.wav', 'h', 'upload', 'owned', '[]', 1, NULL, ?)", ref, file, nowIso());
  v.db.run("INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES ('vr_old', ?, ?, 'uploading', ?, '[{\"text\":\"secret\"}]', 'voxcpm2', ?, ?)", v.contentId, versionId, ref, nowIso(), nowIso());
  const { got, client } = kaggle();
  await dispatchVoiceRun({ db: v.db, secrets: KAGGLE, settings: v.settings, runId: 'vr_old', client }).catch(() => {});
  assert.deepEqual(got, []);
  assert.match(v.db.get("SELECT error FROM voice_runs WHERE id = 'vr_old'").error, /uses your recording/);
});

test('8. the voice services on the web get no line of his recording', async (t) => {
  const v = await edited(t, 'google', 'google');
  otherOrigin(v);
  const speak = (provider) => sentBy(t, () => paidTts({ provider, jobs: [{ sceneId: 's1', text: 'mera secret bhaav', raw: path.join(paths.data, 'x.wav') }], voice: { elevenlabsVoiceId: 'made-up', elevenlabsModel: 'm', openaiModel: 'm', openaiVoice: 'v' }, db: v.db, secrets: KEYS, settings: { ...v.settings }, contentId: v.contentId, _pricing: { openai_tts: { perMillionChars: 0 }, elevenlabs: { perThousandChars: 0 } } }));
  for (const provider of ['openai', 'elevenlabs']) {
    const { sent, error } = await speak(provider);
    assert.deepEqual([sent, /uses your recording/.test(error?.message)], [[], true], provider);
  }
});

/** An episode the Riso button made from a video of his recording, with its voice lines on disk. */
async function risoOfRecording(t) {
  const v = await edited(t, 'google', 'google');
  const { id: versionId } = currentVersion(v.db, v.contentId);
  const settings = settingsFor(v.db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const slug = `riso-${v.contentId.slice(-6)}`;
  const episode = insertEpisode(v.db, { reelRel: slug, series: 's', number: 1, title: 't', manifestSha: 'x' });
  const step = insertStep(v.db, { episodeId: episode.id, kind: 'stills', status: 'done', inputKey: 'k', engineSha: null });
  updateStep(v.db, step.id, { status: 'done', resultJson: { contentId: v.contentId, versionId } });
  const work = fs.mkdtempSync(path.join(paths.data, 'riso-w-'));
  const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true }); fs.writeFileSync(path.join(work, name), text); };
  put('voice/ref/ref_plus.wav', 'x');
  put('voice/ref/ref_text.txt', 'x');
  put(`${slug}/voice/job-inputs/units_v1.json`, JSON.stringify(UNITS));
  return { ...v, settings, episode, work, versionId };
}

const UNITS = [{ id: 'u01', text: 'mera secret bhaav' }];
test('8. no AI voice is queued for a Riso reel of his recording', async (t) => {
  const v = await risoOfRecording(t);
  assert.throws(() => queueRisoVoiceRun(v.db, v.settings, KAGGLE, { episodeId: v.episode.id, units: UNITS }), (e) => /uses your recording/.test(e.message));
  assert.equal(v.db.get('SELECT COUNT(*) AS n FROM riso_voice_runs').n, 0);
});

test('8. a Riso voice run that waited since before: nothing is uploaded', async (t) => {
  const v = await risoOfRecording(t);
  const step = insertStep(v.db, { episodeId: v.episode.id, kind: 'voice', status: 'queued', inputKey: 'v', engineSha: null });
  v.db.run("INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at) VALUES ('rvr_old', ?, ?, 'uploading', '[7]', ?, 'asm-riso-old', ?, ?)", v.episode.id, step.id, unitsSha(UNITS), nowIso(), nowIso());
  const { got, client } = kaggle();
  await dispatchRisoVoiceRun({ db: v.db, secrets: KAGGLE, settings: v.settings, runId: 'rvr_old', client, _workDir: v.work, _reelsRoot: v.work }).catch(() => {});
  assert.deepEqual(got, []);
  assert.match(v.db.get("SELECT error FROM riso_voice_runs WHERE id = 'rvr_old'").error, /uses your recording/);
});

/** The engine of the Riso reels, and the job of its button on this video: run(answer) gives what went out. */
async function risoButton(t) {
  const v = await risoOfRecording(t);
  const { engineDir, risoWorkDir } = fakeEngine(v.work);
  fs.rmSync(path.join(paths.data, 'riso-engine', 'abcdef012345'), { recursive: true, force: true });
  fs.cpSync(engineDir, path.join(paths.data, 'riso-engine', 'abcdef012345'), { recursive: true });
  fs.writeFileSync(path.join(paths.data, 'riso-engine', 'active.json'), JSON.stringify({ sha12: 'abcdef012345' }));
  const episode = insertEpisode(v.db, { reelRel: 'riso-new', series: 's', number: 2, title: 't', manifestSha: 'y' });
  const step = insertStep(v.db, { episodeId: episode.id, kind: 'stills', status: 'queued', inputKey: 'n', engineSha: null });
  updateStep(v.db, step.id, { status: 'queued', resultJson: { contentId: v.contentId, versionId: v.versionId } });
  const reels = path.join(v.work, 'reels');
  fs.mkdirSync(reels);
  const settings = freeOnly(settingsFor(v.db));
  const run = (answer) => sentBy(t, () => risoFromContentJob({ stepId: step.id }, { db: v.db, secrets: KEYS, getSettings: () => settings, log: CTX.log, signal: null }, { _reelsRoot: reels, _risoWorkDir: risoWorkDir }), answer);
  return { ...v, reels, settings, run };
}

test('8. the video changed after the Riso button was pressed: no AI is asked about the old edit', async (t) => {
  const v = await risoButton(t);
  newVersion(v, (pkg) => ({ ...pkg, cover: { text: 'Another cover' } }));
  refused(await v.run(), 'conflict');
});

test('8. a Riso reel of his recording from an older app is not drawn again by an AI: its folder still holds what it held then', async (t) => {
  const v = await risoButton(t);
  const slug = 'riso-old-one';
  const line = 'mera secret bhaav kisi ko mat batana';
  const draft = writeDraft(v.reels, { slug, series: 's', number: 3, title: 't', contentId: v.contentId, versionId: v.versionId }, { lines: [{ n: 1, text: line, sentences: [line] }], units: [{ id: 'u1', lines: [1], text: line }] });
  const reel = publishDraft(v.reels, draft, slug);
  fs.mkdirSync(path.join(reel, 'card'));
  fs.writeFileSync(path.join(reel, 'card', 'card.json'), '{}');
  const stageDir = path.join(v.work, 'stage');
  fs.mkdirSync(stageDir);
  const timeline = { ...timelineOf([line], 0.5), source: 'voice' };
  fs.writeFileSync(path.join(stageDir, 'timeline.json'), JSON.stringify(timeline));
  const episode = insertEpisode(v.db, { reelRel: slug, series: 's', number: 3, title: 't', manifestSha: 'z' });
  const pick = insertStep(v.db, { episodeId: episode.id, kind: 'pick', status: 'accepted', inputKey: 'p', engineSha: null });
  updateStep(v.db, pick.id, { status: 'accepted', resultJson: { voiceDir: 'vo_v1' } });
  const step = insertStep(v.db, { episodeId: episode.id, kind: 'timeline', status: 'queued', parentId: pick.id, inputKey: 't', engineSha: 'abcdef012345' });
  let drawn = false;
  const built = { timelineJson: timeline, mouthText: '{}', readcheck: { ok: true, total: 1, lines: [] }, engineSha: 'abcdef012345', voiceDir: 'vo_v1' };
  const { sent } = await sentBy(t, () => risoTimelineJob({ stepId: step.id }, { db: v.db, secrets: KEYS, getSettings: () => v.settings, log: CTX.log }, {
    _reelsRoot: v.reels, _fakeBuild: async ({ onTimeline }) => { drawn = true; await onTimeline(stageDir); return built; },
  }));
  assert.ok(drawn, 'the drawing was reached');
  assert.deepEqual(sent, []);
});

/* 9. Jobs that waited since an older app */

test('9. a waiting job about his recording that does not say which edit it is about sends nothing', async (t) => {
  for (const [type, more, code] of [['content.storyboard', {}, 'conflict'], ['content.edit_chat', { text: WISH }, 'conflict'], ['content.edit_propose', { request: WISH, attempt: 1 }, 'suggest_stale']]) {
    const v = await edited(t, 'google', 'google');
    if (type === 'content.edit_propose') withSuggestions(v);
    refused(await job(t, v, type, more), code);
  }
});

/* 10. Found by our own review of the fixes for 1 to 9: what he left out or marked "do not use" */
const mark = (v, id, ranges) => v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.exclude', json(?)) WHERE id = ?", JSON.stringify(ranges), id);
const SECRET = /secret|bhaav|batana/i;
/** The sentence about the secret is left out in his edit. */
const withoutSecret = (v) => newVersion(v, (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, by: 'lines', lines: pkg.takePlan.lines.map((l) => (SECRET.test(l.text) ? { ...l, status: 'dropped', decision: 'drop' } : l)) } }));
/** His words went to Google, and none of the marked ones. */
const sentWithoutSecret = ({ sent }) => {
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  for (const { body } of sent) assert.match(body, /invoice/);
  for (const { body } of sent) assert.doesNotMatch(body, SECRET);
};

for (const [what, ranges] of [['a whole take he left out', [{ from: 0, to: 86_400 }]], ['a part he marked "do not use"', [{ from: 0, to: 3.2 }]]]) {
  test(`10. ${what} is not in the question about the first edit`, async (t) => {
    const v = video('google', 'google');
    v.settings = freeOnly(v.settings);
    mark(v, v.ids[1], ranges);
    sentWithoutSecret(await job(t, v, 'editor.first-edit', { ai: true }));
  });

  test(`10. ${what} is not in the question about the spelling`, async (t) => {
    const v = video('google', 'google');
    v.settings = freeOnly(v.settings);
    mark(v, v.ids[1], ranges);
    sentWithoutSecret(await job(t, v, 'takes.transcribe'));
  });
}

test('10. he marks a part "do not use" while the first model is busy: no backup model gets the words', async (t) => {
  const v = video('google', 'google');
  v.settings = freeOnly(v.settings);
  const { sent } = await job(t, v, 'editor.first-edit', { ai: true }, v.settings, (n) => { if (n === 1) mark(v, v.ids[1], [{ from: 0, to: 3.2 }]); return busy(); });
  assert.equal(sent.length, 1);
});

test('10. he marks a part "do not use" while the AI is asked for his Riso reel: nothing more is asked with the old text', async (t) => {
  const v = await risoButton(t);
  const { sent } = await v.run((n) => { if (n === 1) mark(v, v.ids[1], [{ from: 0, to: 3.2 }]); return busy(); });
  assert.equal(sent.length, 1);
});

test('10. the older engine (point by point) asks no AI about his recording and keeps what he left out', async (t) => {
  const v = await edited(t, 'google', 'google');
  v.settings = { ...freeOnly(v.settings), aiEdit: { ...v.settings.aiEdit, engine: 'points' } };
  withoutSecret(v);
  const { sent, error } = await job(t, v, 'takes.plan');
  assert.deepEqual([sent, error], [[], null]);
  const chat = await job(t, v, 'content.edit_chat', { versionId: currentVersion(v.db, v.contentId).id, text: 'make it more fun please' });
  assert.equal(hostsOf(chat.sent).join(), GOOGLE);
  for (const { body } of chat.sent) assert.doesNotMatch(body, SECRET);
});

test('10. a recording that was planned point by point before: which sentences are left out is not known, so nothing is sent', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  newVersion(v, (pkg) => ({ ...pkg, takePlan: { madeAt: pkg.takePlan.madeAt, by: 'machine', points: pkg.scenes.map((s) => ({ sceneId: s.id, takeId: v.ids[0], start: 0, end: 3, score: 1, why: 'made up', added: [], drop: [], alternatives: [] })) } }));
  const versionId = currentVersion(v.db, v.contentId).id;
  assert.equal((await pressAsk(v)).status, 202);
  refused(await queued(t, v, 'content.edit_propose'), 'words_unsure');
  const settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, proposals: false } };
  refused(await job(t, v, 'content.edit_chat', { versionId, text: 'make it more fun please' }, settings), 'words_unsure');
  assert.deepEqual((await job(t, v, 'content.storyboard', { versionId }, settings)).sent, []);
});

test('10. no search for stock clips is made of his recording: not by the job, not by the button, not by the box that opens filled in', async (t) => {
  const v = await edited(t, 'google', 'google');
  for (const open of [() => v, () => { otherOrigin(v); return v; }]) {
    open();
    const { package: pkg } = currentVersion(v.db, v.contentId);
    assert.ok(pkg.scenes.some((s) => s.role === 'hook' && !s.broll && s.visual.type !== 'media'), 'there is a point to search for');
    const { sent, error } = await stockJob(t, v);
    assert.deepEqual(sent, []);
    assert.match(error?.message ?? '', /made of your recording/);
    const pressed = await stockRoute(v, 'POST', 'clips/auto').catch((err) => err);
    assert.match(pressed.message ?? '', /made of your recording/);
    const { scenes } = (await stockRoute(v, 'GET', 'presenter')).data;
    assert.ok(scenes.length > 0);
    assert.deepEqual(scenes.map((s) => s.suggestedQuery), scenes.map(() => ''));
  }
  assert.equal(v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.stock_autopick'").n, 0);
});

test('10. "simple rules" said while a "do not use" mark is on its way stays', async () => {
  const v = video('google', 'google');
  const router = createRouter();
  registerTakes(router, { db: v.db, secrets: KEYS, getSettings: () => v.settings });
  const { handler, params } = router.match('PUT', `/api/assets/${v.ids[0]}/exclude`);
  const slow = Readable.from((async function* body() { keepReader(v.db, v.contentId, 'rules'); yield Buffer.from(JSON.stringify({ ranges: [{ from: 0, to: 1 }] })); })());
  await handler(slow, { writeHead: () => {}, end: () => {} }, params, new URL('http://127.0.0.1/'));
  assert.deepEqual(kept(v), ['rules', 'rules']);
  assert.equal(parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', v.ids[0]).meta_json).exclude.length, 1);
});
