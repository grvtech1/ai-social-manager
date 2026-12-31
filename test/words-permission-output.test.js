// The fourth review of the words permission (Dec 2026): what a question really holds, written out line by line. The numbers are those of the review:
// 1 a "do not use" mark on either clock of the words, 6 a sentence of the script he left out, 7 captions nobody said. "stays" are the things that
// worked before and must go on. Fake network, made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE, busy, call, edited, freeOnly, hostsOf, newVersion, page, pressed, reply, stockJob, stockRoute, withSuggestions } from './words-permission-helpers.js';
import { TAKE_ID } from './edit-propose-fixture.js';
import { jobFixture } from './edit-propose-job-helpers.js';
import { settingsFor } from './helpers.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { keptScript } from '../src/content/said-words.js';
import { currentVersion } from '../src/content/store.js';
import { parseJson } from '../src/core/util.js';

const PROPOSE = 'content.edit_propose';
const setMeta = (v, id, path, value) => v.db.run('UPDATE assets SET meta_json = json_set(meta_json, ?, json(?)) WHERE id = ?', path, JSON.stringify(value), id);
const metaOf = (v, id) => parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json);
/** The lines of a request that begin with POINT, LINE, TAKE, W<n> or C<n>: everything of his that is in it. */
const holds = (body) => JSON.parse(body).messages.at(-1).content.split('\n').filter((l) => /^(POINT|LINE|TAKE|[WC]\d+) /.test(l));
const only = (rows, kind) => rows.filter((l) => l.startsWith(kind));

/* 1. A mark on the exact times, whichever clock the video is cut on */

const FROM_A = {
  points: ['POINT p1 (sceneIndex 0, hook, shows face, spoken in t1 from 0.4 to 3.1 s): aaj dukaan ke ek kaam ki baat.', 'POINT p2 (sceneIndex 1, explanation, shows face, spoken in t1 from 4.2 to 6.9 s): dukaan ka invoice printer se nikalta hai.'],
  lines: ['LINE l1 (p1, kept): aaj dukaan ke ek kaam ki baat.', 'LINE l2 (p2, kept): dukaan ka invoice printer se nikalta hai.'],
  words: ['TAKE t1: 14 words, 14 listed (W number, word, seconds)', 'W0 aaj 0.4-0.7', 'W1 dukaan 0.8-1.1', 'W2 ke 1.2-1.5', 'W3 ek 1.6-1.9', 'W4 kaam 2-2.3', 'W5 ki 2.4-2.7', 'W6 baat. 2.8-3.1',
    'W7 dukaan 4.2-4.5', 'W8 ka 4.6-4.9', 'W9 invoice 5-5.3', 'W10 printer 5.4-5.7', 'W11 se 5.8-6.1', 'W12 nikalta 6.2-6.5', 'W13 hai. 6.6-6.9'],
  cues: ['C0 0.4-3.1 s: aaj dukaan ke ek kaam ki baat.', 'C1 4.2-6.9 s: dukaan ka invoice printer se nikalta hai.'],
};
const POINT_B = 'POINT p3 (sceneIndex 2, takeaway, shows face, spoken in t2 from 0.4 to 7.3 s):';
const SECOND_HALF = ['W7 dukaan 4.2-4.5', 'W8 mein 4.6-4.9', 'W9 grahak 5-5.3', 'W10 ko 5.4-5.7', 'W11 paisa 5.8-6.1', 'W12 wapas 6.2-6.5', 'W13 turant 6.6-6.9', 'W14 milta. 7-7.3'];
const LAST = 'dukaan mein grahak ko paisa wapas turant milta.';

/** B says it 0.9 s later on the exact times, with these parts marked by the page's own request; `exact`: the switch "exact times" of the captions. */
async function shifted(t, { exact, ranges, told = 'google' }) {
  const v = withSuggestions(await edited(t, 'google', told));
  settingsFor(v.db, { production: { captions: { alignedTimes: exact } } });
  const { words } = metaOf(v, v.ids[1]).transcript;
  setMeta(v, v.ids[1], '$.transcriptAligned', words.map((w) => ({ s: Math.round((w.start + 0.9) * 1000) / 1000, e: Math.round((w.end + 0.9) * 1000) / 1000 })));
  assert.equal((await call(v, 'PUT', `/api/assets/${v.ids[1]}/exclude`, { ranges })).status, 200);
  return v;
}
/** Every request of one press holds exactly these lines, the first one and each try after it. */
function holdsJust(sent, { points, lines, words, cues }) {
  assert.ok(sent.length > 1, 'the press asks once and tries again');
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
  for (const { body } of sent) assert.deepEqual(holds(body), [...points, ...lines, ...words, ...cues]);
}

