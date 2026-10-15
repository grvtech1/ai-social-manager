// AI Edit chat: a change in his words made as a new version — simple requests without any AI, others
// through the AI Edit model (a fake one here) whose operations are checked like storyboard choices;
// his request is kept as a decision the next storyboard learns from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { chatChange } from '../src/content/edit-chat.js';
import { nowIso } from '../src/core/util.js';

const REPORT = 'On July 18, during an automated test, Claude submitted a tip to a police website. Anthropic told police on October 8, more than two months later.';

function setup() {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  db.run('INSERT INTO evidence (id, url, publisher, title, excerpt, retrieved_at) VALUES (?, ?, ?, ?, ?, ?)', 'ev1', 'https://example.com/r', 'Anthropic report', 'Report', REPORT, nowIso());
  const item = createContentItem(db, { title: 'Chat', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const lines = ['Claude ne police ko fake tip bhej di, aur kisi ko pata nahi chala.', 'Anthropic ne police ko October 8 ko bataya, yaani do mahine baad, jab sab khatam ho chuka tha.', 'Agent ko sirf ye mat batao ki kya karna hai, ye bhi batao ki kya nahi karna.', 'Aap apne agent ko kya kya access dete ho? Comment mein batao.'];
  const scenes = lines.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'when', 'opinion', 'cta'][i], role: ['hook', 'explanation', 'takeaway', 'cta'][i], narration, claimIds: i === 1 ? ['c1'] : [] };
  });
  const pkg = {
    ...base,
    presenter: { mode: 'camera', assetId: null, focusY: 0.4 },
    scenes: scenes.map((s) => (s.id === 'when' ? { ...s, layout: 'split', broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } } : s)),
    sources: [{ id: 's1', url: 'https://example.com/r', publisher: 'Anthropic report', title: 'Report', publishedAt: null, retrievedAt: nowIso(), evidenceId: 'ev1', verifiedAt: null }],
    claims: [{ id: 'c1', text: 'Anthropic told police on October 8', type: 'confirmed_fact', sourceIds: ['s1'] }],
  };
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item };
}

const noAi = async () => { throw new Error('the AI must not be asked'); };

test('a simple request needs no AI: "point 2 full screen" makes the card a full-screen cutaway', async () => {
  const { db, settings, item } = setup();
  const r = await chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'point 2 full screen karo', call: noAi });
  assert.equal(r.by, 'rules');
  assert.deepEqual(r.changed, [2]);
  const when = currentVersion(db, item.id).package.scenes.find((s) => s.id === 'when');
  assert.deepEqual([when.layout, when.shot, when.broll.motion.type], ['face', 'cutaway', 'big']);
  assert.ok(r.waitingFor, 'no recording yet: it waits instead of rendering');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE kind = 'chat'").n, 1);
  const face = await chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'point 2 sirf mera chehra', call: noAi });
  assert.deepEqual(face.changed, [2]);
  assert.equal(currentVersion(db, item.id).package.scenes.find((s) => s.id === 'when').broll, undefined);
});

test('the AI\'s operations are checked: a card with a date no source gives is refused, a good one made', async () => {
  const { db, settings, item } = setup();
  const keyed = { has: (n) => n === 'gemini_api_key', get: async () => 'k' };
  const answer = (ops) => async ({ schema }) => ({ provider: 'gemini', model: 'gemini-3.8-flash', usd: 0, data: schema.parse({ ops, reply: 'Done.' }) });
  const bad = await chatChange({ db, secrets: keyed, settings, contentId: item.id, text: 'make the date point a timeline please', listModels: async () => ({ source: 'built-in', models: [] }),
    call: answer([{ op: 'scene', sceneId: 'when', choice: { kind: 'big', motion: { value: '9 October' } } }]) });
  assert.deepEqual(bad.changed, []);
  assert.match(bad.errors.join(), /9 October/);
  const good = await chatChange({ db, secrets: keyed, settings, contentId: item.id, text: 'opinion point pe access map, agent ka', listModels: async () => ({ source: 'built-in', models: [] }),
    call: answer([{ op: 'scene', sceneId: 'opinion', choice: { kind: 'access', show: 'half', motion: { title: 'Agent ko kya mila', items: [{ label: 'Email', icon: 'mail', word: 'agent' }, { label: 'Browser', icon: 'globe' }] } } }]) });
  assert.equal(good.by, 'ai:gemini/gemini-3.8-flash');
  assert.deepEqual(good.changed, [3]);
  assert.equal(currentVersion(db, item.id).package.scenes.find((s) => s.id === 'opinion').broll.motion.type, 'access');
});

test('a script he changed while the AI answered is never saved over: the chat asks to be asked again, and keeps no decision', async () => {
  const { db, settings, item } = setup();
  const keyed = { has: (n) => n === 'gemini_api_key', get: async () => 'k' };
  const call = async ({ schema }) => {
    const pkg = currentVersion(db, item.id).package;
    addVersion(db, item.id, { ...pkg, scenes: pkg.scenes.map((s) => (s.id === 'hook' ? { ...s, narration: `${s.narration} Sach mein.` } : s)) }, { createdBy: 'owner' });
    return { provider: 'gemini', model: 'gemini-3.8-flash', usd: 0, data: schema.parse({ ops: [{ op: 'show', sceneId: 'when', show: 'full' }], reply: 'Done.' }) };
  };
  await assert.rejects(chatChange({ db, secrets: keyed, settings, contentId: item.id, text: 'date wala point bada dikhao please', call, listModels: async () => ({ source: 'built-in', models: [] }) }), /changed while your change was being made/);
  const pkg = currentVersion(db, item.id).package;
  assert.match(pkg.scenes.find((s) => s.id === 'hook').narration, /Sach mein\.$/, 'his edit stands');
  assert.equal(pkg.scenes.find((s) => s.id === 'when').layout, 'split', 'the chat change was not saved');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE kind = 'chat'").n, 0);
});

test('without a free Gemini key, a request the rules do not understand says how to put it', async () => {
  const { db, settings, item } = setup();
  await assert.rejects(chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'make it feel more exciting', call: noAi }), /Say it simply/);
  await assert.rejects(chatChange({ db, secrets: { has: () => false }, settings, contentId: item.id, text: 'x', call: noAi }), /3–400 letters/);
});

test('two operations on one point: the second sees what the first did (a new card, then shown full screen)', async () => {
  const { db, settings, item } = setup();
  const keyed = { has: (n) => n === 'gemini_api_key', get: async () => 'k' };
  const ops = [
    { op: 'scene', sceneId: 'opinion', choice: { kind: 'access', motion: { title: 'Agent ko kya mila', items: [{ label: 'Email', icon: 'mail' }, { label: 'Browser', icon: 'globe' }] } } },
    { op: 'show', sceneId: 'opinion', show: 'full' },
  ];
  const r = await chatChange({ db, secrets: keyed, settings, contentId: item.id, text: 'opinion pe access map, poori screen pe', listModels: async () => ({ source: 'built-in', models: [] }),
    call: async ({ schema }) => ({ provider: 'gemini', model: 'gemini-3.8-flash', usd: 0, data: schema.parse({ ops, reply: 'Done.' }) }) });
  assert.deepEqual(r.errors, []);
  const opinion = currentVersion(db, item.id).package.scenes.find((s) => s.id === 'opinion');
  assert.deepEqual([opinion.broll.motion.type, opinion.layout, opinion.shot], ['access', 'face', 'cutaway']);
});
