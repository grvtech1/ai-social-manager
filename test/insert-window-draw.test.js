// B1 / S4: the section preview draws editor cards the way the master does, behind the same switch and the same gate
// (src/content/editor-window-preview.js). With the switch OFF, with nothing to draw, or for an approved or scheduled
// video, the package handed to the render and both keys of a section preview (requestKey, windowKey) are exactly what
// they were before B1: those two are compared with the pre-B1 formulas written out below (the fixture's ids are random,
// so no stored hash could be compared). With cards on, only the inserts inside the window are handed over and
// `cardsV` marks the key. Real frames of a section with a card are the trace (test/editor-insert-trace.test.js).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { canonicalJson, newId, nowIso, sha256 } from '../src/core/util.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { takesOf } from '../src/content/takes-job.js';
import * as windowPreview from '../src/content/editor-window-preview.js';
import { sliceEdit, windowOf } from '../src/edit/window.js';
import { FPS } from '../src/edit/cut.js';
import { placing } from '../src/media/his-place.js';
import { PREVIEW } from '../src/media/render.js';
import { windowFixture, handEdit } from './editor-window-fixture.js';

const SHIFT = 0.12; // take B's transcript runs this early
const FROM = 3.5;
const LENGTH = 10;
// The window (output 3-12 s) is two parts of handEdit: take A's file 5-10 s (ctx:1), then take B's file 1-5 s (ctx:2).
// (An insert is told apart by its take and first word, as the editor keeps them: one per take and first word.)
const card = (takeId, from, to, text, extra = {}) => ({ takeId, fromWord: Math.round(from * 2), toWord: Math.round(from * 2) + 2, from, to, look: 'text', by: 'owner', text, ...extra });

/** The planner stub: handEdit plus its cut geometry (a core inside each part) and the takes' shifts. */
function planned(f, { geometry = true } = {}) {
  const edit = handEdit(f.takeA, f.takeB);
  if (!geometry) return { story: { pieces: [] }, edit };
  const shifts = { [f.takeA]: 0, [f.takeB]: SHIFT };
  return { story: { pieces: [] }, edit, shifts, geometry: { segments: edit.segments.map((s) => ({ ...s, wordsIn: s.in + 0.03, wordsOut: s.out - 0.1 })), speed: edit.speed, shifts } };
}

/** The video of the window fixture with `inserts(f)` in its draft and the switch as given (undefined: as the defaults have it). */
function fixture({ inserts = () => [], editorCards } = {}) {
  const f = windowFixture({ settingsPatch: { production: { voice: { provider: 'upload' }, ...(editorCards === undefined ? {} : { editorCards }) } } });
  const list = inserts(f);
  if (list.length) {
    const pkg = currentVersion(f.db, f.item.id).package;
    addVersion(f.db, f.item.id, { ...pkg, editSettings: { ...(pkg.editSettings ?? {}), inserts: list } }, { createdBy: 'test' });
    f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id); // the draft made for the first version: open a new one on this version
    f.rev = getEditorDraft(f.db, f.item.id).rev;
  }
  return f;
}
// Two cards inside the window, three outside it (the hook, the end, and words of take B the video does not use).
const drawable = (f) => [card(f.takeA, 6, 7, 'Inside A'), card(f.takeB, 2, 3, 'Inside B'), card(f.takeA, 1, 2, 'In the hook'), card(f.takeA, 14, 15, 'In the end'), card(f.takeB, 8, 9, 'Not used')];

function stubs(f, plan = planned) {
  const calls = { render: [] };
  return {
    calls,
    deps: {
      plan: async () => plan(f),
      match: async () => ({ nudged: { gain: 1, du: 0, dv: 0, db: 0 } }),
      join: async (args) => { fs.writeFileSync(args.out, 'window join'); return { file: args.out, seconds: 5, matched: {}, batches: 1 }; },
      render: async (args) => {
        calls.render.push(args);
        const renderId = newId('rnd');
        const dir = path.join(paths.media, args.contentId, renderId);
        fs.mkdirSync(dir, { recursive: true });
        const video = path.join(dir, 'final.mp4');
        fs.writeFileSync(video, 'preview');
        f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, created_at) VALUES (?, ?, 'ver_stub', 'range_preview', ?, ?, 5, ?)", renderId, args.contentId, dir, video, nowIso());
        return { renderId, reused: false, durationSeconds: 5 };
      },
    },
  };
}
const run = (f, deps) => windowPreview.renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from: FROM, length: LENGTH, deps });
const requestKey = (f) => windowPreview.windowRequest(f.db, f.settings, f.item.id, { rev: f.rev, from: FROM, length: LENGTH }).requestKey;
const draftPackage = (f) => getEditorDraft(f.db, f.item.id).project.package;