for (const exact of [false, true]) {
  const how = `exact times ${exact ? 'on' : 'off'}`;
  for (const [what, ranges] of [['on the exact times', [{ from: 1.25, to: 12.3 }]], ['from its start', [{ from: 0, to: 12.3 }]]]) {
    test(`1. ${how}: a take marked whole ${what} is in no part of the question, and needs no yes`, async (t) => {
      const v = await shifted(t, { exact, ranges, told: 'rules' });
      assert.deepEqual((await page(v, PROPOSE)).files.map((f) => f.id), [v.ids[0]]);
      const { sent } = await pressed(t, v, PROPOSE, { answer: busy });
      holdsJust(sent, { points: [...FROM_A.points, `${POINT_B} `], lines: [...FROM_A.lines, 'LINE l3 (p3, kept): ', 'LINE l4 (p3, kept): '], words: [...FROM_A.words, 'TAKE t2: 15 words, 0 listed (W number, word, seconds)'], cues: FROM_A.cues });
      for (const { body } of sent) assert.doesNotMatch(body, /mera|secret|grahak|turant/);
    });
  }
  test(`1. ${how}: of a sentence marked in part only the rest is told, each word with its own number`, async (t) => {
    const v = await shifted(t, { exact, ranges: [{ from: 1.68, to: 1.85 }] });
    const { sent } = await pressed(t, v, PROPOSE, { answer: busy });
    holdsJust(sent, {
      points: [...FROM_A.points, `${POINT_B} mat batana. ${LAST}`],
      lines: [...FROM_A.lines, 'LINE l3 (p3, kept): mat batana.', `LINE l4 (p3, kept): ${LAST}`],
      words: [...FROM_A.words, 'TAKE t2: 15 words, 10 listed (W number, word, seconds)', 'W5 mat 2.4-2.7', 'W6 batana. 2.8-3.1', ...SECOND_HALF],
      cues: [...FROM_A.cues, `C3 4.2-7.3 s: ${LAST}`],
    });
  });
  test(`stays, ${how}: with nothing marked, both takes are told whole`, async (t) => {
    const v = await shifted(t, { exact, ranges: [] });
    const { sent } = await pressed(t, v, PROPOSE, { answer: busy });
    holdsJust(sent, {
      points: [...FROM_A.points, `${POINT_B} mera secret bhaav kisi ko mat batana. ${LAST}`],
      lines: [...FROM_A.lines, 'LINE l3 (p3, kept): mera secret bhaav kisi ko mat batana.', `LINE l4 (p3, kept): ${LAST}`],
      words: [...FROM_A.words, 'TAKE t2: 15 words, 15 listed (W number, word, seconds)', 'W0 mera 0.4-0.7', 'W1 secret 0.8-1.1', 'W2 bhaav 1.2-1.5', 'W3 kisi 1.6-1.9', 'W4 ko 2-2.3', 'W5 mat 2.4-2.7', 'W6 batana. 2.8-3.1', ...SECOND_HALF],
      cues: [...FROM_A.cues, 'C2 0.4-3.1 s: mera secret bhaav kisi ko mat batana.', `C3 4.2-7.3 s: ${LAST}`],
    });
  });
}

test('1. exact times that do not belong to these words, and a mark: not sure which words it means, so nothing is sent', async (t) => {
  const v = await shifted(t, { exact: false, ranges: [{ from: 1.68, to: 1.85 }] });
  setMeta(v, v.ids[1], '$.transcriptAligned', [{ s: 1, e: 2 }]);
  const { sent, error } = await pressed(t, v, PROPOSE, { answer: busy });
  assert.deepEqual([sent, error?.code], [[], 'words_unsure']);
});

/* 6. A sentence of the script that he left out */

