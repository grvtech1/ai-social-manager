// Editor plan Phase 4.5: "How he judges", one page from what he did (rules he confirmed, his QC ticks, the points his
// feedback keeps naming, his choices in AI Edit) and the lessons the app keeps, never his words.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { howHeJudges, MAX_LINES, writeHowHeJudges } from '../src/learning/how-he-judges.js';
import { addFeedback, pickTag } from '../src/learning/ledger.js';
import { confirmRule } from '../src/learning/rules.js';
import { recordDecision } from '../src/analytics/edit-learning.js';
import { createContentItem } from '../src/content/store.js';

test('the page: his rules, his choices and the lessons, from values and tags only; never a word he wrote', () => {
  const db = freshDb();
  try {
    settingsFor(db);
    const SECRET = 'meri awaaz bilkul robot jaisi lagi zebra-17';
    const CHAT_SECRET = 'point 3 pe giraffe-42 wala card lagao';
    const items = [1, 2].map((n) => createContentItem(db, { title: `Video ${n}`, series: 'ai-in-30', pillar: 'news' }));
    for (const item of items) {
      const fb = addFeedback(db, { source: 'box', contentId: item.id, rating: 'down', text: `${SECRET} ${item.id}` });
      pickTag(db, fb.id, 'pace_down');
    }
    confirmRule(db, 'cuts.clean');
    recordDecision(db, items[0].id, 'look.presenter', { from: 'polish', to: 'depth' });
    recordDecision(db, items[1].id, 'look.presenter', { from: 'original', to: 'polish' });
    recordDecision(db, items[0].id, 'takes.speed', { speed: 1.02 });
    recordDecision(db, items[0].id, 'takes.line', { decision: 'drop', inTake: true, role: 'context' });
    recordDecision(db, items[0].id, 'takes.line', { decision: 'back', inTake: true, role: 'context' });
    recordDecision(db, items[1].id, 'takes.line', { decision: 'leave', inTake: false, role: 'cta' });
    recordDecision(db, items[1].id, 'takes.pauses', { layout: 'broll', scale: 0.9 });
    // Odd stored values name none of the page's phrases: nothing printed for them.
    recordDecision(db, items[1].id, 'takes.line', { decision: 'constructor' });
    recordDecision(db, items[1].id, 'look.presenter', { from: 'polish', to: '__proto__' });
    recordDecision(db, items[1].id, 'takes.pauses', { layout: 'toString', scale: 1.1 });
    recordDecision(db, items[0].id, 'chat', { text: CHAT_SECRET, by: 'rules', ops: ['pace', 'line'], changed: 1, errors: 0 });
    recordDecision(db, items[1].id, 'chat', { text: CHAT_SECRET, by: 'rules', ops: [], changed: 0, errors: 0, asked: true });
    recordDecision(db, items[0].id, 'storyboard.change', { from: 'face', was: 'face', to: 'big', show: 'half', by: 'rules' });
    // A value that is not one of the app's picture kinds never reaches the page, whatever put it there.
    recordDecision(db, items[1].id, 'storyboard.change', { from: SECRET, was: 'face', to: 'quote', show: 'half', by: 'rules' });
    const md = howHeJudges(db, { now: new Date('2026-10-19T12:00:00Z') });
    assert.match(md, /^# How he judges\n/);
    assert.match(md, /Built 2026-10-19/);
    assert.match(md, /## Rules he confirmed\n- Change pictures with clean cuts: no crossfades/);
    assert.match(md, /- too fast or rushed: on 2 video\(s\), 2 note\(s\)\./);
    assert.match(md, /The look of his camera clip: (light polish \+ depth x1, light polish x1|light polish x1, light polish \+ depth x1)\./);
    assert.match(md, /His pace for a video: 1\.02x x1\./);
    assert.match(md, /What he changed by chat: (pace x1, line x1|line x1, pace x1)\./);
    assert.match(md, /Chat requests asked back as unclear: 1\./);
    assert.match(md, /Lines of a script he decided about: (left out \(in a take\) x1, put back x1, left out \(in no take\) x1|[^\n]*)\./);
    for (const v of ['left out (in a take) x1', 'put back x1', 'left out (in no take) x1']) assert.ok(md.includes(v), `${v} on the page`);
    assert.match(md, /His pauses for a video: over B-roll x0\.9 x1\./);
    assert.match(md, /what it chose -> what he wanted\): face -> big x1\./);
    assert.match(md, /## Lessons the app holds itself to/);
    assert.match(md, /§21: Review 102 at 1\.15x sounded rushed/);
    assert.ok(!md.includes('NOT KEPT'), 'every lesson kept');
    for (const words of ['zebra-17', 'robot jaisi', 'giraffe-42', SECRET, CHAT_SECRET]) assert.ok(!md.includes(words), `his words never on the page: ${words}`);
    for (const junk of ['native code', '[object Object]', 'undefined']) assert.ok(!md.includes(junk), `no "${junk}" from an odd stored value`);
    assert.ok(md.split('\n').length <= MAX_LINES + 1);
    // Saved for the editor to read, whole.
    const saved = writeHowHeJudges(db);
    assert.ok(saved.path.endsWith('HOW-HE-JUDGES.md'));
    assert.equal(fs.readFileSync(saved.path, 'utf8'), saved.markdown);
    assert.ok(!fs.existsSync(`${saved.path}.part`));
  } finally {
    db.close();
  }
});

test('an empty app: every section says there is nothing yet, and the lessons are still listed', () => {
  const db = freshDb();
  try {
    settingsFor(db);
    const md = howHeJudges(db);
    for (const empty of ['- None yet.', '- No approved video yet.', '- No feedback yet.', '- None recorded yet.']) assert.ok(md.includes(empty), empty);
    assert.ok((md.match(/^- §/gm) ?? []).length >= 15);
  } finally {
    db.close();
  }
});
