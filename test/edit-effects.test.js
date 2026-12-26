// Footage effects, the data: editSettings.effects, the commands effect.set / move / clear, the draft path and the switch.
// The data layer knows no effect: the engine's registry checks settings and fills defaults.
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { applyEditorCommand, parseEditorCommand } from '../src/content/edit-project.js';
import { effectNotes } from '../src/content/edit-effects.js';
import { packageSchema, renderFingerprintInput, validatePackage } from '../src/content/package-schema.js';
import { applyEditorDraft, commandEditorDraft, commandsEditorDraft, getEditorDraft, redoEditorDraft, resetEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { referencedAssets, saveEditorPreset } from '../src/content/editor-library.js';
import { keySettings } from '../src/content/editor-window-preview.js';
import { readEffect } from '../src/footage-fx/registry.js';
import { getSettings, settingsSchema, updateSettings } from '../src/core/settings.js';
import { canonicalJson, newId, nowIso, sha256 } from '../src/core/util.js';
import { defaultSettings } from './helpers.js';
import { TAKE, WORDS, context, makePackage, openDb, seedVideo, wordIndex } from './caption-anchors-helpers.js';

before(() => openDb('edit-effects'));

const base = () => ({ package: makePackage() });
const go = (project, command, ctx = {}) => applyEditorCommand(project, command, { ...context(), ...ctx }).project;
const on = (word, extra = {}) => ({ type: 'effect.set', effect: 'zoom', takeId: TAKE, firstWord: wordIndex(word), lastWord: wordIndex(word), ...extra });
const effects = (project) => project.package.editSettings?.effects ?? [];
const one = () => go(base(), on('released'));

test('effect.set adds an effect on words: the server writes the id, version, anchor, defaults and who', () => {
  const start = base();
  const out = go(start, on('released'));
  const i = wordIndex('released');
  assert.deepEqual(effects(out), [{
    id: 'fx1', effect: 'zoom', v: 1,
    anchor: { sceneId: 's3', takeId: TAKE, firstWord: i, lastWord: i, from: WORDS[i].start, to: WORDS[i].end, heard: 'released', lead: 0, lag: 0 },
    params: { size: 'medium' }, by: 'owner',
  }]);
  assert.equal(start.package.editSettings, undefined, 'the input is not changed');
  const two = go(out, on('Water', { effect: 'whip' }));
  assert.deepEqual(effects(two).map((e) => [e.id, e.effect, e.params]), [['fx1', 'zoom', { size: 'medium' }], ['fx2', 'whip', {}]]);
});

test('effect.set with an id changes only what is sent; another effect starts from its own defaults', () => {
  const big = go(one(), { type: 'effect.set', id: 'fx1', params: { size: 'big' } });
  assert.deepEqual(effects(big)[0].params, { size: 'big' });
  assert.deepEqual(effects(big)[0].anchor, effects(one())[0].anchor);
  assert.deepEqual(effects(go(big, { type: 'effect.set', id: 'fx1', params: {} }))[0].params, { size: 'big' }, 'a merge, never a reset to the default');
  const whip = go(big, { type: 'effect.set', id: 'fx1', effect: 'whip' });
  assert.deepEqual([effects(whip)[0].effect, effects(whip)[0].params], ['whip', {}]);
});

test('effect.move puts it on other words; effect.clear takes it off and leaves no empty key', () => {
  const moved = go(one(), { type: 'effect.move', id: 'fx1', takeId: TAKE, firstWord: wordIndex('Water'), lastWord: wordIndex('reaches') });
  assert.deepEqual([effects(moved)[0].anchor.sceneId, effects(moved)[0].anchor.heard], ['s2', 'water reaches']);
  const gone = go(moved, { type: 'effect.clear', id: 'fx1' });
  assert.equal(gone.package.editSettings, undefined);
});

test('refusals are one plain sentence', () => {
  const cut = go(base(), { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: wordIndex('released'), lastWord: wordIndex('released') }], cut: true });
  const cases = [
    [base(), on('released', { effect: 'sparkle' }), /does not know this effect/],
    [base(), on('released', { params: { size: 'huge' } }), /do not fit Zoom in/],
    [base(), on('released', { params: { speed: 2 } }), /do not fit Zoom in/],
    [base(), { type: 'effect.set', effect: 'zoom' }, /Choose an effect and the words/],
    [base(), on('released', { lastWord: wordIndex('Gardens') }), /words inside kept sentences of one point/],
    [cut, on('released'), /at least one word you kept/],
    [one(), on('released'), /These words already have Zoom in/],
    [one(), { type: 'effect.set', id: 'fx1', takeId: TAKE, firstWord: 0, lastWord: 0 }, /move it/i],
    [one(), { type: 'effect.clear', id: 'fx9' }, /Effect/],
    [{ package: { ...makePackage(), takePlan: undefined } }, on('released'), /Choose the takes first/],
  ];
  for (const [project, command, sentence] of cases) assert.throws(() => go(project, command), sentence, JSON.stringify(command));
});

