// P1B B2: chooseHookVersion, the body of POST /api/content/:id/hooks/choose pulled out so the AI-pick Undo can use it.
// Same answers as the old route: unchanged, changed, approved. The route's own tests are test/hook-compare.test.js.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/hook-apply.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion, getItem } from '../src/content/store.js';
import { chooseHookVersion } from '../src/content/hook-apply.js';
import { findAnswer, packageUnits } from '../src/content/hook-answer.js';
import { seedItem, quiet } from './p1b-fixtures.js';

const setup = (name) => { const db = freshDb(name); const settings = settingsFor(db); return { db, settings, ...seedItem(db, settings) }; };
const renderJobs = (db) => db.all("SELECT * FROM jobs WHERE type = 'content.render'");

// D-A6-5 was reverted (lead, 20 Dec): a new version revokes the approval, cancels scheduled posts and sends the item back
// to "scripted", so a click on the hook already in use must stay a no-op, with or without a record of his.
test('the hook already in use: no new version, no job, no record written, the approval stays', () => {
  const { db, settings, item, version } = setup('hook-apply');
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, item.id);
  const out = chooseHookVersion({ db, settings, log: quiet }, item.id, 1);
  assert.deepEqual(out, { version: version.version_no, unchanged: true, approvalRevoked: false, captionChanged: false, waitingFor: null });
  assert.equal(currentVersion(db, item.id).id, version.id);
  assert.equal(currentVersion(db, item.id).package.hookChoice ?? null, null);
  assert.equal(renderJobs(db).length, 0);
  assert.equal(getItem(db, item.id).approved_version_id, version.id);
});

test('LOW an un-chosen hook entry loses its old offer id and answer link', () => {
  const { db, settings, item } = setup('hook-apply');
  chooseHookVersion({ db, settings, log: quiet }, item.id, 2);
  assert.ok(currentVersion(db, item.id).package.hooks[2].offerId);
  chooseHookVersion({ db, settings, log: quiet }, item.id, 0);
  const { hooks, hookChoice } = currentVersion(db, item.id).package;
  assert.equal(hooks[2].offerId, undefined);
  assert.equal(hooks[2].answerRef, undefined);
  assert.equal(hooks[0].offerId, hookChoice.offerId);
});

test('another hook: a new version that says it, owner as author, the default note, a render queued', () => {
  const { db, settings, item, version } = setup('hook-apply');
  const out = chooseHookVersion({ db, settings, log: quiet }, item.id, 2);
  assert.equal(out.unchanged, false);
  assert.equal(out.version, version.version_no + 1);
  assert.equal(out.approvalRevoked, false);
  assert.equal(out.captionChanged, true);
  const now = currentVersion(db, item.id);
  assert.equal(now.package.recommendedHook, 2);
  assert.ok(now.package.scenes[0].narration.startsWith('Kya aap AI se yeh kaam karwa sakte ho?'));
  assert.equal(now.created_by, 'owner');
  assert.equal(now.change_note, 'Hook changed to option 3');
  assert.equal(renderJobs(db).length, 1);
  assert.equal(JSON.parse(renderJobs(db)[0].payload_json).contentId, item.id);
});

test('a given note and actor are used (Undo says what it did)', () => {
  const { db, settings, item } = setup('hook-apply');
  chooseHookVersion({ db, settings, log: quiet }, item.id, 0, { note: 'Undid the AI hook pick', actor: 'phone' });
  const now = currentVersion(db, item.id);
  assert.equal(now.change_note, 'Undid the AI hook pick');
  assert.equal(now.created_by, 'phone');
});

test('an approved video: the approval is revoked, the answer says so, the item needs a new review', () => {
  const { db, settings, item, version } = setup('hook-apply');
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, item.id);
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, 'h', 'approved', 'owner', ?)", item.id, version.id, new Date().toISOString());
  const out = chooseHookVersion({ db, settings, log: quiet }, item.id, 2);
  assert.equal(out.approvalRevoked, true);
  assert.equal(getItem(db, item.id).approved_version_id, null);
  assert.ok(db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_1'").revoked_at);
});

