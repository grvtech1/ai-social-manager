// GET /api/content/:id/takes for a video made from his files: which of them have no words and why, and where the sound and the
// words would go when he presses "Find my words". Made-up files only; nothing is heard and nothing is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { HERE, NO_KEYS, addFile, filmed } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';

const WORDS = { source: 'faster-whisper-cpu-int8', method: 'asr', clock: 'file', words: take('t', ['dukaan ka invoice printer se nikalta hai']).words };
const keys = (...names) => ({ has: (name) => names.includes(name), get: async () => null });

async function read(v, secrets = NO_KEYS) {
  const router = createRouter();
  registerTakes(router, { db: v.db, secrets, getSettings: () => v.settings });
  const url = new URL(`/api/content/${v.contentId}/takes`, 'http://127.0.0.1');
  const { handler, params } = router.match('GET', url.pathname);
  let body;
  await handler({}, { writeHead() {}, end(text) { body = JSON.parse(text); } }, params, url);
  return body.data;
}

test('a file without words is named with its reason; one he left out is not', async () => {
  const v = filmed();
  addFile(v, 'a.mp4', { transcript: WORDS });
  const b = addFile(v, 'b.mp4', { notHeard: { why: 'late', at: '2026-12-28T10:00:00.000Z' } });
  addFile(v, 'c.mp4', { exclude: [{ from: 0, to: 65 }] });
  assert.deepEqual((await read(v)).withoutWords, { files: 2, without: [{ id: b, name: 'b.mp4', why: 'Finding its words took too long.' }] });
});

test('every file has words: nothing to name', async () => {
  const v = filmed();
  addFile(v, 'a.mp4', { transcript: WORDS });
  assert.equal((await read(v)).withoutWords, null);
});

test('who reads the words: Google with a free key, the AI here, or nobody when the edit is one take as it is', async () => {
  const reader = async (settings, secrets, firstEdit = 'all') => (await read(filmed(settings, firstEdit), secrets)).reader;
  assert.equal(await reader(HERE, keys('gemini_api_key')), 'google');
  assert.equal(await reader(HERE, NO_KEYS), 'none');
  assert.equal(await reader({ ...HERE, aiEdit: { ai: 'local' } }, NO_KEYS), 'here');
  assert.equal(await reader({ ...HERE, aiEdit: { firstEdit: 'newest' } }, keys('gemini_api_key'), null), 'none', 'no AI is asked for one take as it is');
});

test('Kaggle is said only when the account that hears takes is there', async () => {
  const on = { cloud: { enabled: true, kaggle: { username: 'made-up' } }, production: { timing: { method: 'whisper' } } };
  assert.equal((await read(filmed(on), NO_KEYS)).kaggle, false);
  assert.equal((await read(filmed(on), keys('kaggle_api_token'))).kaggle, true);
  assert.equal((await read(filmed({ ...on, ...HERE }), keys('kaggle_api_token'))).kaggle, false, 'hearing on this laptop is chosen');
});

test('a video with a script answers as before', async () => {
  const v = filmed();
  const pkg = currentVersion(v.db, v.contentId).package;
  addVersion(v.db, v.contentId, { ...pkg, generation: { ...pkg.generation, provider: 'template' } }, { createdBy: 'owner', note: 'a script', actor: 'owner' });
  addFile(v, 'a.mp4');
  const got = await read(v);
  assert.deepEqual(['withoutWords' in got, 'reader' in got], [false, false]);
});
