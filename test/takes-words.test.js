// The words of each take and which script lines each take says, for the Takes screen of ?ui=3 (read only: it makes no
// edit draft and no version). All words are made up.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { takeWords } from '../src/content/take-words.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { registerTakes } from '../src/web/api-takes.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { currentVersion } from '../src/content/store.js';
import { MARKED_WHY } from '../src/edit/choose.js';

const LINES = ['The first garden gate is painted green. It opens before the sun is up.', 'Bring a small bucket of clean water.', 'Tell me which plant you like most.'];

function video() {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  return { db, item };
}

const spoken = (text) => text.split(' ').map((w, i) => ({ text: w, start: i * 0.4, end: i * 0.4 + 0.3 }));
const addTake = (db, contentId, id, createdAt, words = null, meta = {}) => db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
  id, `${id}.mp4`, `${id}.mp4`, contentId, createdAt, JSON.stringify({ ...meta, ...(words ? { transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words } } : {}) }));

test('each take with its words and the script lines it says; a part left out of a take does not change what it holds', async () => {
  const { db, item } = video();
  addTake(db, item.id, 'ast_a', '2026-12-20T10:00:00.000Z', spoken(`${LINES[0]} ${LINES[2]}`), { exclude: [{ from: 0, to: 99 }] });
  addTake(db, item.id, 'ast_b', '2026-12-20T11:00:00.000Z');
  const got = await takeWords(db, item.id);
  assert.equal(got.lines, 4, 'the lines are the script\'s sentences');
  assert.deepEqual(got.takes.map((t) => [t.id, t.says]), [['ast_a', [1, 2, 4]], ['ast_b', null]]);
  assert.deepEqual(got.takes[0].words[0], { text: 'The', start: 0, end: 0.3 });
  assert.deepEqual(got.takes[1].words, []);
});

test('words timed on the sound are given on the take\'s own clock, the one a marked part is stored in', async () => {
  const { db, item } = video();
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES ('ast_late', 'take_video', 'late.mp4', 'late.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, '2026-12-20T10:00:00.000Z', ?)",
    item.id, JSON.stringify({ takeLook: { offset: 0.5 }, transcript: { source: 'Whisper', method: 'asr', words: spoken(LINES[1]) } }));
  assert.deepEqual((await takeWords(db, item.id)).takes.find((t) => t.id === 'ast_late').words[0], { text: 'Bring', start: 0.5, end: 0.8 });
});

test('reading the words makes no edit draft and no new version', async () => {
  const { db, item } = video();
  addTake(db, item.id, 'ast_a', '2026-12-20T10:00:00.000Z', spoken(LINES[1]));
  const before = db.get('SELECT COUNT(*) AS n FROM content_versions').n;
  await takeWords(db, item.id);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, 0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n, before);
});

test('a video with no script yet says so', async () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  await assert.rejects(() => takeWords(db, item.id), /There is no script yet/);
});

test('the Takes screen reads them at GET /api/content/:id/takes/words', () => {
  const { db, item } = video();
  const routes = [];
  const router = new Proxy({}, { get: (_t, method) => (path, handler) => routes.push({ method, path, handler }) });
  registerTakes(router, { db, secrets: {}, getSettings: () => ({}) });
  assert.equal(routes.filter((r) => r.method === 'get' && r.path === '/api/content/:id/takes/words').length, 1);
  assert.ok(item.id);
});

test('each take says how far its transcript clock runs behind the file clock', async () => {
  const { db, item } = video();
  addTake(db, item.id, 'ast_a', '2026-12-20T10:00:00.000Z', spoken(LINES[1]));
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES ('ast_late', 'take_video', 'late.mp4', 'late.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, '2026-12-20T11:00:00.000Z', ?)",
    item.id, JSON.stringify({ takeLook: { offset: 0.5 }, transcript: { source: 'Whisper', method: 'asr', words: spoken(LINES[1]) } }));
  assert.deepEqual((await takeWords(db, item.id)).takes.map((t) => t.shift), [0, 0.5]);
});

test('the join never plays a word he marked, even one nobody chose; a trim made in Edit on a line with no other telling stays as before', async () => {
  const { db, item } = video();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  const { package: pkg } = currentVersion(db, item.id);
  const words = spoken(`${LINES[0]} ${LINES[1]} bakwas ${LINES[2]}`);
  const at = words.findIndex((w) => w.text === 'bakwas');
  const mark = { from: words[at].start, to: words[at].end };
  const levels = Float64Array.from({ length: Math.ceil(words.at(-1).end * 100) + 100 }, (_, i) => (words.some((w) => i / 100 >= w.start && i / 100 < w.end) ? -20 : -70));
  const join = (meta, takePlan) => planStoryJoin({
    db, settings, pkg: { ...pkg, takePlan }, takeRows: { ast_a: { id: 'ast_a', path: 'a.mp4', original_name: 'a.mp4', meta } },
    transcriptOf: () => ({ words, clock: 'file' }), levelsOf: async () => levels, shiftOf: async () => 0,
  });
  const heard = (edit, range) => edit.segments.some((s) => s.in < range.to - 0.001 && s.out > range.from + 0.001);
  assert.equal(heard((await join({})).edit, mark), true, 'unmarked, one word between two lines stays');
  assert.equal(heard((await join({ exclude: [mark] })).edit, mark), false);
  const water = words.find((w) => w.text === 'water.');
  const trim = { from: water.start, to: water.end };
  const trimmed = await join({}, { takeExcludes: [{ takeId: 'ast_a', ranges: [trim] }] });
  assert.equal(heard(trimmed.edit, trim), true);
  assert.ok(trimmed.story.pieces.every((p) => p.cutouts.every((c) => c.why !== MARKED_WHY)));
});
