// R5 P3 hardening, follow-up 9: GET /proposal items carry NO diff, so the Suggestions panel could not show the old caption
// wording, the before/after times or "Play old". proposalView now attaches to each item of a READY proposal an optional `diff`:
// the P1 diff items of that one command alone (dry run on the draft's project, diffProjects with the history context, retried
// without the render's points and length when they do not fit). Computed at read time, never stored, never throws: on any error
// the field is left out of that item only.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-diff.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { acceptProposal, proposalView } from '../src/content/edit-propose/accept.js';
import * as policy from '../src/content/edit-propose/policy.js';
import * as text from '../src/content/edit-propose/text.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { GOOD, callRoute, jobFixture, storeProposal, tamper } from './edit-propose-job-helpers.js';
import { MAX_RESULT_BYTES } from '../src/content/edit-propose/job.js';
import { createRouter } from '../src/web/http.js';
import { registerEditorPropose } from '../src/web/api-editor-propose.js';

const view = (f) => proposalView(f.db, f.contentId, settingsFor(f.db));
const kindsOf = (item) => item.diff.map((d) => d.kind);

test('a caption item shows the old and the new wording, word by word, and the "check against voice" flag', async () => {
  const f = jobFixture();
  await storeProposal(f, [GOOD.caption]);
  const [item] = view(f).proposal.items;
  assert.ok(Array.isArray(item.diff), 'a diff array');
  const caption = item.diff.find((d) => d.kind === 'captions_text');
  assert.ok(caption, JSON.stringify(kindsOf(item)));
  assert.equal(caption.before.text, 'Gemni is the free AI', 'the old wording is the owner\'s own text: kept');
  assert.equal(caption.after.text, 'Gemini is the free AI');
  assert.deepEqual(caption.words.filter((w) => w.op !== 'same').map((w) => [w.op, w.text]), [['removed', 'Gemni'], ['added', 'Gemini']]);
  assert.equal(caption.checkAgainstVoice, true);
  assert.equal(caption.command, 'caption.override');
  assert.ok(caption.before.startMs >= 0 && caption.before.endMs > caption.before.startMs, 'the cue times');
});

test('every item has the diff of its own command alone, not of the items before it', async () => {
  const f = jobFixture();
  await storeProposal(f, [GOOD.pace, GOOD.music, GOOD.cut, GOOD.caption]);
  const { items } = view(f).proposal;
  assert.equal(items.length, 4);
  for (const item of items) {
    assert.ok(Array.isArray(item.diff) && item.diff.length > 0, `${item.kind}: ${JSON.stringify(item.diff)}`);
    for (const d of item.diff) assert.ok([item.kind, null].includes(d.command), `${item.kind} item holds a change made by ${d.command}`);
  }
  assert.ok(kindsOf(items[1]).includes('audio'));
  assert.ok(kindsOf(items[2]).includes('cut'));
  assert.ok(!kindsOf(items[3]).includes('cut') && !kindsOf(items[3]).includes('audio'), 'the caption alone');
});

test('a diff that cannot be made leaves the field out of that item only', async () => {
  const f = jobFixture();
  const { jobId } = await storeProposal(f, [GOOD.pace, GOOD.music, GOOD.caption]);
  tamper(f.db, jobId, (stored) => ({ ...stored, items: stored.items.map((it, i) => (i === 1 ? { ...it, ask: { type: 'music.set', volumeDb: 'loud' } } : i === 2 ? { ...it, ask: null } : it)) }));
  const { items } = view(f).proposal;
  assert.equal(items.length, 3, 'the proposal still reads');
  assert.ok(Array.isArray(items[0].diff));
  assert.ok(!('diff' in items[1]) && !('diff' in items[2]), 'the two that fail have no diff field');
  assert.equal(items[1].kind, 'music.set', 'and the rest of the item is as before');
});

test('the diff is added on read and never stored: the stored result is unchanged and under the 64 KB cap', async () => {
  const f = jobFixture();
  const { jobId, result } = await storeProposal(f, [GOOD.pace, GOOD.music, GOOD.cut, GOOD.caption]);
  const before = f.db.get('SELECT result_json FROM jobs WHERE id = ?', jobId).result_json;
  view(f);
  const after = f.db.get('SELECT result_json FROM jobs WHERE id = ?', jobId).result_json;
  assert.equal(after, before);
  assert.ok(!/"diff"/.test(after));
  assert.ok(Buffer.byteLength(after) <= MAX_RESULT_BYTES, `${Buffer.byteLength(after)} bytes`);
  assert.ok(!result.items.some((it) => 'diff' in it));
});

