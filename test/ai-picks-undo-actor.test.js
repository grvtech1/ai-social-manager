// P1B B2 review L1: who undid it. `by` is 'owner' (laptop) or 'phone' only, and the real actor reaches the restore.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-picks-undo-actor.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { currentVersion, addVersion, createContentItem } from '../src/content/store.js';
import { packageFromAnswerWithSwap } from '../src/scripting/generate.js';
import { recordHookPick } from '../src/ai-picks/record-hook.js';
import { recordPick, getPick, markUndone, listPicks } from '../src/ai-picks/store.js';
import { undoPick } from '../src/ai-picks/undo.js';
import { chooseCover } from '../src/media/cover-choice.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { planLooks } from '../src/looks/plan.js';
import { aiAnswer } from './p1b-ai-answer.js';
import { RUN, quiet, seedRender } from './p1b-fixtures.js';

const draft = { item: { title: 'ChatGPT prompt', pillar: 'tutorial' }, topic: null, series: null, sources: [], joined: null, timeSensitive: false, language: 'hinglish', pack: null };
const ctx = (db, settings = {}) => ({ db, settings, log: quiet });

function lookPick(db) {
  const scenes = [{ id: 's1', narration: 'Look at this.' }];
  return db.tx(() => {
    const out = applyPlan(db, { contentId: 'c1', versionId: 'v1', entries: planLooks({ scenes, storyboard: null, rows: [] }) });
    return recordPick(db, { contentId: 'c1', versionId: 'v1', kind: 'look', target: 'looks', before: out.before, after: out.after, reason: 'x' });
  });
}

test('only owner and phone may undo: anything else is a 422 and the pick stays open', () => {
  const db = freshDb('undo-actor');
  const pick = lookPick(db);
  for (const by of ['bot', 'claude-code', '', null, undefined, 7, 'OWNER']) {
    if (by === undefined) continue; // the default is 'owner'
    assert.throws(() => undoPick(ctx(db), pick.id, { by }), (e) => e.status === 422, String(by));
  }
  assert.equal(getPick(db, pick.id).undoneAt, null);
  assert.equal(listRows(db, 'c1').length, 1);
});

test('markUndone applies the same rule', () => {
  const db = freshDb('undo-actor');
  const pick = lookPick(db);
  assert.throws(() => markUndone(db, pick.id, 'bot'), (e) => e.status === 422);
  assert.equal(markUndone(db, pick.id, 'phone').undoneBy, 'phone');
});

test('a look Undo from the phone is recorded as phone', () => {
  const db = freshDb('undo-actor');
  const pick = lookPick(db);
  undoPick(ctx(db), pick.id, { by: 'phone' });
  assert.equal(getPick(db, pick.id).undoneBy, 'phone');
});

test('a hook Undo is done as the given actor: the new version and its author', () => {
  const db = freshDb('undo-actor');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'ChatGPT prompt', series: 'ai-in-30', pillar: 'tutorial' });
  const { pkg, swap } = packageFromAnswerWithSwap(draft, settings, { data: aiAnswer(), provider: 'test', model: 'test' });
  const version = addVersion(db, item.id, pkg, { createdBy: 'ai:test/test', note: 'Script drafted' });
  const pick = recordHookPick(db, { contentId: item.id, versionId: version.id, pkg, swap });
  undoPick(ctx(db, settings), pick.id, { by: 'phone' });
  assert.equal(currentVersion(db, item.id).created_by, 'phone');
  assert.equal(getPick(db, pick.id).undoneBy, 'phone');
});

test('a cover Undo is done as the given actor: the audit row names it', async () => {
  const db = freshDb('undo-actor');
  const { settings, renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  const [pick] = listPicks(db, item.id);
  undoPick(ctx(db, settings), pick.id, { by: 'phone' });
  const last = db.get('SELECT actor, action FROM audit_log WHERE target = ? ORDER BY id DESC LIMIT 1', renderId);
  assert.deepEqual([last.actor, last.action], ['phone', 'cover.clear']);
});