test('at most 12 effects', () => {
  const words = ['Seeds', 'sleep', 'inside', 'tiny', 'brown', 'shells', 'Roots', 'wake', 'first', 'underground', 'quietly', 'Water'];
  const full = words.reduce((project, word) => go(project, on(word)), base());
  assert.equal(effects(full).length, 12);
  assert.throws(() => go(full, on('reaches')), /at most 12 effects/);
});

test('who made it comes from the server; a rule or the AI never changes one of his', () => {
  const ai = go(base(), on('released', { why: 'A <b>number</b> lands' }), { author: 'ai' });
  assert.deepEqual([effects(ai)[0].by, effects(ai)[0].why], ['ai', 'A number lands']);
  assert.equal(effects(go(base(), on('released', { why: 'mine' })))[0].why, undefined);
  const his = go(ai, { type: 'effect.set', id: 'fx1', params: { size: 'big' } });
  assert.deepEqual([effects(his)[0].by, effects(his)[0].why], ['owner', undefined]);
  for (const author of ['ai', 'rules']) {
    for (const command of [{ type: 'effect.set', id: 'fx1', params: { size: 'big' } }, { type: 'effect.clear', id: 'fx1' }, { type: 'effect.move', id: 'fx1', takeId: TAKE, firstWord: 0, lastWord: 0 }]) {
      assert.throws(() => go(one(), command, { author }), /made by you/, `${author} ${command.type}`);
    }
  }
  for (const extra of [{ by: 'owner' }, { v: 1 }, { anchor: {} }]) assert.throws(() => parseEditorCommand(on('released', extra)), /invalid/);
});

// ---- the schema knows no effect ----
const withEffects = (list) => validatePackage({ ...makePackage(), editSettings: { effects: list } });
const stored = () => structuredClone(effects(one())[0]);

test('an effect of a newer app, or one this app does not know, opens as it is; it is not drawn and says why', () => {
  const unknown = { ...stored(), id: 'fx2', effect: 'sparkle', params: { glow: 0.5, colours: ['red'], wide: true, box: { x: 1 } } };
  const newer = { ...stored(), v: 7, params: { size: 'medium', feel: 'soft' } };
  const checked = withEffects([newer, unknown]);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.value.editSettings.effects, [newer, unknown]);
  const project = { package: checked.value };
  assert.deepEqual(effectNotes(project.package).map((n) => [n.id, n.drawn, n.message]), [
    ['fx1', false, 'This effect was made by a newer version of the app, so it is not drawn.'],
    ['fx2', false, 'This app does not know this effect, so it is not drawn.'],
  ]);
  assert.throws(() => go(project, { type: 'effect.set', id: 'fx1', params: { size: 'big' } }), /newer version/);
  assert.equal(effects(go(project, { type: 'effect.clear', id: 'fx2' })).length, 1, 'it can be taken off');
  const moved = go(project, { type: 'effect.move', id: 'fx1', takeId: TAKE, firstWord: 0, lastWord: 0 });
  assert.deepEqual([effects(moved)[0].v, effects(moved)[0].params], [7, newer.params], 'moving keeps its settings');
});