// ---- the keys as the build before B1 made them ----

/** Settings as that build had them: no production.editorCards, and no later switch either. */
const asBefore = (settings) => {
  const { editorCards: _cards, footageEffects: _effects, footageHim: _him, ...production } = settings.production;
  const { encoder: _encoder, ...hardware } = settings.hardware;
  return { ...settings, production, hardware };
};

/** requestKey exactly as editor-window-preview.js made it before B1. */
function keyBefore(f) {
  const takes = takesOf(f.db, f.item.id).map((t) => ({ id: t.id, path: t.path, sha256: t.sha256, meta: t.meta_json }));
  return sha256(canonicalJson({ v: windowPreview.WINDOW_PREVIEW_VERSION, from: windowPreview.roundFrom(FROM), length: LENGTH, pkg: draftPackage(f), takes, settings: asBefore(f.settings) }));
}

/** windowKey exactly as editor-window-preview.js made it before B1, for the planner stub's plan. */
function windowKeyBefore(f) {
  const { edit } = planned(f);
  const takeRows = Object.fromEntries(takesOf(f.db, f.item.id).map((t) => [t.id, t]));
  const win = windowOf(edit, windowPreview.roundFrom(FROM), LENGTH);
  const part = sliceEdit(edit, win);
  const mini = windowPreview.miniPackage(draftPackage(f), part, { edit, t0: win.f0 / FPS });
  const take = (id) => ({ path: takeRows[id]?.path, sha256: takeRows[id]?.sha256, lufs: takeRows[id]?.meta?.takeLook?.lufs ?? null });
  const segments = part.segments.map((s) => ({ ...s, take: take(s.takeId) }));
  const { above, head } = placing({ db: f.db, settings: f.settings, version: currentVersion(f.db, f.item.id), pkg: draftPackage(f) }); // his place came with version 3
  const whole = edit.segments.map((s) => ({ takeId: s.takeId, in: s.in, out: s.out, frames: s.frames, take: take(s.takeId) }));
  return sha256(canonicalJson({ v: windowPreview.WINDOW_PREVIEW_VERSION, frames: [win.f0, win.f1], segments, whole, speed: part.speed, words: part.words, lines: mini.lines, markers: mini.markers, pkg: mini.pkg, place: { above, head }, settings: asBefore(f.settings), preview: PREVIEW }));
}

test('no inserts at all: both keys are the pre-B1 keys (the new schema default production.editorCards: false must not move a saved key)', async () => {
  const f = fixture();
  assert.equal(requestKey(f), keyBefore(f), 'requestKey');
  const { deps } = stubs(f);
  assert.equal((await run(f, deps)).key, windowKeyBefore(f), 'windowKey');
});

// ---- CK1: switch off, nothing to draw, or a video that may no longer change: both keys and the package are as before ----

test('CK1 (a): switch OFF with drawable inserts in the draft: both keys equal the pre-B1 keys, and the render is handed every insert', async () => {
  const f = fixture({ inserts: drawable, editorCards: false });
  const all = draftPackage(f).editSettings.inserts;
  assert.equal(all.length, 5);
  assert.equal(requestKey(f), keyBefore(f), 'requestKey');
  const { calls, deps } = stubs(f);
  assert.equal((await run(f, deps)).key, windowKeyBefore(f), 'windowKey');
  assert.deepEqual(calls.render[0].packageHint.editSettings.inserts, all, 'the package exactly as today: unfiltered');
});

