// B1 / S5b (server side): why an insert of the draft is not, or may not be, in the video. Computed when the draft is read
// (src/content/insert-notes.js, shown by the Edit screen's insert panel); nothing is saved, no schema field or editNotes
// code. ONE note per insert, the most blocking reason first:
//   off > approved > no piece left (take gone > line left out or moved > every word cut) > split layout > clip without
//   cut geometry > waits for its look (3D, Real screen, Paper). No note = the card is in the video.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { insertNotes } from '../src/content/insert-notes.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

const GEOMETRY = { engine: 'lines', speed: 1, shifts: { tk_a: 0 }, segments: [{ takeId: 'tk_a', in: 0, out: 24, f0: 0, f1: 720, frames: 720, wordsIn: 0, wordsOut: 24 }] };
const card = (fromWord, toWord, extra = {}) => ({ takeId: 'tk_a', fromWord, toWord, from: fromWord / 2, to: toWord / 2 + 0.4, look: 'text', by: 'owner', text: `Card ${fromWord}`, ...extra });
const asset = (db, item, id, kind, meta) => db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)', id, kind, `${id}.mp4`, `${id}.mp4`, 'h', 'user_upload', 'owned', item.id, nowIso(), JSON.stringify(meta));

/**
 * A video of take tk_a (and tk_b) with `inserts` over its words. Options: editorCards (the switch), layout ('face' | 'split'),
 * geometry (the clip keeps cut geometry), takes (the take rows it has), wordCuts, lines (a patch for takePlan.lines by id).
 */
function world({ inserts = [card(2, 4)], editorCards = true, layout = 'face', geometry = true, takes = ['tk_a', 'tk_b'], wordCuts = null, lines = {} } = {}) {
  const db = freshDb('insert-notes');
  const settings = settingsFor(db, { production: { editorCards } });
  const item = createContentItem(db, { title: 'Notes', series: 'ai-in-30', pillar: 'tutorial' });
  asset(db, item, 'ast_joined', 'presenter_video', { joinedFrom: geometry ? GEOMETRY : { engine: 'lines', tight: true } });
  for (const id of takes) asset(db, item, id, 'take_video', { takeLook: { seconds: 24 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: takeWords(48) } });
  const base = baseProject().package;
  const takePlan = { ...base.takePlan, lines: base.takePlan.lines.map((l) => ({ ...l, ...(lines[l.id] ?? {}) })), ...(wordCuts ? { wordCuts } : {}) };
  const pkg = { ...base, presenter: { ...base.presenter, layout }, takePlan, ...(inserts.length ? { editSettings: { ...base.editSettings, inserts } } : {}) };
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  const version = currentVersion(db, item.id);
  return { db, settings, item, version, pkg: version.package, notes: () => insertNotes({ db, settings: settingsFor(db), version: currentVersion(db, item.id), pkg: version.package, contentId: item.id }) };
}
const codes = (w) => w.notes().map((n) => [n.fromWord, n.code]);

test('no note: the card is in the video (switch on, face layout, geometry, its sentence kept, a word left, a version that may change)', () => {
  assert.deepEqual(world().notes(), []);
});

test('no inserts: no notes, and the draft has no insertNotes field at all (it is exactly what it was)', () => {
  const w = world({ inserts: [] });
  assert.deepEqual(w.notes(), []);
  assert.equal('insertNotes' in getEditorDraft(w.db, w.item.id), false);
});

test('line 1, the switch is off: "off" for each card that would be drawn', () => {
  const w = world({ editorCards: false, inserts: [card(2, 4), card(10, 12)] });
  assert.deepEqual(w.notes().map((n) => [n.takeId, n.fromWord, n.code]), [['tk_a', 2, 'off'], ['tk_a', 10, 'off']]);
});

test('line 2, the split layout: "split"', () => {
  assert.deepEqual(codes(world({ layout: 'split' })), [[2, 'split']]);
});

test('line 3, a clip made before cards were supported (no cut geometry): "no-geometry"', () => {
  assert.deepEqual(codes(world({ geometry: false })), [[2, 'no-geometry']]);
});

test('line 4, an approved or scheduled video: "approved" with how many cards are not in it (all, when its render did not record any)', () => {
  const w = world({ inserts: [card(2, 4), card(10, 12), card(20, 22)] });
  w.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", w.item.id);
  assert.deepEqual(w.notes().map((n) => [n.fromWord, n.code, n.count]), [[2, 'approved', 3], [10, 'approved', 3], [20, 'approved', 3]]);
  w.db.run("UPDATE content_items SET state = 'scheduled' WHERE id = ?", w.item.id);
  assert.equal(w.notes()[0].code, 'approved');
});

test('line 4: the cards its render recorded as drawn are in the video and get no note; the count is the others', () => {
  const w = world({ inserts: [card(2, 4), card(10, 12), card(20, 22)] });
  w.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", w.item.id);
  const render = (state, insertCards, at) => w.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, timings_json, created_at) VALUES (?, ?, ?, ?, 'd', 'v.mp4', 5, ?, ?)", newId('rnd'), w.item.id, w.version.id, state, JSON.stringify({ insertCards }), at);
  render('succeeded', [{ takeId: 'tk_a', fromWord: 10 }], '2026-01-01T00:00:00.000Z');
  assert.deepEqual(w.notes().map((n) => [n.fromWord, n.code, n.count]), [[2, 'approved', 2], [20, 'approved', 2]]);
  render('failed', [], '2026-01-02T00:00:00.000Z');
  assert.equal(w.notes().length, 2, 'only a render that succeeded counts');
});

