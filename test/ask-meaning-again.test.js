// "Make a short version" asks the free AI again, down to the request that leaves the laptop: neither this question's own memory nor the memory of
// the AI door (src/ai/llm.js) may answer in its place. No network: fetch is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { askMeaning } from '../src/edit/ask-meaning.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearModelCache } from '../src/ai/models.js';
import { json, fakeSecrets } from './ai-leg-helpers.js';

const MODEL = 'gemini-4-hydrogen';
const lines = ['nal tapakta hai', 'washer badal do', 'paani bach gaya'].map((text, i) => ({ takeId: 'a', text: `${text}.`, start: i * 3, end: i * 3 + 2, firstWord: i * 3, lastWord: i * 3 + 2 }));
const said = (short, ids = ['s1', 's2', 's3']) => ({ sentences: ids.map((id) => ({ id, use: true, why_not: null, same_as: null, short })) });

/** The free AI answers these in turn; what askMeaning gives for each further option, and how many requests left. */
async function answers(t, list, ...options) {
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async (_url, opts = {}) => {
    if (!opts.body) return json(200, { models: [{ name: `models/${MODEL}`, supportedGenerationMethods: ['generateContent'] }] });
    sent += 1;
    return json(200, { model: MODEL, choices: [{ message: { content: JSON.stringify(list[Math.min(sent, list.length) - 1]) }, finish_reason: 'stop' }], usage: {} });
  });
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: true, fallbackModels: { gemini: MODEL } } });
  const out = [];
  for (const more of options) out.push(await askMeaning({ db, secrets: fakeSecrets(['gemini_api_key']), settings, lines, groups: [], ...more }));
  return { out, sent };
}
test.beforeEach(() => { resetAllCircuits(); clearModelCache(); });

test('after an answer that names a sentence twice, his press reaches the AI and the good answer is used and kept', async (t) => {
  const { out, sent } = await answers(t, [said(true, ['s1', 's1', 's3']), said(true)], {}, {}, { again: true }, {});
  assert.deepEqual(out.map((a) => a?.length ?? null), [null, null, 3, 3]);
  assert.equal(sent, 2);
});

test('an answer that gave no short version is asked for anew; when nothing better comes, the one before it stays', async (t) => {
  const { out, sent } = await answers(t, [said(false), said(true), said(true, ['s1', 's1', 's3'])], {}, { again: true }, { again: true, anew: true }, { again: true, anew: true }, {});
  assert.deepEqual(out.map((a) => a?.[0].short ?? null), [false, false, true, true, true]);
  assert.equal(sent, 3);
});