test('an index that is not one of the hooks is a 422 and writes nothing; no script is a 404', () => {
  const { db, settings, item, version } = setup('hook-apply');
  assert.throws(() => chooseHookVersion({ db, settings, log: quiet }, item.id, 9), (e) => e.status === 422);
  assert.equal(currentVersion(db, item.id).id, version.id);
  const empty = createContentItem(db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  assert.throws(() => chooseHookVersion({ db, settings, log: quiet }, empty.id, 0), (e) => e.status === 404);
});

test('a hook scene he rewrote himself is a 409 and writes nothing', () => {
  const { db, settings, item, version } = setup('hook-apply');
  const pkg = { ...version.package, scenes: version.package.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Mera apna opening line.' } : s)) };
  addVersion(db, item.id, pkg, { createdBy: 'owner' });
  const before = currentVersion(db, item.id).version_no;
  assert.throws(() => chooseHookVersion({ db, settings, log: quiet }, item.id, 2), (e) => e.status === 409);
  assert.equal(currentVersion(db, item.id).version_no, before);
});

test('A6: choosing records the hookChoice (offer id, text, answer link, revision, format, angle) in the new version', () => {
  const { db, settings, item, version } = setup('hook-apply');
  chooseHookVersion({ db, settings, log: quiet }, item.id, 2);
  const now = currentVersion(db, item.id);
  const choice = now.package.hookChoice;
  assert.match(choice.offerId, /^hk_[0-9a-f]{12}$/);
  assert.equal(choice.chosenBy, 'owner');
  assert.equal(choice.text, version.package.hooks[2].text);
  assert.equal(choice.angle, 'problem', 'a mistake hook is a problem angle');
  assert.equal(choice.format, 'video');
  assert.equal(choice.contentRevision, version.version_no, 'the revision he chose on');
  const rest = packageUnits({ ...now.package, scenes: now.package.scenes.map((s, i) => (i === 0 ? { ...s, narration: choice.text } : s)) });
  assert.deepEqual(choice.answerRef, findAnswer(choice.text, rest), 'the answer link is the line that answers it (or none)');
  assert.equal(now.package.hooks[2].offerId, choice.offerId, 'the offer id is on the hook too');
  assert.equal(chooseHookVersion({ db, settings, log: quiet }, item.id, 2).unchanged, true, 'choosing it again changes nothing');
});

test('A6: a script edit that removes the line answering his chosen hook flags payoff_deleted, keeps the hook, and revokes approval only the usual way (a new version)', () => {
  const { db, settings, item, version } = setup('hook-apply');
  chooseHookVersion({ db, settings, log: quiet }, item.id, 2);
  const chosen = currentVersion(db, item.id);
  // a line answers his hook and the link says so; then an edit takes the line away
  const hookText = chosen.package.hookChoice.text;
  const words = hookText.replace(/[^\p{L}\s]/gu, '').split(/\s+/).filter((w) => w.length >= 4).slice(0, 3).join(' ');
  const answering = { ...chosen.package, scenes: chosen.package.scenes.map((s, i) => (i === 1 ? { ...s, narration: `${words} yahan hota hai.` } : s)) };
  const linked = { ...answering, hookChoice: { ...answering.hookChoice, answerRef: { sceneId: answering.scenes[1].id, span: [0, words.length] } } };
  addVersion(db, item.id, linked, { createdBy: 'owner' });
  assert.equal(currentVersion(db, item.id).package.hookChoice.flag ?? null, null, 'the line answers it: no flag');
  const edited = { ...linked, scenes: linked.scenes.map((s, i) => (i === 1 ? { ...s, narration: 'Kuch bilkul aur.' } : s)) };
  addVersion(db, item.id, edited, { createdBy: 'owner' });
  const now = currentVersion(db, item.id).package;
  assert.equal(now.hookChoice.flag, 'payoff_deleted');
  assert.equal(now.hookChoice.text, hookText, 'never changed for him');
  assert.equal(now.recommendedHook, 2);
  assert.ok(version.version_no < currentVersion(db, item.id).version_no);
});
