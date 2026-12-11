// P1B B2: the AI swaps the hook when the writer's own first choice warns in QC (pickPassingHook); that swap is recorded, and
// Undo switches back through the same code as a hook choice.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-picks-undo-hook.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion, getItem, listContent } from '../src/content/store.js';
import { packageFromAnswer, packageFromAnswerWithSwap } from '../src/scripting/generate.js';
import { recordHookPick } from '../src/ai-picks/record-hook.js';
import { getPick, listPicks } from '../src/ai-picks/store.js';
import { undoPick, checkUndo } from '../src/ai-picks/undo.js';
import { aiAnswer } from './p1b-ai-answer.js';
import { quiet } from './p1b-fixtures.js';

const draft = { item: { title: 'ChatGPT prompt', pillar: 'tutorial' }, topic: null, series: null, sources: [], joined: null, timeSensitive: false, language: 'hinglish', pack: null };
const res = { data: aiAnswer(), provider: 'test', model: 'test' };

/** What scriptContent does: the AI's package (with its swap), stored as a version, then the pick recorded. */
function drafted(db, settings) {
  const item = createContentItem(db, { title: 'ChatGPT prompt', series: 'ai-in-30', pillar: 'tutorial' });
  const { pkg, swap } = packageFromAnswerWithSwap(draft, settings, res);
  const version = addVersion(db, item.id, pkg, { createdBy: 'ai:test/test', note: 'Script drafted' });
  const pick = recordHookPick(db, { contentId: item.id, versionId: version.id, pkg, swap });
  return { item, version, pkg, swap, pick };
}
const ctx = (db, settings) => ({ db, settings, log: quiet });
// The same answer filed without a swap (a hook-style experiment keeps the writer's own hook): the package the swap started from.
const preSwap = (settings) => packageFromAnswer({ ...draft, joined: { id: 'e', variable: 'hook_style', variant: 'x' } }, settings, res);

test('packageFromAnswerWithSwap gives the package and the swap; packageFromAnswer is the same package', () => {
  const settings = settingsFor(freshDb('undo-hook'));
  const out = packageFromAnswerWithSwap(draft, settings, res);
  assert.deepEqual([out.swap.from, out.swap.to], [0, 1]);
  const strip = (p) => ({ ...p, generation: undefined });
  assert.deepEqual(strip(out.pkg), strip(packageFromAnswer(draft, settings, res)));
  assert.equal(out.pkg.recommendedHook, 1);
  assert.equal(packageFromAnswerWithSwap({ ...draft, joined: { id: 'e', variable: 'hook_style', variant: 'x' } }, settings, res).swap, null);
});

test('a swap is recorded as one hook pick with the exact hooks before and after and the app\'s note as the reason', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, version, pkg, pick } = drafted(db, settings);
  assert.equal(pick.kind, 'hook');
  assert.equal(pick.target, 'hook');
  assert.equal(pick.versionId, version.id);
  assert.deepEqual(pick.before, { index: 0, text: pkg.hooks[0].text });
  assert.deepEqual(pick.after, { index: 1, text: pkg.hooks[1].text });
  // plain words for the screen: a fixed sentence and the chosen hook's own short reason (the technical note stays in the version's pkg.hookRationale)
  assert.equal(pick.reason, 'The AI chose a hook that passes the hook checks. Correction opener.');
  assert.match(pkg.hookRationale, /^App picked hook 2/);
  assert.deepEqual(listPicks(db, item.id).map((p) => p.id), [pick.id]);
});

test('the pick\'s reason is one plain sentence when the hook has no reason of its own, and is cut at 200 characters', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, version, pkg, swap } = drafted(db, settings);
  const twin = createContentItem(db, { title: 'Twin', series: 'ai-in-30', pillar: 'tutorial' });
  const noReason = { ...pkg, hooks: pkg.hooks.map((h, i) => (i === 1 ? { ...h, rationale: '' } : h)) };
  assert.equal(recordHookPick(db, { contentId: twin.id, versionId: version.id, pkg: noReason, swap }).reason, 'The AI chose a hook that passes the hook checks.');
  const long = { ...pkg, hooks: pkg.hooks.map((h, i) => (i === 1 ? { ...h, rationale: 'x'.repeat(190) } : h)) };
  const cut = recordHookPick(db, { contentId: twin.id, versionId: version.id, pkg: long, swap }).reason;
  assert.equal([...cut].length, 200);
  assert.ok(cut.startsWith('The AI chose a hook that passes the hook checks. xxx'));
  assert.ok(item.id);
});

test('no swap: no row is written', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'x', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = preSwap(settings);
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  assert.equal(recordHookPick(db, { contentId: item.id, versionId: version.id, pkg, swap: null }), null);
  assert.equal(listPicks(db, item.id).length, 0);
});

test('Undo: a new version with the first hook back; narration and caption first line equal the package before the swap', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, version, pick } = drafted(db, settings);
  const original = preSwap(settings);
  const out = undoPick(ctx(db, settings), pick.id);
  assert.deepEqual([out.kind, out.unchanged, out.approvalRevoked], ['hook', false, false]);
  const now = currentVersion(db, item.id);
  assert.equal(now.version_no, version.version_no + 1);
  assert.equal(now.package.recommendedHook, 0);
  assert.equal(now.package.scenes[0].narration, original.scenes[0].narration);
  assert.equal(now.package.platforms.instagram.caption.split('\n')[0], original.platforms.instagram.caption.split('\n')[0]);
  assert.deepEqual(now.package.scenes.slice(1).map((s) => s.narration), original.scenes.slice(1).map((s) => s.narration));
  assert.equal(now.change_note, 'Undid the AI hook pick');
  assert.equal(now.created_by, 'owner');
  assert.ok(getPick(db, pick.id).undoneAt);
  assert.equal(db.all("SELECT * FROM jobs WHERE type = 'content.render'").length, 1, 'a render is queued like after any hook choice');
});