const GONE = 'gupt daam pachaas.';
const STAYS = 'Dukaan ka invoice milega.';
/** A video from a script with a filmed take; its first point says two sentences, and he leaves out the first in the editor. `visual`, `title`, `narration`: of that point. */
function twoSentences({ drop = true, visual = null, title = null, narration = null } = {}) {
  const f = jobFixture({ patch: (pkg) => ({
    ...pkg, ...(title ? { topic: { ...pkg.topic, title } } : {}),
    scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, narration: `${GONE} ${STAYS}`, visual: visual ?? { type: 'title', headline: 'Shop' } })),
    takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.sceneId === 'hook' ? { ...l, text: l.id === 'hook:1' ? GONE : STAYS } : l)) },
  }) });
  const v = { ...f, settings: freeOnly(settingsFor(f.db)) };
  if (drop) commandEditorDraft(v.db, v.contentId, getEditorDraft(v.db, v.contentId).rev, { type: 'line.decision', lineId: 'hook:1', decision: 'drop' });
  const { package: pkg } = getEditorDraft(v.db, v.contentId).project;
  newVersion(v, () => (narration ? { ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, narration })) } : pkg));
  setMeta(v, TAKE_ID, '$.toldReader', 'google');
  return v;
}
const firstPoint = async (t, v) => {
  v.db.run('DELETE FROM edit_drafts WHERE content_id = ?', v.contentId); // the draft begins again from the newest version
  const { sent } = await pressed(t, v, PROPOSE, { answer: () => reply({ reply: 'ok', items: [] }) });
  assert.deepEqual([sent.length, sent[0].host], [1, GOOGLE]);
  return only(holds(sent[0].body), 'POINT p1 ')[0].split('): ')[1];
};
/** The search words of the first point: as the box opens, and as the app sends them by itself. */
async function searches(t, v) {
  const [{ suggestedQuery }] = (await stockRoute(v, 'GET', 'presenter')).data.scenes;
  const { sent } = await stockJob(t, v);
  return [suggestedQuery, sent.find((s) => s.host === 'api.pexels.com')?.query];
}

test('6. Ask: the point holds only the sentence that stays, and so does the whole request', async (t) => {
  const v = twoSentences();
  v.db.run('DELETE FROM edit_drafts WHERE content_id = ?', v.contentId);
  const { sent } = await pressed(t, v, PROPOSE, { answer: () => reply({ reply: 'ok', items: [] }) });
  assert.equal(sent.length, 1);
  const rows = holds(sent[0].body);
  assert.equal(only(rows, 'POINT p1 ')[0].split('): ')[1], STAYS);
  assert.deepEqual(only(rows, 'LINE ').slice(0, 2), [`LINE l2 (p1, kept): ${STAYS}`, 'LINE l3 (p2, kept): Line 1 of point 2.']);
  assert.doesNotMatch(sent[0].body, /gupt|daam|pachaas/);
});

test('6. Ask: a script written anew is told as it is; one that still says the sentence he left out is not', async (t) => {
  assert.equal(await firstPoint(t, twoSentences({ narration: 'Aaj ek naya sawaal hai. Dukaan ka invoice kab milega?' })), 'Aaj ek naya sawaal hai. Dukaan ka invoice kab milega?');
  assert.equal(await firstPoint(t, twoSentences({ narration: `Suno: ${GONE} ${STAYS}` })), '');
});

test('stays: with both sentences in, the point and the search hold both', async (t) => {
  const v = twoSentences({ drop: false });
  assert.deepEqual(await searches(t, v), ['shop gupt daam token', 'shop gupt daam token']);
  assert.equal(await firstPoint(t, v), `${GONE} ${STAYS}`);
});