test('the list: 1 to 12, ids once, plain small settings, no stray field', () => {
  const item = stored();
  const bad = [
    [],
    Array.from({ length: 13 }, (_, i) => ({ ...item, id: `fx${i + 1}` })),
    [item, item],
    [{ ...item, extra: 1 }],
    [{ ...item, params: { a: null } }],
    [{ ...item, params: ['a'] }],
    [{ ...item, params: { a: 'x'.repeat(201) } }],
    [{ ...item, params: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 'y'.repeat(150)])) }],
    [{ ...item, by: 'me' }],
  ];
  for (const list of bad) assert.equal(withEffects(list).ok, false, JSON.stringify(list).slice(0, 200));
});

test('readEffect: defaults filled, older settings migrated, a failing migrate never throws', () => {
  const registry = {
    fade: { version: 2, name: 'Fade', defaults: { speed: 1, soft: true }, params: z.object({ speed: z.number(), soft: z.boolean() }).strict(), migrate: (p, from) => (from === 1 ? { speed: p.fast ? 2 : 1 } : p) },
    bad: { version: 2, name: 'Bad', defaults: {}, params: z.object({}).strict(), migrate: () => { throw new Error('no'); } },
  };
  assert.deepEqual(readEffect({ effect: 'fade', v: 1, params: { fast: true } }, registry).params, { speed: 2, soft: true });
  assert.deepEqual(readEffect({ effect: 'fade', v: 2 }, registry).params, { speed: 1, soft: true });
  assert.match(readEffect({ effect: 'fade', v: 3, params: {} }, registry).refuse, /newer version/);
  assert.match(readEffect({ effect: 'bad', v: 1, params: {} }, registry).refuse, /cannot be read/);
  assert.match(readEffect({ effect: 'constructor', v: 1 }, registry).refuse, /does not know/);
});

// ---- old videos keep their fingerprint; nothing is drawn yet ----
const key = (pkg) => sha256(canonicalJson(renderFingerprintInput(pkg, { r: 1 })));
// recorded with the code before effects existed
const GOLDEN = {
  plain: '5793ca8520f35d5fee081cf056ffc7e8b69a14238c375265e2fb9e06a65e557c',
  captions: '3a614abba7c180657b3d2e53dda97ba741ec5df885f0ea45a16c97c3306be5ae',
  empty: '8111dd565eaf79f6298c15c80cc2ac105182c01a28b0f8b7b258c7f5f4a2fef5',
};

test('a package without effects keeps the fingerprint it had; effects are not in it while nothing draws them', () => {
  const pkg = makePackage();
  const captions = { captions: { style: 'kinetic' } };
  const list = effects(one());
  assert.equal(key(pkg), GOLDEN.plain);
  assert.equal(key({ ...pkg, editSettings: captions }), GOLDEN.captions);
  assert.equal(key({ ...pkg, editSettings: {} }), GOLDEN.empty);
  assert.equal(key({ ...pkg, editSettings: { effects: list } }), GOLDEN.plain);
  assert.equal(key({ ...pkg, editSettings: { ...captions, effects: list } }), GOLDEN.captions);
});

test('a preset never carries effects, and a packed project keeps the take an effect stands on', () => {
  const list = effects(one());
  assert.throws(() => parseEditorCommand({ type: 'preset.apply', editSettings: { effects: list } }), /invalid/);
  assert.equal(saveEditorPreset(openDb('edit-effects-preset'), { name: 'Look', settings: { effects: list, captions: { style: 'chunk' } } }).settings.effects, undefined);
  const bare = { ...makePackage(), takePlan: undefined, editSettings: { effects: [{ ...list[0], anchor: { ...list[0].anchor, takeId: 'tk_only_here' } }] } };
  assert.ok(referencedAssets(bare).includes('tk_only_here'));
});

test('production.footageEffects: on by default, a boolean, loads as on from an older file, moves no preview key', () => {
  assert.equal(defaultSettings().production.footageEffects, true);
  const old = structuredClone(defaultSettings());
  delete old.production.footageEffects;
  assert.equal(settingsSchema.parse(old).production.footageEffects, true);
  assert.equal(settingsSchema.safeParse({ ...old, production: { ...old.production, footageEffects: 'yes' } }).success, false);
  assert.deepEqual(keySettings({ production: { footageEffects: true, editorCards: true, motion: 'none' } }), { production: { motion: 'none' } });
});