test('Undo on an approved video: the approval is revoked and the answer says so; the dry check says so first', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, version, pick } = drafted(db, settings);
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, item.id);
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, 'h', 'approved', 'owner', ?)", item.id, version.id, new Date().toISOString());
  assert.deepEqual({ ...checkUndo(ctx(db, settings), pick) }, { undoable: true, why: '', revokesApproval: true });
  assert.equal(getItem(db, item.id).approved_version_id, version.id, 'a dry check changes nothing');
  const out = undoPick(ctx(db, settings), pick.id);
  assert.equal(out.approvalRevoked, true);
  assert.equal(getItem(db, item.id).approved_version_id, null);
  assert.ok(db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_1'").revoked_at);
});

test('he chose another hook since: 409, nothing is written, the pick stays open', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, pick } = drafted(db, settings);
  // he picks hook 3 by hand (a new version) after the AI's swap
  const mine = currentVersion(db, item.id);
  const pkg3 = { ...mine.package, recommendedHook: 2 };
  addVersion(db, item.id, pkg3, { createdBy: 'owner', note: 'Hook changed to option 3' });
  const versions = currentVersion(db, item.id).version_no;
  const dry = checkUndo(ctx(db, settings), getPick(db, pick.id));
  assert.deepEqual([dry.undoable, dry.why], [false, 'You picked another hook since.']);
  assert.throws(() => undoPick(ctx(db, settings), pick.id), (e) => e.status === 409 && /picked another hook since/.test(e.message));
  assert.equal(currentVersion(db, item.id).version_no, versions);
  assert.equal(getPick(db, pick.id).undoneAt, null);
  assert.equal(db.all("SELECT * FROM jobs WHERE type = 'content.render'").length, 0);
});

test('the opening line was rewritten by him: 409 and nothing is written (the mark is rolled back too)', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, pick } = drafted(db, settings);
  const mine = currentVersion(db, item.id);
  addVersion(db, item.id, { ...mine.package, scenes: mine.package.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Mera apna opening line hai.' } : s)) }, { createdBy: 'owner' }); // hinglish-ok: test fixture
  assert.throws(() => undoPick(ctx(db, settings), pick.id), (e) => e.status === 409);
  assert.equal(getPick(db, pick.id).undoneAt, null);
});

test('Undo twice: the second is a 409 and writes no version', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, pick } = drafted(db, settings);
  undoPick(ctx(db, settings), pick.id);
  const n = currentVersion(db, item.id).version_no;
  assert.throws(() => undoPick(ctx(db, settings), pick.id), (e) => e.status === 409 && /Already undone/.test(e.message));
  assert.equal(currentVersion(db, item.id).version_no, n);
});

test('a hook pick with damaged indexes is not undoable and says so, without throwing', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { pick } = drafted(db, settings);
  db.run("UPDATE ai_picks SET before_json = '{\"index\":\"x\"}' WHERE id = ?", pick.id);
  const dry = checkUndo(ctx(db, settings), getPick(db, pick.id));
  assert.equal(dry.undoable, false);
  assert.throws(() => undoPick(ctx(db, settings), pick.id), (e) => e.status === 422);
  assert.equal(listContent(db).length, 1);
});

test('a regenerated script whose recommended hook has the same index but other hook texts: not undoable, 409, nothing written', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, pick } = drafted(db, settings);
  const mine = currentVersion(db, item.id);
  const hooks = mine.package.hooks.map((h, i) => ({ ...h, text: `Naya hook number ${i + 1} yahan hai.` })); // hinglish-ok: test fixture
  const scenes = mine.package.scenes.map((s, i) => (i === 0 ? { ...s, narration: `${hooks[1].text} Aage dekho.` } : s)); // hinglish-ok: test fixture
  addVersion(db, item.id, { ...mine.package, hooks, scenes }, { createdBy: 'ai:test/test', note: 'Regenerated: shorter' });
  const versions = currentVersion(db, item.id).version_no;
  const dry = checkUndo(ctx(db, settings), getPick(db, pick.id));
  assert.deepEqual([dry.undoable, dry.why], [false, 'The hooks changed since.']);
  assert.throws(() => undoPick(ctx(db, settings), pick.id), (e) => e.status === 409 && /hooks changed since/.test(e.message));
  assert.equal(currentVersion(db, item.id).version_no, versions);
  assert.equal(getPick(db, pick.id).undoneAt, null);
});

test('a script with fewer hooks than the pick names: not undoable, 409, no throw from out-of-range indexes', () => {
  const db = freshDb('undo-hook');
  const settings = settingsFor(db);
  const { item, pick } = drafted(db, settings);
  const mine = currentVersion(db, item.id);
  // a package must have 3 hooks to be stored, so a damaged or hand-edited row is written straight into the table
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...mine.package, hooks: mine.package.hooks.slice(0, 1), recommendedHook: 0 }), mine.id);
  const dry = checkUndo(ctx(db, settings), getPick(db, pick.id));
  assert.equal(dry.undoable, false);
  db.run('UPDATE ai_picks SET after_json = ? WHERE id = ?', JSON.stringify({ index: 0, text: mine.package.hooks[0].text }), pick.id);
  db.run('UPDATE ai_picks SET before_json = ? WHERE id = ?', JSON.stringify({ index: 5, text: 'x' }), pick.id);
  const odd = checkUndo(ctx(db, settings), getPick(db, pick.id));
  assert.deepEqual([odd.undoable, odd.why], [false, 'The hooks changed since.']);
  assert.throws(() => undoPick(ctx(db, settings), pick.id), (e) => e.status === 409);
});