test('CK1 (b): switch ON but nothing drawable in the draft (none, a 3D card, a card without text): both keys equal the pre-B1 keys', async () => {
  const variants = { none: () => [], 'a 3D card': (f) => [card(f.takeA, 6, 7, 'Three D', { look: '3d' })], 'a card without text': (f) => [card(f.takeA, 6, 7, undefined)] };
  for (const [name, inserts] of Object.entries(variants)) {
    const f = fixture({ inserts, editorCards: true });
    assert.equal(requestKey(f), keyBefore(f), `${name}: requestKey`);
    const { calls, deps } = stubs(f);
    assert.equal((await run(f, deps)).key, windowKeyBefore(f), `${name}: windowKey`);
    assert.deepEqual(calls.render[0].packageHint.editSettings?.inserts ?? [], draftPackage(f).editSettings?.inserts ?? [], `${name}: handed over as they are`);
  }
});

test('CK1 (c): a video that is approved, or scheduled, gets no cards in a section either: keys and package as before, whatever the switch says', async () => {
  for (const state of ['approved', 'scheduled', 'uploading', 'published']) {
    const f = fixture({ inserts: drawable, editorCards: true });
    f.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, f.item.id);
    assert.equal(requestKey(f), keyBefore(f), `${state}: requestKey`);
    const { calls, deps } = stubs(f);
    assert.equal((await run(f, deps)).key, windowKeyBefore(f), `${state}: windowKey`);
    assert.equal(calls.render[0].packageHint.editSettings.inserts.length, 5, `${state}: the package is not filtered`);
  }
});

test('WINDOW_PREVIEW_VERSION moves only for a change every kept preview must pick up (4: a file above him comes in and goes as in the finished video, and no green stripes over him, 28 Dec); the cards have their own version', () => {
  assert.equal(windowPreview.WINDOW_PREVIEW_VERSION, 4);
  assert.equal(windowPreview.WINDOW_CARDS_VERSION, 1);
});

// ---- keySettings ----