// ---- the draft: undo, redo, apply, reset, and one Undo step for a run of slider steps ----
async function draft(name) {
  const video = await seedVideo(name);
  const send = (command) => commandEditorDraft(video.db, video.item.id, getEditorDraft(video.db, video.item.id).rev, command);
  return { ...video, send, read: () => getEditorDraft(video.db, video.item.id) };
}
const size = (value, id = 'fx1') => ({ type: 'effect.set', id, params: { size: value } });
const sizeOf = (d) => d.project.package.editSettings?.effects?.[0]?.params.size;

test('the draft path: set, undo, redo, a batch by the rules, apply, reset', async () => {
  const d = await draft('fx-draft-path');
  const set = d.send(on('released'));
  assert.deepEqual([effects(set.project)[0].by, set.effectNotes], ['owner', undefined]);
  assert.equal(effects(undoEditorDraft(d.db, d.item.id, set.rev).project).length, 0);
  assert.equal(effects(redoEditorDraft(d.db, d.item.id, d.read().rev).project).length, 1);
  const batch = commandsEditorDraft(d.db, d.item.id, { commands: [on('Water', { why: 'A new point' })], by: 'rules', expectedRev: d.read().rev });
  assert.equal(effects(batch.project)[1].by, 'rules');
  const cut = d.send({ type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: wordIndex('released'), lastWord: wordIndex('released') }], cut: true });
  assert.deepEqual(cut.effectNotes, [{ id: 'fx1', effect: 'zoom', drawn: false, message: 'Its words were cut' }]);
  const applied = applyEditorDraft(d.db, getSettings(d.db), d.item.id, d.read().rev);
  assert.equal(applied.version.package.editSettings.effects.length, 2);
  d.send(size('big', 'fx2'));
  assert.equal(effects(resetEditorDraft(d.db, d.item.id, d.read().rev).project)[1].params.size, 'medium');
});

test('a reason the last render filed stays only while the effects, the points and the words are as they were', async () => {
  const d = await draft('fx-draft-rendered');
  d.send(on('released'));
  const applied = applyEditorDraft(d.db, getSettings(d.db), d.item.id, d.read().rev);
  const note = { id: 'fx1', effect: 'zoom', drawn: false, message: 'No room for it here' };
  d.db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', 30, ?, ?)",
    newId('rnd'), d.item.id, applied.version.id, JSON.stringify({ footageNotes: [note] }), nowIso());
  assert.deepEqual(d.read().effectNotes, [note]);
  d.send(on('Water'));
  assert.equal(d.read().effectNotes, undefined, 'another effect changes what fits');
  undoEditorDraft(d.db, d.item.id, d.read().rev);
  assert.deepEqual(d.read().effectNotes, [note], 'and back');
  d.send({ type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: wordIndex('Water'), lastWord: wordIndex('Water') }], cut: true });
  assert.equal(d.read().effectNotes, undefined, 'a cut moves every time after it');
});

test('slider steps on one setting are one Undo step', async () => {
  const d = await draft('fx-draft-slider');
  d.send(on('released'));
  for (const value of ['small', 'big', 'small']) d.send(size(value));
  const slid = d.read();
  assert.deepEqual([slid.history.length, sizeOf(slid)], [2, 'small']);
  d.send(size('medium'));
  assert.equal(d.read().history.length, 1, 'back where it started: no step is left');
  for (const value of ['big', 'small']) d.send(size(value));
  assert.equal(sizeOf(undoEditorDraft(d.db, d.item.id, d.read().rev)), 'medium', 'back to before the slider moved');
  assert.equal(sizeOf(redoEditorDraft(d.db, d.item.id, d.read().rev)), 'small');
});

