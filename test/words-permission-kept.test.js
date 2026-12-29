// What the words permission must not take away: a yes that stands still reaches Google, and a video made from a script alone works as before,
// also with jobs that waited since an older app. The ways his words went out are in words-permission-regressions.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { z } from 'zod';
import { GOOGLE, KEYS, SECOND, call, edited, freeOnly, hostsOf, job, kept, newVersion, queued, sentBy, stockJob, stockRoute, video, withSuggestions } from './words-permission-helpers.js';
import { HERE, filmed } from './heard-here-helpers.js';
import { paths } from '../src/config.js';
import { askOneLeg, structuredCall } from '../src/ai/llm.js';
import { queueVoiceRun } from '../src/cloud/voice-runs.js';
import { nothingLeftOut } from '../src/content/his-words.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { comparePlanFor } from '../src/jobs/compare-job.js';
import { paidTts } from '../src/media/tts.js';
import { insertEpisode, insertStep, updateStep } from '../src/riso/steps-store.js';
import { queueRisoVoiceRun } from '../src/riso/voice/launch.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { settingsFor } from './helpers.js';

const WISH = 'make the middle part more exciting';
const url = (v, rest) => `/api/content/${v.contentId}/${rest}`;
const busy = () => new Response('{"error":{"message":"busy"}}', { status: 503 });
const later = () => new Response(JSON.stringify([{ error: { code: 429, message: 'slow down', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.1s' }] } }]), { status: 429 });
const ask = (v, more = {}) => ({ db: v.db, secrets: KEYS, settings: freeOnly(v.settings), task: 'storyboard', system: 's', user: 'dukaan', schema: z.object({}), schemaName: 'made-up', contentId: v.contentId, ...more });

/** A video from a script alone: nothing of his was recorded. */
function scripted() {
  const v = filmed(HERE);
  v.contentId = createContentItem(v.db, { title: 'From a script', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' }).id;
  v.version = addVersion(v.db, v.contentId, packageFromIdea(getIdea('token-basics'), v.settings), { createdBy: 'owner' });
  v.settings = freeOnly(v.settings);
  return v;
}

test('one press on "Ask for changes" sends his words to Google alone, and keeps no yes for later', async (t) => {
  const v = withSuggestions(await edited(t, 'none', 'none'));
  const { reader, files } = (await call(v, 'GET', url(v, 'editor/proposal'))).data;
  assert.deepEqual([reader, [...files].sort()], ['google', [...v.ids].sort()]);
  assert.equal((await call(v, 'POST', url(v, 'editor/propose'), { request: WISH, reader, files })).status, 202);
  const { sent } = await queued(t, v, 'content.edit_propose');
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  assert.ok(sent.every((s) => /invoice printer/.test(s.body)));
  assert.deepEqual(kept(v), ['none', 'none']);
});

test('while his yes stands, a busy model\'s backup and the second try are still asked, at Google alone', async (t) => {
  const v = await edited(t, 'google', 'google');
  const backup = await sentBy(t, () => structuredCall(ask(v)), busy);
  assert.deepEqual([hostsOf(backup.sent), new Set(backup.sent.map((s) => JSON.parse(s.body).model)).size], [[GOOGLE], 2]);
  const again = await sentBy(t, () => structuredCall(ask(v, { user: 'dukaan 2' })), (n) => (n === 1 ? later() : null));
  assert.equal(again.sent.filter((s) => s.body === again.sent[0].body).length, 2, 'the same request twice');
});

test('the first edit goes on with the takes the page named; a yes from before needs no names', async (t) => {
  const v = video('none', 'none');
  const { takeIds } = (await call(v, 'GET', url(v, 'takes'))).data.firstEdit;
  const make = (body) => call(v, 'POST', url(v, 'editor/first/make'), { ai: true, reader: 'google', ...body });
  assert.equal((await make({ takeIds })).status, 202);
  assert.deepEqual(kept(v), ['google', 'google']);
  const { sent } = await queued(t, v, 'editor.first-edit');
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  const told = video('google', 'google');
  assert.equal((await call(told, 'POST', url(told, 'editor/first/make'), { ai: true, reader: 'google' })).status, 202);
});

test('the words put right in the job that found them keep his yes', async (t) => {
  const v = video('google', 'google');
  const { sent, error } = await job(t, v, 'takes.transcribe');
  assert.equal(error, null);
  assert.ok(sent.length > 0);
  assert.deepEqual([hostsOf(sent), kept(v)], [[GOOGLE], ['google', 'google']]);
});

test('not sure which words are left: the picture plan is still made, by the rules', async (t) => {
  const v = await edited(t, 'google', 'google');
  const at = SECOND.words.findIndex((w) => w.text === 'secret');
  const { id: versionId } = newVersion(v, (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, wordCuts: [{ takeId: v.ids[1], ranges: [{ firstWord: at + 1, lastWord: at + 1, from: 0.1, to: 0.2 }] }] } }));
  const { sent, error, result } = await job(t, v, 'content.storyboard', { versionId });
  assert.deepEqual([sent, error], [[], null]);
  assert.ok(result.versionNo > 0);
});

test('a video from a script alone: jobs that waited since an older app still ask the AI', async (t) => {
  for (const [type, more] of [['content.storyboard', {}], ['content.edit_chat', { text: WISH }], ['content.edit_propose', { request: WISH, attempt: 1 }]]) {
    const v = scripted();
    if (type === 'content.edit_propose') withSuggestions(v);
    assert.ok((await job(t, v, type, more)).sent.length > 0, type);
  }
});

test('a video from a script alone: any AI he set may answer, a compare may run, and an AI voice may read it', async (t) => {
  const v = scripted();
  const { sent } = await sentBy(t, () => askOneLeg('openrouter', ask(v, { task: 'scene', privacyClass: 'private' })));
  assert.deepEqual(hostsOf(sent), ['openrouter.ai']);
  const { sent: all } = await sentBy(t, () => structuredCall(ask(v)), busy);
  assert.deepEqual(hostsOf(all).sort(), [GOOGLE, 'openrouter.ai']);
  assert.equal(comparePlanFor({ db: v.db, secrets: KEYS, settings: v.settings, task: 'script', contentId: v.contentId }).canRun, true);
  const speech = await sentBy(t, () => paidTts({ provider: 'openai', jobs: [{ sceneId: 's1', text: 'script', raw: path.join(paths.data, 'x.wav') }], voice: { openaiModel: 'm', openaiVoice: 'v' }, db: v.db, secrets: KEYS, settings: v.settings, contentId: v.contentId, _pricing: { openai_tts: { perMillionChars: 0 } } }));
  assert.deepEqual(hostsOf(speech.sent), ['api.openai.com']);
  const kaggle = { has: (n) => n === 'kaggle_api_token', get: async () => 'made-up' };
  assert.ok(queueVoiceRun(v.db, v.settings, kaggle, { contentId: v.contentId, versionId: currentVersion(v.db, v.contentId).id, refAssetId: null, engine: 'voxcpm2' }).runId);
  const riso = settingsFor(v.db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const episode = insertEpisode(v.db, { reelRel: 'riso-script', series: 's', number: 1, title: 't', manifestSha: 'x' });
  const step = insertStep(v.db, { episodeId: episode.id, kind: 'stills', status: 'done', inputKey: 'k', engineSha: null });
  updateStep(v.db, step.id, { status: 'done', resultJson: { contentId: v.contentId, versionId: v.version.id } });
  assert.ok(queueRisoVoiceRun(v.db, riso, kaggle, { episodeId: episode.id, units: [{ id: 'u01', text: 'script' }] }).runId);
});

test('an AI may compare the takes of a script (the older engine) until he takes something out, also of a take the edit no longer uses', () => {
  const v = video('google', 'google');
  const plan = { points: [{ sceneId: 'hook', takeId: v.ids[0], start: 0, end: 3, drop: [{ start: 1, end: 2, text: 'made up' }] }] };
  const may = (more) => nothingLeftOut(v.db, v.contentId, { takePlan: more && { ...plan, ...more } });
  assert.equal(may(undefined), true, 'not planned yet');
  assert.equal(may({}), true, 'what the review of the AI dropped is no choice of his');
  assert.equal(may({ wordCuts: [{ takeId: v.ids[1], ranges: [{ firstWord: 0, lastWord: 1, from: 0, to: 1 }] }] }), false);
  assert.equal(may({ takeExcludes: [{ takeId: v.ids[1], ranges: [{ from: 0, to: 1 }] }] }), false);
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.exclude', json('[{\"from\":0,\"to\":1}]')) WHERE id = ?", v.ids[1]);
  assert.equal(may({}), false, 'a part he marked "do not use"');
});

test('a video from a script alone still gets its stock clips by itself, and the search box opens filled in', async (t) => {
  const v = scripted();
  const { sent, error } = await stockJob(t, v);
  assert.equal(error, null);
  assert.ok(sent.length > 0);
  assert.deepEqual(hostsOf(sent), ['api.pexels.com']);
  assert.ok((await stockRoute(v, 'GET', 'presenter')).data.scenes.every((s) => s.suggestedQuery));
  assert.ok((await stockRoute(v, 'POST', 'clips/auto')).data);
});