test('a stored proposal over the size bound gets no diffs at all', async () => {
  const f = jobFixture();
  const { jobId } = await storeProposal(f, [GOOD.pace, GOOD.caption]);
  assert.ok(Array.isArray(view(f).proposal.items[0].diff), 'under the bound: diffs');
  tamper(f.db, jobId, (stored) => ({ ...stored, skipped: Array.from({ length: 12 }, (_, i) => ({ index: i, reason: 'x'.repeat(300), kind: null, target: null })), reply: 'y'.repeat(300) }));
  const small = view(f).proposal;
  assert.ok(Array.isArray(small.items[0].diff), 'twelve long reasons are still under the bound');
  tamper(f.db, jobId, (stored) => ({ ...stored, items: stored.items.map((it) => ({ ...it, command: { ...it.command, pad: 'z'.repeat(policy.DIFF_MAX_RESULT_BYTES) } })) }));
  const big = view(f).proposal;
  assert.equal(big.items.length, 2, 'it is still shown');
  assert.ok(big.items.every((it) => !('diff' in it)), 'but without diffs');
  assert.ok(MAX_RESULT_BYTES > policy.DIFF_MAX_RESULT_BYTES, 'the bound is below the stored cap');
});

test('only a READY proposal gets diffs: an accepted, a skipped and a stale one do not', async () => {
  const f = jobFixture();
  const { jobId } = await storeProposal(f, [GOOD.pace, GOOD.caption]);
  assert.equal(view(f).state, 'ready');
  assert.ok(view(f).proposal.items.every((it) => Array.isArray(it.diff)));
  acceptProposal({ db: f.db, settings: settingsFor(f.db), contentId: f.contentId, proposalId: jobId, pick: [0, 1] });
  const done = view(f);
  assert.equal(done.state, 'accepted');
  assert.ok(done.proposal.items.every((it) => !('diff' in it)));
  const g = jobFixture();
  await storeProposal(g, [GOOD.pace]);
  const draft = getEditorDraft(g.db, g.contentId);
  commandEditorDraft(g.db, g.contentId, draft.rev, { type: 'sfx.set', volumeDb: -25 });
  const stale = view(g);
  assert.equal(stale.state, 'stale');
  assert.ok(stale.proposal.items.every((it) => !('diff' in it)));
});

const addRender = (f, scenes) => f.db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES ('rnd_diff', ?, ?, 'succeeded', 60, ?, ?)", f.contentId, f.version.id, JSON.stringify({ scenes }), new Date().toISOString());

test('the render of the base version gives the old time ranges; a render that does not fit this draft is left out, not an error', async () => {
  const f = jobFixture();
  addRender(f, ['hook', 's1', 's2', 's3', 's4', 'cta'].map((sceneId, i) => ({ sceneId, start: i * 10, end: i * 10 + 10 })));
  await storeProposal(f, [GOOD.cut]);
  const cut = view(f).proposal.items[0].diff.find((d) => d.kind === 'cut');
  assert.ok(cut.oldRange && cut.oldRange.to > cut.oldRange.from, JSON.stringify(cut.oldRange));
  const g = jobFixture();
  addRender(g, [{ sceneId: 'a-point-this-draft-does-not-have', start: 0, end: 5 }]);
  await storeProposal(g, [GOOD.cut, GOOD.caption]);
  const items = view(g).proposal.items;
  assert.ok(items.every((it) => Array.isArray(it.diff) && it.diff.length > 0), 'retried without the render\'s points and length');
  assert.equal(items[0].diff.find((d) => d.kind === 'cut').oldRange, null, 'no old time ranges without a fitting render');
});

test('the route sends the diff too (GET /proposal, with the settings the route has)', async () => {
  const f = jobFixture();
  await storeProposal(f, [GOOD.caption]);
  const router = createRouter();
  registerEditorPropose(router, { db: f.db, secrets: f.secrets, getSettings: () => settingsFor(f.db) });
  const out = await callRoute(router, 'GET', `/api/content/${f.contentId}/editor/proposal`);
  assert.equal(out.status, 200);
  assert.equal(out.data.proposal.items[0].diff.find((d) => d.kind === 'captions_text').before.text, 'Gemni is the free AI');
});

test('the view without settings still works (the diff context does not need them)', async () => {
  const f = jobFixture();
  await storeProposal(f, [GOOD.caption]);
  assert.ok(Array.isArray(proposalView(f.db, f.contentId).proposal.items[0].diff));
});

test('plainStrings: markup in any string of a diff is removed; the owner\'s own words, links included, stay', () => {
  const items = [{ kind: 'captions_text', before: { text: 'see example.com/x <b>now</b> & more' }, after: { text: 'Gemini <img src=x onerror=alert(1)> is free' }, words: [{ op: 'removed', text: '<script>' }, { op: 'same', text: 'free' }], cueIndex: 3, checkAgainstVoice: true, at: { type: 'none' } }];
  const clean = text.plainStrings(items);
  const json = JSON.stringify(clean);
  assert.ok(!/[<>]|onerror|script/.test(json), json);
  assert.match(clean[0].before.text, /now/);
  assert.equal(clean[0].after.text.includes('Gemini'), true);
  assert.equal(clean[0].cueIndex, 3);
  assert.equal(clean[0].checkAgainstVoice, true);
  assert.deepEqual(clean[0].at, { type: 'none' });
  assert.equal(text.plainStrings([{ before: { text: 'visit example.com now' } }])[0].before.text, 'visit example.com now', 'a link without markup is the owner\'s own text');
  assert.equal(text.plainStrings(null), null);
  assert.equal(text.plainStrings(5), 5);
});