test('keySettings: never holds production.editorCards, whether it is on, off or absent; nothing else changes; the settings are not touched', () => {
  const base = { production: { autoZoom: true, voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' } };
  for (const production of [{ ...base.production }, { ...base.production, editorCards: false }, { ...base.production, editorCards: true }]) {
    const settings = { ...base, production };
    const frozen = JSON.stringify(settings);
    assert.deepEqual(windowPreview.keySettings(settings), base);
    assert.equal(JSON.stringify(settings), frozen, 'a copy, not an edit');
  }
});

// ---- the switch ON, a drawable insert, a version that may still change ----

test('cards ON: requestKey is the pre-B1 key plus cardsV alone, and differs from the switch-off key', async () => {
  const f = fixture({ inserts: drawable, editorCards: true });
  const settings = asBefore(f.settings);
  const takes = takesOf(f.db, f.item.id).map((t) => ({ id: t.id, path: t.path, sha256: t.sha256, meta: t.meta_json }));
  const expected = sha256(canonicalJson({ v: windowPreview.WINDOW_PREVIEW_VERSION, from: windowPreview.roundFrom(FROM), length: LENGTH, pkg: draftPackage(f), takes, settings, cardsV: windowPreview.WINDOW_CARDS_VERSION }));
  assert.equal(requestKey(f), expected);
  assert.notEqual(requestKey(f), keyBefore(f));
});

test('cards ON: only the inserts that land inside the window are handed to the render, as saved (no field added), in their order', async () => {
  const f = fixture({ inserts: drawable, editorCards: true });
  const all = draftPackage(f).editSettings.inserts;
  const { calls, deps } = stubs(f);
  const out = await run(f, deps);
  const handed = calls.render[0].packageHint.editSettings.inserts;
  assert.deepEqual(handed.map((i) => i.text), ['Inside A', 'Inside B'], 'the hook, the end and the take B words the video does not use are left out');
  assert.deepEqual(handed, [all[0], all[1]], 'unchanged objects');
  assert.notEqual(out.key, windowKeyBefore(f), 'windowKey: a card preview has its own key');
  assert.deepEqual(draftPackage(f).editSettings.inserts, all, 'the draft is not touched');
});

test('guard (green before and after) cards ON: the window clip the render is handed carries the cut geometry the cards are placed on', async () => {
  const f = fixture({ inserts: drawable, editorCards: true });
  const { calls, deps } = stubs(f);
  await run(f, deps);
  const joined = JSON.parse(calls.render[0].presenterOverride.meta_json).joinedFrom;
  assert.deepEqual(joined.shifts, { [f.takeA]: 0, [f.takeB]: SHIFT });
  assert.ok(joined.segments.every((s) => Number.isFinite(s.f0) && Number.isFinite(s.wordsIn)));
});

test('cards ON, a plan without geometry (a clip made before cards): no insert is handed over, since none can be placed; the key still says cards', async () => {
  const f = fixture({ inserts: drawable, editorCards: true });
  const { calls, deps } = stubs(f, (x) => planned(x, { geometry: false }));
  await run(f, deps);
  assert.equal('inserts' in (calls.render[0].packageHint.editSettings ?? {}), false, 'no list at all: the package schema wants at least one insert in it');
  assert.notEqual(requestKey(f), keyBefore(f));
});

test('guard (green before and after) the same section again is answered from the kept preview; turning the switch on makes a new one (its key differs), and the draft being the same', async () => {
  const off = fixture({ inserts: drawable, editorCards: false });
  const offStubs = stubs(off);
  const first = await run(off, offStubs.deps);
  const again = await run(off, offStubs.deps);
  assert.equal(again.reused, true);
  assert.equal(offStubs.calls.render.length, 1);
  const on = fixture({ inserts: drawable, editorCards: true });
  const onStubs = stubs(on);
  const second = await run(on, onStubs.deps);
  assert.notEqual(second.key, first.key);
  assert.equal((await run(on, onStubs.deps)).reused, true);
  assert.equal(onStubs.calls.render.length, 1);
});

test('miniPackage: without the cards option the package is exactly as before (same editSettings object); with it only the inserts inside the window stay', () => {
  const f = fixture({ inserts: drawable, editorCards: true });
  const { edit, geometry } = planned(f);
  const win = windowOf(edit, 3.5, 10);
  const part = sliceEdit(edit, win);
  const pkg = draftPackage(f);
  const plain = windowPreview.miniPackage(pkg, part, { edit, t0: win.f0 / FPS });
  assert.equal(plain.pkg.editSettings, pkg.editSettings, 'untouched: the very same object');
  const cards = windowPreview.miniPackage(pkg, part, { edit, t0: win.f0 / FPS, cards: { geometry: windowPreview.windowGeometry(geometry, win) } });
  assert.deepEqual(cards.pkg.editSettings.inserts.map((i) => i.text), ['Inside A', 'Inside B']);
  assert.equal('inserts' in (windowPreview.miniPackage(pkg, part, { edit, t0: win.f0 / FPS, cards: { geometry: null } }).pkg.editSettings ?? {}), false, 'no geometry: none can be placed, so no list');
  assert.deepEqual(plain.lines, cards.lines);
  assert.equal(pkg.editSettings.inserts.length, 5, 'the input package keeps all of them');
});

test('miniPackage: when no insert lands in the window the section package has no `inserts` key (an empty list is invalid), and its other editSettings stay', () => {
  const f = fixture({ inserts: drawable, editorCards: true });
  const { edit, geometry } = planned(f);
  const win = windowOf(edit, 3.5, 10);
  const part = sliceEdit(edit, win);
  const pkg = draftPackage(f);
  const withOther = { ...pkg, editSettings: { ...pkg.editSettings, inserts: [], zoom: 'keep' } };
  const none = windowPreview.miniPackage(withOther, part, { edit, t0: win.f0 / FPS, cards: { geometry: windowPreview.windowGeometry(geometry, win) } });
  assert.equal('inserts' in none.pkg.editSettings, false);
  assert.equal(none.pkg.editSettings.zoom, 'keep', 'the other settings are untouched');
  const alone = windowPreview.miniPackage({ ...pkg, editSettings: { inserts: pkg.editSettings.inserts } }, part, { edit, t0: win.f0 / FPS, cards: { geometry: null } });
  assert.equal('editSettings' in alone.pkg, false, 'an editSettings left empty is dropped, as clearing the last insert does');
});
