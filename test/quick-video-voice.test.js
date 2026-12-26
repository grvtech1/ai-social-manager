// The quick video asks about the voice of THIS video before anything is queued (the job looks at the same one): a paid voice is refused at the press, not
// after the wait, and the answer the screen reads says beforehand whether it can be made. Nothing is made here; no network.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { createRouter } from '../src/web/http.js';
import { callRoute, planVideo } from './plan-hold-helpers.js';

const ask = (v, method) => {
  const router = createRouter();
  registerStoryboard(router, { db: v.db, secrets: { has: () => false, get: async () => null }, getSettings: () => v.settings });
  return callRoute(router, method, `/api/content/${v.id}/preview`, method === 'POST' ? {} : undefined);
};
const jobs = (v) => v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.preview'").n;

test('a paid voice of this video is refused at the press, though Settings has a free one', async () => {
  const v = planVideo({ name: 'quick-paid', fullAi: true, voice: { engine: 'elevenlabs' } });
  assert.notEqual(v.settings.production.voice.provider, 'elevenlabs');
  assert.equal((await ask(v, 'GET')).data.allowed, false);
  const { status, error } = await ask(v, 'POST');
  assert.equal(status, 409);
  assert.match(error.message, /pay for the voice again/);
  assert.equal(jobs(v), 0);
});

test('a free voice of this video is taken, though Settings has a paid one, and one is made at a time', async () => {
  const v = planVideo({ name: 'quick-free', fullAi: true, voice: { engine: 'kokoro' }, settingsPatch: { production: { voice: { provider: 'elevenlabs' } } } });
  assert.deepEqual((await ask(v, 'GET')).data, { allowed: true, preview: null, job: null });
  assert.equal((await ask(v, 'POST')).status, 202);
  await ask(v, 'POST');
  assert.equal(jobs(v), 1);
  assert.equal((await ask(v, 'GET')).data.job.status, 'queued');
});