const BULLETS = { type: 'bullets', heading: 'Gupt daam', items: ['Shop', 'Daam pachaas'] };
const FLOW = { type: 'flow', heading: 'Shop', steps: ['Gupt daam pachaas', 'Billing'] };
for (const [what, options, words] of [
  ['a heading that is that sentence', { visual: { type: 'title', headline: GONE } }, 'dukaan invoice milega. token'],
  ['the same in other letters and marks', { visual: { type: 'title', headline: 'GUPT DAAM: Pachaas!' } }, 'dukaan invoice milega. token'],
  ['a heading of its own', {}, 'shop dukaan invoice token'],
  ['a heading of what stays', { visual: { type: 'title', headline: 'Dukaan ka invoice' } }, 'dukaan invoice milega. token'],
  ['a list with parts of it', { visual: BULLETS }, 'shop dukaan invoice token'],
  ['steps with it', { visual: FLOW }, 'shop billing dukaan token'],
  ['a label with it', { visual: { type: 'stat', value: '1', label: 'gupt daam' } }, 'dukaan invoice milega. token'],
  ['a name of the video with it', { title: 'Gupt daam pachaas' }, 'shop dukaan invoice'],
  // The fifth review, 4: a piece of it inside a longer text.
  ['a longer heading that begins with a piece of it', { visual: { type: 'title', headline: 'Gupt daam explained' } }, 'dukaan invoice milega. token'],
  ['a longer heading that ends with a piece of it', { visual: { type: 'title', headline: 'Offer: gupt daam' } }, 'dukaan invoice milega. token'],
  ['a piece of it with a small word between', { visual: { type: 'title', headline: 'Gupt ka daam list' } }, 'dukaan invoice milega. token'],
  ['a list item with a piece of it', { visual: { type: 'bullets', heading: 'Shop', items: ['Naya daam pachaas offer', 'Billing'] } }, 'shop billing dukaan token'],
  ['two texts that say a piece of it only together', { visual: { type: 'bullets', heading: 'Naya gupt', items: ['Daam list'] } }, 'dukaan invoice milega. token'],
  ['a label with a piece of it', { visual: { type: 'stat', value: '1', label: 'Aaj ka gupt daam' } }, 'dukaan invoice milega. token'],
  ['a longer name of the video with a piece of it', { title: 'Gupt daam explained' }, 'shop dukaan invoice'],
  ['a safe heading', { visual: { type: 'title', headline: 'Billing overview' } }, 'billing overview dukaan token'],
  ['a heading with one word of it', { visual: { type: 'title', headline: 'Daam list' } }, 'daam list dukaan token'],
  ['a longer heading of what stays', { visual: { type: 'title', headline: 'Dukaan ka invoice today' } }, 'dukaan invoice today token'],
]) {
  test(`6. Pexels, ${what}: the search never holds what he left out`, async (t) => {
    assert.deepEqual(await searches(t, twoSentences(options)), [words, words]);
  });
}

test('fifth 4. words that a kept sentence says too are no piece of the lost one; small words alone are none either', () => {
  const line = (id, text, whole) => ({ id, sceneId: 's', text, whole });
  const kept = [line('b', 'Dukaan ka invoice milega aur phir bill', true)];
  const lost = line('a', 'Dukaan ka invoice gupt daam par hai aur phir', false);
  const { isGone } = keptScript({ scenes: [{ id: 's', narration: `${lost.text} ${kept[0].text}` }], takePlan: { lines: [lost, ...kept] } }, [lost, ...kept]);
  for (const text of ['Dukaan ka invoice list', 'Kya hai aur kab', 'Gupt list']) assert.equal(isGone(text), false, text);
  for (const text of ['Invoice gupt list', 'Naya gupt daam', 'Offer: GUPT, daam!']) assert.equal(isGone(text), true, text);
});

/* 7. A caption is told only when its words were said */

const cuesOf = (...texts) => (pkg) => ({ ...pkg, editSettings: { ...pkg.editSettings, captions: { cues: texts.map((text, i) => ({ id: `c${i}`, start: i, end: i + 1, text })) } } });
const told = (sent) => only(holds(sent[0].body), 'C').map((l) => l.replace(/^(C\d+) \S+ s: /, '$1 '));

test('7. letters and numbers the app cannot read are never taken for words he said, alone or beside one he did say', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  newVersion(v, cuesOf('dukaan', '秘密', 'dukaan 秘密', '秘密 dukaan', 'dukaan секрет', 'dukaan ５０', 'dukaan ½', '…', '!!', 'gupt daam', 'dukaan ka invoice'));
  const { sent } = await pressed(t, v, PROPOSE, { answer: busy });
  for (const { body } of sent) assert.deepEqual(told([{ body }]), ['C0 dukaan', 'C10 dukaan ka invoice']);
});

test('stays: Hinglish, Hindi letters, marks and numbers that he said are told as they stand in the caption', async (t) => {
  const v = withSuggestions(await edited(t, 'google', 'google'));
  ['दुकान', 'का', 'daam', '1,999', 'aur', '2.5', 'café'].forEach((text, i) => setMeta(v, v.ids[0], `$.transcript.words[${7 + i}].text`, text));
  const texts = ['Dukaan!', '“AAJ dukaan ke”', 'दुकान का', 'daam: 1,999 aur 2.5', 'aaj dukaan 😀', 'café', 'cafe'];
  newVersion(v, cuesOf(...texts));
  const { sent } = await pressed(t, v, PROPOSE, { answer: busy });
  assert.deepEqual(told(sent), texts.slice(0, 6).map((text, i) => `C${i} ${text}`));
  assert.equal(currentVersion(v.db, v.contentId).package.editSettings.captions.cues.length, texts.length);
});
