// R5 P4: the ONE new editor command kind, scene.look ("only your face on this point": the page or card is taken off it, as the
// storyboard's face choice does). Every other chat op uses a kind the editor already had. The kind is pure, switched on only with
// settings.aiEdit.proposals, never offered to the AI, and its rollback consequence is shown against the REAL code from before this phase.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-chat-rewire-kind.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { paths } from '../src/config.js';
import { applyEditorCommand, editorCommandSchema, parseEditorCommand } from '../src/content/edit-project.js';
import { commandEditorDraft, commandsEditorDraft } from '../src/content/edit-drafts.js';
import { AI_KINDS, aiCommandSchema } from '../src/content/edit-propose/schema.js';
import { draftOf, say, sceneOf, storyboardVideo } from './edit-chat-rewire-helpers.js';

const LOOK = { type: 'scene.look', sceneId: 'when', show: 'face' };

test('the command: strict, one scene, show "face" only', () => {
  assert.deepEqual(parseEditorCommand(LOOK), LOOK);
  for (const bad of [{ ...LOOK, show: 'half' }, { ...LOOK, show: 'full' }, { ...LOOK, extra: 1 }, { type: 'scene.look', show: 'face' }, { type: 'scene.look', sceneId: '', show: 'face' }, { ...LOOK, broll: null }]) {
    assert.throws(() => parseEditorCommand(bad), /editor command is invalid/, JSON.stringify(bad));
  }
  assert.ok(editorCommandSchema.options.some((o) => o.shape.type.value === 'scene.look'));
});

test('applying it is pure: the card goes, the point is face only, the storyboard follows his pick and wants its approval again; other points and the input are untouched', () => {
  const f = storyboardVideo();
  const project = structuredClone(draftOf(f).project);
  project.package.storyboard = { madeAt: '2026-11-01T00:00:00Z', by: 'rules', approvedAt: '2026-11-01T01:00:00Z', scenes: [{ sceneId: 'when', kind: 'big', by: 'ai', why: 'a figure', notes: ['n'] }, { sceneId: 'cta', kind: 'face', by: 'rules', why: 'ask', notes: [] }] };
  const frozen = structuredClone(project);
  const { project: next } = applyEditorCommand(project, LOOK);
  assert.deepEqual(project, frozen, 'the input is not changed');
  const when = next.package.scenes.find((s) => s.id === 'when');
  assert.deepEqual([when.broll, when.layout, when.shot], [undefined, 'face', undefined]);
  assert.deepEqual(next.package.storyboard.scenes, [{ sceneId: 'when', kind: 'face', by: 'owner', why: 'Your face, as you asked.', notes: [] }, frozen.package.storyboard.scenes[1]]);
  assert.equal(next.package.storyboard.approvedAt, null);
  assert.deepEqual(next.package.scenes.filter((s) => s.id !== 'when'), frozen.package.scenes.filter((s) => s.id !== 'when'));
  assert.throws(() => applyEditorCommand(project, { ...LOOK, sceneId: 'nope' }), /not found/i);
});

test('a point that already shows his face is left as it is by the command (idempotent)', () => {
  const f = storyboardVideo();
  const project = draftOf(f).project;
  const once = applyEditorCommand(project, { ...LOOK, sceneId: 'opinion' }).project;
  assert.deepEqual(once.package.scenes.find((s) => s.id === 'opinion').broll, undefined);
  assert.deepEqual(applyEditorCommand(once, { ...LOOK, sceneId: 'opinion' }).project, once);
});

test('switched on only with settings.aiEdit.proposals: with it off the editor refuses the kind, alone or in a batch, and writes nothing', () => {
  const off = storyboardVideo({ proposals: false });
  const draft = draftOf(off);
  assert.throws(() => commandEditorDraft(off.db, off.contentId, draft.rev, LOOK), (e) => e.status === 422 && /not switched on/.test(e.message));
  assert.throws(() => commandsEditorDraft(off.db, off.contentId, { commands: [LOOK], by: 'owner', expectedRev: draft.rev }), /not switched on/);
  assert.deepEqual([draftOf(off).rev, draftOf(off).history.length], [draft.rev, 0]);
  const on = storyboardVideo();
  const next = commandEditorDraft(on.db, on.contentId, draftOf(on).rev, LOOK);
  assert.equal(sceneOf(next, 'when').broll, undefined);
});

test('never offered to the AI: not in the allow-list, refused by its strict schema', () => {
  assert.ok(!AI_KINDS.includes('scene.look'));
  assert.equal(aiCommandSchema.safeParse(LOOK).success, false);
});

// ---- rollback: the REAL code from before this phase, on the draft the new code wrote ----
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OLD_COMMIT = 'e516db2'; // the tip this phase started from
const FILES = ['edit-project.js', 'edit-history.js', 'edit-drafts.js'];

function oldSources() {
  try {
    return { sources: FILES.map((name) => execFileSync('git', ['show', `${OLD_COMMIT}:src/content/${name}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024 })) };
  } catch (error) {
    return { skip: `git or commit ${OLD_COMMIT} is not available here (${String(error.message).split('\n')[0]}); the rollback proof was not run` };
  }
}

/** The three old modules from git, loaded as one set: their own relative imports point at each other, the rest at this checkout. */
async function importOld(sources) {
  const stamp = `${process.pid}-${Date.now()}`;
  const temp = Object.fromEntries(FILES.map((name) => [`./${name}`, path.join(paths.data, `old-${stamp}-${name.replace('.js', '.mjs')}`)]));
  const point = (source) => source.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_, from, rel) => `${from}'${pathToFileURL(temp[rel] ?? path.resolve(ROOT, 'src/content', rel)).href}'`);
  FILES.forEach((name, i) => fs.writeFileSync(temp[`./${name}`], point(sources[i])));
  try { return await import(pathToFileURL(temp['./edit-drafts.js']).href); } finally { for (const file of Object.values(temp)) fs.rmSync(file, { force: true }); }
}

const { sources, skip } = oldSources();
const old = sources ? await importOld(sources) : null;
const opts = skip ? { skip } : {};

test('ROLLBACK: the old code reads a draft whose chat steps are scene.layout, pace, pauses and lines; it cannot read one that holds a scene.look step (resettable)', opts, async () => {
  const layout = storyboardVideo();
  await say(layout, 'point 2 full screen');
  const read = old.getEditorDraft(layout.db, layout.contentId);
  assert.deepEqual([read.history.length, read.history[0].type], [1, 'scene.layout'], 'a rules batch of existing kinds is read as one step');

  const look = storyboardVideo();
  await say(look, 'point 2 sirf mera chehra');
  assert.equal(draftOf(look).history[0].commandKinds[0], 'scene.look');
  assert.throws(() => old.getEditorDraft(look.db, look.contentId), (e) => e.status === 409 && /cannot be read/.test(e.message) && e.details.resettable === true);
});
