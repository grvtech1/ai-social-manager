// R5 P3b: using a proposal (accept), skipping it, and reading it back (the view). Real editor path, fresh database, fake AI.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-accept.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { billedWithSuggestions, settingsFor } from './helpers.js';
import { addVersion } from '../src/content/store.js';
import { commandEditorDraft, commandsEditorDraft, getEditorDraft, resetEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { sameProject } from '../src/content/edit-project.js';
import { acceptProposal, proposalView, skipProposal } from '../src/content/edit-propose/accept.js';
import { enqueue } from '../src/jobs/queue.js';
import { nowIso } from '../src/core/util.js';
import { GOOD, addSrtRender, applyByHand, byPoint, counts, jobFixture, storeProposal, tamper } from './edit-propose-job-helpers.js';

const accept = (f, proposalId, pick) => acceptProposal({ db: f.db, settings: settingsFor(f.db), contentId: f.contentId, proposalId, pick });
const draftOf = (f) => getEditorDraft(f.db, f.contentId);
const STALE = 'The video changed since this suggestion: ask again';
const rejectsWith = (promiseOrFn, check) => assert.rejects(async () => (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn), check);

async function ready(items = [GOOD.cut, GOOD.pace, GOOD.caption], options = {}) {
  const f = jobFixture(options);
  const stored = await storeProposal(f, items);
  return { f, ...stored };
}

test('accepting all: ONE history entry by the AI with the reasons, the draft equals the dry run, no version, no job, no approval change', async () => {
  const { f, jobId, result } = await ready();
  f.db.run("UPDATE content_items SET state = 'approved', approved_version_id = ? WHERE id = ?", f.version.id, f.contentId);
  const before = counts(f.db, f.contentId);
  const base = draftOf(f);
  const out = accept(f, jobId, [0, 1, 2]);
  const draft = draftOf(f);
  assert.equal(draft.rev, base.rev + 1);
  assert.equal(draft.history.length, 1, 'one batch = one step');
  assert.equal(draft.history[0].by, 'ai');
  assert.equal(draft.history[0].why, 'The word matlab is said twice; A little faster keeps people watching; Spelling of Gemini');
  assert.deepEqual(draft.history[0].commandKinds, ['words.cut', 'pace.set', 'caption.override']);
  assert.ok(sameProject(draft.project, applyByHand(base.project, result.items.map((i) => i.command))), 'the result equals the dry run');
  assert.equal(out.rev, draft.rev);
  assert.deepEqual(out.proposal, { id: jobId, picked: [0, 1, 2] });
  const after = counts(f.db, f.contentId);
  assert.deepEqual({ ...after, rev: null, editorAudit: null }, { ...before, rev: null, editorAudit: null }, 'no version, render, job, approval or state change');
  assert.deepEqual(f.db.all("SELECT actor, action FROM audit_log WHERE action LIKE 'editor.%' ORDER BY id").map((r) => `${r.actor}:${r.action}`), ['ai:editor.batch', 'owner:editor.proposal.accept']);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'editor.apply%'").n, 0);
});

test('accepting some: only the ticked ones are applied, in the proposal\'s order, and the result equals the dry run of those', async () => {
  const { f, jobId, result } = await ready();
  const base = draftOf(f);
  accept(f, jobId, [2, 0]);
  const draft = draftOf(f);
  assert.deepEqual(draft.history[0].commandKinds, ['words.cut', 'caption.override']);
  assert.ok(sameProject(draft.project, applyByHand(base.project, [result.items[0].command, result.items[2].command])));
  assert.equal(draft.project.package.takePlan.speed ?? 1, base.project.package.takePlan.speed ?? 1, 'the unticked pace was not applied');
});

test('one Undo gives back the exact previous project', async () => {
  const { f, jobId } = await ready();
  const base = draftOf(f);
  accept(f, jobId, [0, 1, 2]);
  const undone = undoEditorDraft(f.db, f.contentId, draftOf(f).rev);
  assert.ok(sameProject(undone.project, base.project));
  assert.equal(undone.canUndo, false);
  assert.equal(undone.canRedo, true);
});

test('a used proposal cannot be used again, not even after Undo: exactly one batch', async () => {
  const { f, jobId } = await ready();
  accept(f, jobId, [0]);
  await rejectsWith(() => accept(f, jobId, [0]), (e) => e.status === 409 && e.code === 'suggest_used' && /already used/.test(e.message));
  undoEditorDraft(f.db, f.contentId, draftOf(f).rev);
  await rejectsWith(() => accept(f, jobId, [1]), (e) => e.status === 409);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'editor.batch'").n, 1);
});

test('a stale proposal is refused with 409 and the plain sentence: the draft changed, a new version, a reset, an undo', async () => {
  const changes = {
    'the draft changed': (f) => commandEditorDraft(f.db, f.contentId, 0, { type: 'sfx.set', volumeDb: -25 }),
    'a new version': (f) => addVersion(f.db, f.contentId, { ...f.version.package, hook: 'another hook' }, { createdBy: 'user' }),
    'a reset': (f) => resetEditorDraft(f.db, f.contentId, 0),
  };
  for (const [name, change] of Object.entries(changes)) {
    const { f, jobId } = await ready();
    change(f);
    const before = counts(f.db, f.contentId);
    await rejectsWith(() => accept(f, jobId, [0, 1]), (e) => e.status === 409 && e.code === 'suggest_stale' && e.message === STALE && Boolean(e.hint));
    assert.deepEqual(counts(f.db, f.contentId), before, name);
  }
  const { f, jobId } = await ready();
  commandEditorDraft(f.db, f.contentId, 0, { type: 'sfx.set', volumeDb: -25 });
  undoEditorDraft(f.db, f.contentId, 1);
  await rejectsWith(() => accept(f, jobId, [0]), (e) => e.code === 'suggest_stale', 'an undo also moves the revision');
});

test('tampered result_json: a publish command, a bad alias, a time out of range, the hook, a forbidden key: nothing is applied', async () => {
  const cases = {
    'a publish command in what was stored': [(s) => { s.items[0].command = { type: 'publish' }; return s; }, 'suggest_stale', /ask again/],
    'a publish command as what the model wrote': [(s) => { s.items[0].ask = { type: 'publish' }; return s; }, 'suggest_no_longer_fits', /publish|approve|expected|allowed/i],
    'a bad alias': [(s) => { s.items[0].ask = { type: 'scene.layout', sceneId: 'p9', layout: 'split' }; return s; }, 'suggest_no_longer_fits', /Point p9 does not exist/],
    'a time out of range': [(s) => { s.items[0].ask = { type: 'take.exclude', takeId: 't1', firstWord: 25, lastWord: 999 }; return s; }, 'suggest_no_longer_fits', /not in the words listed/],
    'the hook cut on both sides': [(s) => { s.items[0].ask = { type: 'take.exclude', takeId: 't1', firstWord: 0, lastWord: 3 }; s.items[0].command = { type: 'words.cut', takeId: 'ast_take_real_1', ranges: [{ firstWord: 0, lastWord: 3 }], cut: true }; return s; }, 'suggest_no_longer_fits', /hook/],
    'a path key': [(s) => { s.items[0].ask = { type: 'music.set', volumeDb: -30, assetId: 'ast_x' }; return s; }, 'suggest_no_longer_fits', /touch files|cannot have/],
    'another valid command next to the stored one': [(s) => { s.items[0].ask = { type: 'music.set', volumeDb: -35 }; return s; }, 'suggest_stale', /ask again/],
    'a changed base version': [(s) => { s.baseVersionId = 'ver_other'; return s; }, 'suggest_stale', /ask again/],
    'an extra key on an item': [(s) => { s.items[0].admin = true; return s; }, 'suggest_unreadable', /cannot be read/],
    'an item index out of range': [(s) => { s.items[0].index = 99; return s; }, 'suggest_unreadable', /cannot be read/],
  };
  for (const [name, [change, code, message]] of Object.entries(cases)) {
    const { f, jobId } = await ready([GOOD.cut, GOOD.pace]);
    tamper(f.db, jobId, change);
    const before = counts(f.db, f.contentId);
    await rejectsWith(() => accept(f, jobId, [0, 1]), (e) => {
      assert.equal(e.status, 409, name);
      assert.equal(e.code, code, `${name}: ${e.message}`);
      assert.match(`${e.message} ${JSON.stringify(e.details ?? '')}`, message, name);
      return true;
    });
    assert.deepEqual(counts(f.db, f.contentId), before, `${name}: nothing applied`);
  }
});

test('a stored result that is not a proposal at all is "cannot be read: ask again", never an exception', async () => {
  for (const junk of ['garbage', null, 7, [], {}, { items: 'x', baseVersionId: 1 }, { baseVersionId: 'v', draftRev: -1, items: [] }, { baseVersionId: 'v', draftRev: 0, items: new Array(40).fill(null) }]) {
    const { f, jobId } = await ready([GOOD.pace]);
    tamper(f.db, jobId, () => junk);
    const before = counts(f.db, f.contentId);
    await rejectsWith(() => accept(f, jobId, [0]), (e) => e.status === 409 && e.code === 'suggest_unreadable' && /ask again/.test(e.message), JSON.stringify(junk));
    assert.deepEqual(counts(f.db, f.contentId), before);
  }
});

test('all or nothing: when one ticked change no longer fits, none is applied and the reason is named with its item number', async () => {
  const { f, jobId } = await ready([GOOD.pace, GOOD.cut]);
  const meta = JSON.parse(f.db.get("SELECT meta_json FROM assets WHERE kind = 'take_video'").meta_json);
  meta.transcript.words = meta.transcript.words.slice(0, 20);
  f.db.run("UPDATE assets SET meta_json = ? WHERE kind = 'take_video'", JSON.stringify(meta));
  const before = counts(f.db, f.contentId);
  await rejectsWith(() => accept(f, jobId, [0, 1]), (e) => {
    assert.equal(e.status, 409);
    assert.equal(e.code, 'suggest_no_longer_fits');
    assert.match(e.message, /no longer fit/);
    assert.deepEqual(e.details.items.map((i) => i.index), [1]);
    assert.match(e.details.items[0].reason, /take|word|Word/);
    return true;
  });
  assert.deepEqual(counts(f.db, f.contentId), before);
  accept(f, jobId, [0]);
  assert.equal(draftOf(f).history[0].commandKinds[0], 'pace.set', 'the other change, ticked alone, still fits');
});

test('the ticked numbers are checked: none, repeated, not in the proposal, not whole numbers, not a list: 422 and nothing applied', async () => {
  const { f, jobId } = await ready([GOOD.cut, GOOD.pace]);
  const before = counts(f.db, f.contentId);
  for (const pick of [[], [0, 0], [5], [-1], [1.5], ['0'], 0, null, undefined, {}, Array.from({ length: 13 }, (_, i) => i)]) {
    await rejectsWith(() => accept(f, jobId, pick), (e) => e.status === 422, JSON.stringify(pick));
  }
  assert.deepEqual(counts(f.db, f.contentId), before);
});

test('a proposal id of another video, an unknown id, an id of another job type, a job that is not finished: refused, nothing applied', async () => {
  const { f, jobId } = await ready([GOOD.pace]);
  const other = jobFixture();
  await rejectsWith(() => acceptProposal({ db: other.db, settings: settingsFor(other.db), contentId: other.contentId, proposalId: 'job_missing', pick: [0] }), (e) => e.status === 404);
  await rejectsWith(() => acceptProposal({ db: f.db, settings: settingsFor(f.db), contentId: 'cnt_other', proposalId: jobId, pick: [0] }), (e) => e.status === 404);
  const render = enqueue(f.db, { type: 'content.render', payload: { contentId: f.contentId } });
  await rejectsWith(() => accept(f, render.id, [0]), (e) => e.status === 404);
  const pending = enqueue(f.db, { type: 'content.edit_propose', payload: { contentId: f.contentId, request: 'cut it' }, maxAttempts: 1 });
  await rejectsWith(() => accept(f, pending.id, [0]), (e) => e.status === 409 && /not ready/.test(e.message));
  await rejectsWith(() => accept(f, 'x'.repeat(100), [0]), (e) => e.status === 422 || e.status === 404);
  assert.equal(draftOf(f).history.length, 0);
});

test('with the switch off, accept and skip answer "not enabled" before reading anything', async () => {
  const { f, jobId } = await ready([GOOD.pace]);
  const settings = settingsFor(f.db, { aiEdit: { proposals: false } });
  const before = counts(f.db, f.contentId);
  for (const fn of [acceptProposal, skipProposal]) {
    assert.throws(() => fn({ db: f.db, settings, contentId: f.contentId, proposalId: jobId, pick: [0] }), (e) => e.status === 404 && e.code === 'suggest_not_enabled');
  }
  assert.deepEqual(counts(f.db, f.contentId), before);
});

test('if AI Edit was switched to the billed "main" route meanwhile, accepting is refused with the plain sentence', async () => {
  const { f, jobId } = await ready([GOOD.pace]);
  const billed = billedWithSuggestions(settingsFor(f.db)); // the settings no longer save this pair; the refusal still stands behind them
  await rejectsWith(() => acceptProposal({ db: f.db, settings: billed, contentId: f.contentId, proposalId: jobId, pick: [0] }), (e) => e.status === 409 && /only free AI/.test(e.message));
  assert.equal(draftOf(f).history.length, 0);
});

test('moving a point: applied when the order is free, refused at accept when the recording became fixed', async () => {
  const free = await ready([GOOD.move], { withCues: false });
  const base = draftOf(free.f);
  accept(free.f, free.jobId, [0]);
  assert.ok(sameProject(draftOf(free.f).project, applyByHand(base.project, [free.result.items[0].command])));
  const fixed = await ready([GOOD.move], { withCues: false });
  fixed.f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_voice', 'audio_narration', 'v.wav', 'v.wav', 'h', 'user_upload', 'owned', ?, ?)", fixed.f.contentId, nowIso());
  await rejectsWith(() => accept(fixed.f, fixed.jobId, [0]), (e) => e.code === 'suggest_no_longer_fits' && /recorded order/.test(JSON.stringify(e.details)));
  assert.equal(draftOf(fixed.f).history.length, 0);
});

test('the editor\'s own check is the second lock: the same move is refused by commandsEditorDraft on a fixed recording', () => {
  const f = jobFixture();
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_voice', 'audio_narration', 'v.wav', 'v.wav', 'h', 'user_upload', 'owned', ?, ?)", f.contentId, nowIso());
  assert.throws(() => commandsEditorDraft(f.db, f.contentId, { commands: [{ type: 'point.move', sceneId: 'p3', toIndex: 1 }], by: 'ai', expectedRev: 0 }), (e) => e.status === 409 && /fixed order|recorded order/.test(e.message));
});

test('the view: none, ready with items and reasons (no raw model text), accepted, skipped, stale, failed', async () => {
  const f = jobFixture();
  assert.deepEqual(proposalView(f.db, f.contentId), { status: 'none' });
  const queued = enqueue(f.db, { type: 'content.edit_propose', payload: { contentId: f.contentId, request: 'cut it' }, maxAttempts: 1, idempotencyKey: 'k1' });
  assert.deepEqual([proposalView(f.db, f.contentId).status, proposalView(f.db, f.contentId).id], ['queued', queued.id]);
  f.db.run("UPDATE jobs SET status = 'failed', last_error = 'The free AI did not answer clearly. Try again.' WHERE id = ?", queued.id);
  assert.match(proposalView(f.db, f.contentId).error, /did not answer clearly/);
  const { jobId } = await storeProposal(f, [GOOD.cut, GOOD.caption, { cmd: { type: 'publish' }, why: 'x' }]);
  const view = proposalView(f.db, f.contentId);
  assert.equal(view.id, jobId);
  assert.equal(view.status, 'succeeded');
  assert.equal(view.state, 'ready');
  assert.deepEqual(view.proposal.items.map((i) => [i.index, i.kind, i.flags]), [[0, 'words.cut', []], [1, 'caption.override', ['check against voice']]]);
  assert.deepEqual(Object.keys(view.proposal.items[0]).sort(), ['command', 'diff', 'flags', 'index', 'kind', 'why'], 'a ready item also carries its own diff (read time only); `ask`, the model\'s own form, is never shown');
  assert.deepEqual(view.proposal.skipped.map((s) => s.index), [2]);
  assert.equal(view.proposal.baseVersionId, f.version.id);
  assert.equal(view.proposal.draftRev, 0);
  accept(f, jobId, [0]);
  assert.equal(proposalView(f.db, f.contentId).state, 'accepted');
});

test('the view says "stale" when the draft or the version moved on, and "skipped" after Skip all', async () => {
  const a = await ready([GOOD.pace]);
  commandEditorDraft(a.f.db, a.f.contentId, 0, { type: 'sfx.set', volumeDb: -25 });
  assert.equal(proposalView(a.f.db, a.f.contentId).state, 'stale');
  const b = await ready([GOOD.pace]);
  const rev = draftOf(b.f).rev;
  const out = skipProposal({ db: b.f.db, settings: settingsFor(b.f.db), contentId: b.f.contentId, proposalId: b.jobId });
  assert.deepEqual(out, { proposal: { id: b.jobId, state: 'skipped' } });
  assert.equal(proposalView(b.f.db, b.f.contentId).state, 'skipped');
  assert.equal(draftOf(b.f).rev, rev, 'skipping touches nothing in the draft');
  await rejectsWith(() => accept(b.f, b.jobId, [0]), (e) => e.status === 409 && e.code === 'suggest_used');
  assert.throws(() => skipProposal({ db: b.f.db, settings: settingsFor(b.f.db), contentId: b.f.contentId, proposalId: b.jobId }), (e) => e.code === 'suggest_used');
  assert.throws(() => skipProposal({ db: b.f.db, settings: settingsFor(b.f.db), contentId: b.f.contentId, proposalId: 'job_none' }), (e) => e.status === 404);
});

test('the view of an unreadable stored proposal is a plain failure, not an exception', async () => {
  const { f, jobId } = await ready([GOOD.pace]);
  tamper(f.db, jobId, () => ({ nonsense: true }));
  const view = proposalView(f.db, f.contentId);
  assert.equal(view.status, 'failed');
  assert.match(view.error, /cannot be read/);
  assert.equal(view.proposal, undefined);
});

test('the view of a proposal whose draft cannot be read says "stale", not an exception', async () => {
  const { f } = await ready([GOOD.pace]);
  f.db.run("UPDATE edit_drafts SET project_json = '{' WHERE content_id = ?", f.contentId);
  assert.equal(proposalView(f.db, f.contentId).state, 'stale');
});

test('captions from a render\'s captions file: the suggestion is checked on those cues and applied equal to the dry run', async () => {
  const f = jobFixture({ withCues: false, patch: byPoint });
  const cues = addSrtRender(f);
  const { jobId, result } = await storeProposal(f, [GOOD.caption]);
  assert.deepEqual([result.items[0].command.startMs, result.items[0].command.endMs], [1000, 2200]);
  const base = draftOf(f);
  accept(f, jobId, [0]);
  assert.ok(sameProject(draftOf(f).project, applyByHand(base.project, [result.items[0].command], { cues, duration: 41.5, captionSource: 'render' })));
  assert.deepEqual(draftOf(f).history[0].commandKinds, ['caption.override']);
});