test('line 4: a post that is waiting (not cancelled) also keeps the video as it is; a cancelled one does not', () => {
  const w = world();
  const post = (platform, state) => w.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, ?, ?, 'apr_x', ?, 'publish', ?, ?)", newId('pst'), w.item.id, platform, w.version.id, state, nowIso(), nowIso());
  post('youtube', 'cancelled');
  assert.deepEqual(w.notes(), []);
  post('instagram', 'pending');
  assert.equal(w.notes()[0].code, 'approved');
});

test('line 5a, the take it was made on is no longer in the video: "take-gone"', () => {
  assert.deepEqual(codes(world({ takes: ['tk_b'] })), [[2, 'take-gone']]);
});

test('line 5b, its line is left out, or now comes from another take: "line-out"', () => {
  assert.deepEqual(codes(world({ lines: { 'hook:1': { status: 'dropped' } } })), [[2, 'line-out']], 'left out');
  assert.deepEqual(codes(world({ lines: { 'hook:1': { takeId: 'tk_b' } } })), [[2, 'line-out']], 'now from another take');
});

test('line 5c, every word under it was cut: "all-cut"; one word left means no note', () => {
  const cut = (a, b) => [{ takeId: 'tk_a', ranges: [{ firstWord: a, lastWord: b, from: a / 2, to: b / 2 + 0.4 }] }];
  assert.deepEqual(codes(world({ wordCuts: cut(2, 4) })), [[2, 'all-cut']]);
  assert.deepEqual(codes(world({ wordCuts: cut(1, 5) })), [[2, 'all-cut']], 'a cut that covers more');
  assert.deepEqual(world({ wordCuts: cut(2, 3) }).notes(), []);
});

test('line 6, a look that waits: "waits-3d", "waits-screen", "waits-paper" (even with the switch off: they would not be drawn anyway)', () => {
  for (const [look, code] of [['3d', 'waits-3d'], ['screen', 'waits-screen'], ['paper', 'waits-paper']]) {
    assert.deepEqual(codes(world({ inserts: [card(2, 4, { look, text: undefined })], editorCards: false })), [[2, code]], look);
  }
});

test('ORDER: a card that matches several reasons shows only the most blocking one', () => {
  const cut = [{ takeId: 'tk_a', ranges: [{ firstWord: 2, lastWord: 4, from: 1, to: 2.4 }] }];
  assert.deepEqual(codes(world({ editorCards: false, layout: 'split' })), [[2, 'off']], 'switch off + split');
  assert.deepEqual(codes(world({ editorCards: false, takes: ['tk_b'] })), [[2, 'off']], 'switch off + take gone');
  const approvedAndCut = world({ wordCuts: cut });
  approvedAndCut.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", approvedAndCut.item.id);
  assert.deepEqual(approvedAndCut.notes().map((n) => [n.fromWord, n.code]), [[2, 'approved']], 'approved + every word cut');
  assert.deepEqual(codes(world({ wordCuts: cut, takes: ['tk_b'], layout: 'split', geometry: false })), [[2, 'take-gone']], 'take gone + every word cut + split + no geometry');
  assert.deepEqual(codes(world({ wordCuts: cut, lines: { 'hook:1': { status: 'dropped' } }, layout: 'split' })), [[2, 'line-out']], 'line left out + every word cut + split');
  assert.deepEqual(codes(world({ wordCuts: cut, layout: 'split', geometry: false })), [[2, 'all-cut']], 'every word cut + split + no geometry');
  assert.deepEqual(codes(world({ layout: 'split', geometry: false })), [[2, 'split']], 'split + no geometry');
  for (const n of world({ editorCards: false, layout: 'split', geometry: false, wordCuts: cut, inserts: [card(2, 4), card(10, 12)] }).notes()) assert.deepEqual(Object.keys(n).sort(), ['code', 'fromWord', 'takeId'], 'one plain note per card');
});

test('each card has its own note: a card in a kept sentence is not shown the reason of another', () => {
  const w = world({ inserts: [card(2, 4), card(18, 20)], lines: { 's2:1': { status: 'dropped' } } });
  assert.deepEqual(codes(w), [[18, 'line-out']]);
});

test('the draft carries the notes (read and after a command), and saves none of it', () => {
  const w = world({ layout: 'split' });
  const read = getEditorDraft(w.db, w.item.id);
  assert.deepEqual(read.insertNotes, [{ takeId: 'tk_a', fromWord: 2, code: 'split' }]);
  const after = commandEditorDraft(w.db, w.item.id, read.rev, { type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 30, lastWord: 31 }], cut: true });
  assert.deepEqual(after.insertNotes, [{ takeId: 'tk_a', fromWord: 2, code: 'split' }]);
  const row = w.db.get('SELECT project_json, base_json, commands_json FROM edit_drafts WHERE content_id = ?', w.item.id);
  assert.doesNotMatch(row.project_json + row.base_json + row.commands_json, /insertNotes|"code":"split"/, "computed, never saved");
  w.db.close();
});

test('a stale draft (made on an older version) has no notes: the screen shows the current version, not the draft', () => {
  const w = world({ layout: 'split' });
  getEditorDraft(w.db, w.item.id);
  addVersion(w.db, w.item.id, { ...w.pkg }, { createdBy: 'test' });
  const stale = getEditorDraft(w.db, w.item.id);
  assert.equal(stale.stale, true);
  assert.equal('insertNotes' in stale, false);
});