test('a later change, another effect or a step in between starts a new Undo step', async () => {
  const d = await draft('fx-draft-steps');
  d.send(on('released'));
  d.send(on('Water'));
  d.send(size('big'));
  d.send(size('small', 'fx2'));
  assert.equal(d.read().history.length, 4, 'two effects');
  const row = d.db.get('SELECT commands_json FROM edit_drafts WHERE content_id = ?', d.item.id);
  const log = JSON.parse(row.commands_json);
  log.at(-1).at = new Date(Date.now() - 4000).toISOString();
  d.db.run('UPDATE edit_drafts SET commands_json = ? WHERE content_id = ?', JSON.stringify(log), d.item.id);
  d.send(size('big', 'fx2'));
  assert.equal(d.read().history.length, 5, 'four seconds later');
  undoEditorDraft(d.db, d.item.id, d.read().rev);
  d.send(size('medium', 'fx2'));
  assert.equal(d.read().history.length, 5, 'after Undo the next step stands on its own');
});

test('the effects behind him are switched off: no new one is saved, one he has can still be moved and removed', async () => {
  const d = await draft('fx-draft-behind');
  const word = () => on('released', { effect: 'wallword', params: { word: 'GO' } });
  assert.throws(() => d.send(word()), /switched off, so this was not added/);
  d.send(on('Water'));
  assert.throws(() => d.send({ type: 'effect.set', id: 'fx1', effect: 'freeze' }), /switched off, so this was not added/);
  const settings = getSettings(d.db);
  const turn = (footageHim) => updateSettings(d.db, { ...settings, production: { ...settings.production, footageHim } });
  turn(true);
  d.send(word());
  turn(false);
  const i = wordIndex('released');
  d.send({ type: 'effect.set', id: 'fx2', params: { word: 'NOW' } });
  d.send({ type: 'effect.move', id: 'fx2', takeId: TAKE, firstWord: i + 1, lastWord: i + 1 });
  assert.equal(effects(d.send({ type: 'effect.clear', id: 'fx2' }).project).length, 1);
});

test('packageSchema still reads a package made before effects', () => {
  assert.equal(packageSchema.safeParse(makePackage()).success, true);
});

test('Undo then Redo ends a slider run: the next step keeps the redone value within reach', async () => {
  const d = await draft('fx-draft-redo');
  d.send(on('released'));
  d.send(size('big'));
  undoEditorDraft(d.db, d.item.id, d.read().rev);
  redoEditorDraft(d.db, d.item.id, d.read().rev);
  d.send(size('small'));
  assert.equal(d.read().history.length, 3);
  assert.equal(sizeOf(undoEditorDraft(d.db, d.item.id, d.read().rev)), 'big');
});

test('very deep settings are refused, never an exception of the reader', () => {
  const deep = Array.from({ length: 20000 }).reduce((inner) => [inner], 1);
  assert.throws(() => parseEditorCommand(on('released', { params: { k: deep } })), /invalid/);
  assert.equal(withEffects([{ ...stored(), params: { k: deep } }]).ok, false);
  assert.equal(withEffects([{ ...stored(), params: { k: { a: [{ b: 1 }] } } }]).ok, true, 'small lists and objects are fine');
});

test('a stamp\'s own word is accepted, kept and moved with it; a longer one is refused where the command comes in', () => {
  const stamp = go(base(), on('released', { effect: 'stamp', params: { word: 'FOURTEEN LTRS.' } }));
  assert.equal(effects(stamp)[0].params.word, 'FOURTEEN LTRS.');
  assert.doesNotThrow(() => validatePackage(stamp.package));
  const moved = go(stamp, { type: 'effect.move', id: 'fx1', takeId: TAKE, firstWord: wordIndex('Water'), lastWord: wordIndex('reaches') });
  assert.equal(effects(moved)[0].params.word, 'FOURTEEN LTRS.');
  const recoloured = go(moved, { type: 'effect.set', id: 'fx1', params: { colour: 'navy' } });
  assert.deepEqual([effects(recoloured)[0].params.word, effects(recoloured)[0].params.colour], ['FOURTEEN LTRS.', 'navy']);
  const tooLong = 'FIFTEEN LETTERS';
  assert.equal(tooLong.length, 15);
  assert.throws(() => go(base(), on('released', { effect: 'stamp', params: { word: tooLong } })), /do not fit Stamp/);
  assert.throws(() => go(stamp, { type: 'effect.set', id: 'fx1', params: { word: tooLong } }), /do not fit Stamp/);
  assert.throws(() => go(base(), on('released', { effect: 'stamp', params: { word: 7 } })), /do not fit Stamp/);
});
