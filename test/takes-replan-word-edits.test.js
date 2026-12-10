// P1C PR C2 review fix (MEDIUM 1): choosing the takes again keeps his word cuts and inserts while the take's words are
// the same, and drops them with a plain note when the words changed (a new transcript); never a silent wrong cut.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { planJoins } from '../src/content/takes-job.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { nowIso } from '../src/core/util.js';

const LINES = ['Claude ne police ko ek fake tip bhej di', 'July 18 ko test mein ye hua aur kisi ko pata nahi chala', 'Comment mein batao aap kya karte'];
const said = (shift = 0) => LINES.join(' ').split(' ').map((text, i) => ({ text, start: Math.round((i * 0.4 + shift) * 1000) / 1000, end: Math.round((i * 0.4 + 0.3 + shift) * 1000) / 1000 }));
const none = { has: () => false };

function fixture() {
  const db = freshDb('replan-words');
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES ('ast_t1', 'take_video', 't1.mp4', 't1.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", item.id, nowIso(), JSON.stringify({ transcript: { source: 'test', method: 'asr', words: said() } }));
  return { db, settings, item };
}

/** Plan once, then save his edit: one word cut and one insert on the take. */
async function planned() {
  const f = fixture();
  const logs = [];
  await planJoins({ db: f.db, secrets: none, settings: f.settings, contentId: f.item.id, log: (m) => logs.push(m) });
  const words = said();
  const ctx = { takeWords: words, takeLimit: 12, author: 'owner' };
  const edited = [
    { type: 'words.cut', takeId: 'ast_t1', ranges: [{ firstWord: 2, lastWord: 2 }], cut: true },
    { type: 'insert.set', takeId: 'ast_t1', fromWord: 10, toWord: 13, look: 'text' },
  ].reduce((p, c) => applyEditorCommand(p, c, ctx).project, createEditProject(currentVersion(f.db, f.item.id).package));
  addVersion(f.db, f.item.id, edited.package, { createdBy: 'owner' });
  return { ...f, edited: edited.package };
}

const changeWords = (db, words) => db.run("UPDATE assets SET meta_json = ? WHERE id = 'ast_t1'", JSON.stringify({ transcript: { source: 'test', method: 'asr', words } }));

test('re-plan with the same words keeps his word cuts and inserts; insert.clear still works after it', async () => {
  const { db, settings, item, edited } = await planned();
  const logs = [];
  await planJoins({ db, secrets: none, settings, contentId: item.id, log: (m) => logs.push(m) });
  const v = currentVersion(db, item.id);
  assert.deepEqual(v.package.takePlan.wordCuts, edited.takePlan.wordCuts);
  assert.deepEqual(v.package.editSettings.inserts, edited.editSettings.inserts);
  assert.equal(v.change_note, 'Takes planned line by line');
  assert.ok(!logs.some((m) => /Your words changed/.test(m)));
  const cleared = applyEditorCommand(createEditProject(v.package), { type: 'insert.clear', takeId: 'ast_t1', fromWord: 10 }, {}).project;
  assert.equal(cleared.package.editSettings?.inserts, undefined);
});

test('re-plan after the words changed drops the stale cuts and inserts and says so in the log and the version note', async () => {
  const { db, settings, item } = await planned();
  changeWords(db, said(0.15));
  const logs = [];
  await planJoins({ db, secrets: none, settings, contentId: item.id, log: (m) => logs.push(m) });
  const v = currentVersion(db, item.id);
  assert.equal(v.package.takePlan.wordCuts, undefined);
  assert.equal(v.package.editSettings?.inserts, undefined);
  const note = 'Your words changed, so 1 cut and 1 insert were removed. Check the edit.';
  assert.equal(v.change_note, `Takes planned line by line. ${note}`);
  assert.ok(logs.includes(note), logs.join(' | '));
});

test('a changed word only drops the edits on it; the rest stay', async () => {
  const { db, settings, item, edited } = await planned();
  const words = said().map((w, i) => (i === 2 ? { ...w, text: 'police', start: w.start + 0.05 } : w));
  changeWords(db, words);
  await planJoins({ db, secrets: none, settings, contentId: item.id });
  const v = currentVersion(db, item.id);
  assert.equal(v.package.takePlan.wordCuts, undefined);
  assert.deepEqual(v.package.editSettings.inserts, edited.editSettings.inserts);
  assert.match(v.change_note, /Your words changed, so 1 cut was removed\. Check the edit\./);
});
