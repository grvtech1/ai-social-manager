// The check before "Use these words" (Takes screen): the same answer as the line.take command gives, and which words of the
// line his choice does not hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { storyPlan } from '../src/content/story-plan.js';
import { commandEditorDraft, getEditorDraft, prepareEditorCommand } from '../src/content/edit-drafts.js';
import { lineWords } from '../src/content/edit-line-words.js';
import { newId, nowIso } from '../src/core/util.js';

const FIRST = 'Claude ne police ko ek fake tip bhej di.';
const MIDDLE = 'July 18 ko test mein ye hua.';
const SECOND = 'Comment mein batao aap kya karte ho.';
const said = (text, t0) => text.replace(/[.,]/g, '').split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.42) * 1000) / 1000, end: Math.round((t0 + i * 0.42 + 0.3) * 1000) / 1000 }));

/** A video whose choice has the first line, and a second take, heard later, that holds the missing one. */
function setup({ est = false } = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = [FIRST, MIDDLE, SECOND].map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  const plan = storyPlan({ scenes, takes: [{ id: 't1', words: [...said(FIRST, 0.5), ...said(MIDDLE, 4.5)] }] });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: FIRST })), takePlan: plan }, { createdBy: 'test' });
  const words = said(SECOND, 1).map((w, i) => (est && i === 0 ? { ...w, est: true } : w));
  const takeId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'take-2.mp4', 'x', 'user_upload', 'own', '[]', 1, ?, ?, ?)",
    takeId, path.join(paths.uploads, 'none.mp4'), item.id, nowIso(), JSON.stringify({ transcript: { source: 'test', method: est ? 'mixed' : 'asr', clock: 'file', words }, takeLook: { seconds: 8, offset: 0 } }));
  return { db, item, takeId, last: words.length - 1 };
}

test('the whole telling holds the line, and the command then takes exactly those words', async () => {
  const { db, item, takeId, last } = setup();
  const ask = { lineId: 'cta:1', takeId, firstWord: 0, lastWord: last };
  assert.deepEqual(lineWords(db, item.id, ask), { holds: true, measured: true, notHeard: [] });
  const draft = getEditorDraft(db, item.id);
  assert.equal(draft.dirty, false, 'asking changes nothing');
  const command = { type: 'line.take', ...ask };
  const next = commandEditorDraft(db, item.id, draft.rev, command, await prepareEditorCommand(db, item.id, command));
  assert.equal(next.project.package.takePlan.lines.find((l) => l.id === 'cta:1').status, 'kept');
});

test('a part of the telling does not hold the line, and the words not heard are named by their place', async () => {
  const { db, item, takeId } = setup();
  const answer = lineWords(db, item.id, { lineId: 'cta:1', takeId, firstWord: 0, lastWord: 2 });
  assert.equal(answer.holds, false);
  assert.deepEqual(answer.notHeard, [3, 4, 5, 6], '"aap kya karte ho." are the 4th to 7th words of the line');
  const draft = getEditorDraft(db, item.id);
  const command = { type: 'line.take', lineId: 'cta:1', takeId, firstWord: 0, lastWord: 2 };
  assert.throws(() => commandEditorDraft(db, item.id, draft.rev, command, {}), /do not contain this line|measured range/);
});

test('guessed times cannot hold a line; an unknown line or a range outside the take is refused', () => {
  const { db, item, takeId, last } = setup({ est: true });
  const answer = lineWords(db, item.id, { lineId: 'cta:1', takeId, firstWord: 0, lastWord: last });
  assert.deepEqual([answer.holds, answer.measured], [false, false]);
  assert.throws(() => lineWords(db, item.id, { lineId: 'nope', takeId, firstWord: 0, lastWord: 1 }), /Line/);
  assert.throws(() => lineWords(db, item.id, { lineId: 'cta:1', takeId, firstWord: 3, lastWord: 1 }), /measured range/);
  assert.throws(() => lineWords(db, item.id, { lineId: 'cta:1', takeId: 'other', firstWord: 0, lastWord: 1 }), /measured range/);
});
