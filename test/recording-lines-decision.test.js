// What a first edit remembers about each line and one decision for many lines (`lines.decision`): why a line left by
// itself and which line says it again (takePlan.cuts), the lines it asks about (takePlan.marks), and his "keep it" on an
// asked line, so that it is not asked again. Made-up sentences only.
import { defaultSettings, freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { packageFromTakes, placeholderPackage } from '../src/content/recording-package.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { applyEditorCommand, createEditProject, parseEditorCommand } from '../src/content/edit-project.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { missed, take } from './first-edit-helpers.js';

const settings = Object.freeze(defaultSettings());
const keep = { use: true, reason: null, sameAs: null };
const aside = { use: false, reason: 'aside', sameAs: null };
const HELLO = 'aaj dukaan ke ek kaam ki baat';
const BILL = 'dukaan ka invoice printer se nikalta hai';
const CARE = 'रोज़ सुबह दुकान खोलकर printer साफ़ करो';
const MONEY = 'grahak ko paisa wapas turant milta';
const ASIDE = 'yeh Paytm wala camera theek hai na';
const SECOND = 'woh Amazon wala parcel aaya kya';
const END = 'agle hafte phir milenge dosto';

function built(takes, answer = null) {
  const edit = firstEdit({ takes, answer });
  const pkg = packageFromTakes(placeholderPackage({ title: 'My recording', language: 'hinglish', settings }), { takes, edit });
  const check = validatePackage(withDelivery(pkg));
  assert.ok(check.ok, JSON.stringify(check.issues?.slice(0, 5)));
  return check.value;
}
/** One take with two asked lines. */
const asked = () => built([take('a', [HELLO, BILL, ASIDE, CARE, SECOND, MONEY, END])], [keep, keep, aside, keep, aside, keep, keep]);
const lineOf = (pkg, text) => pkg.takePlan.lines.find((l) => l.text === `${text}.`);
const markOf = (pkg, text) => pkg.takePlan.marks.find((m) => m.lineId === lineOf(pkg, text).id);
const many = (project, lineIds, decision) => applyEditorCommand(project, { type: 'lines.decision', lineIds, decision }).project;

test('a line that left by itself says why, and which staying line says it again', () => {
  const answer = [keep, { use: false, reason: 'slip', sameAs: null }, keep, keep, keep, keep];
  const pkg = built([take('a', [HELLO, 'haan okay', BILL]), take('b', [BILL, CARE, MONEY])], answer);
  const [filler, told] = pkg.takePlan.lines.filter((l) => l.status === 'dropped');
  const staying = pkg.takePlan.lines.find((l) => l.text === `${BILL}.` && l.status === 'kept');
  assert.deepEqual(pkg.takePlan.cuts, [{ lineId: filler.id, why: 'filler' }, { lineId: told.id, why: 'again', like: staying.id }]);
});

test('one command cuts several lines, and his keep is remembered on an asked line', () => {
  const project = createEditProject(withDelivery(asked()));
  const ids = project.package.takePlan.marks.map((m) => m.lineId);
  assert.equal(ids.length, 2);
  const cut = many(project, ids, 'drop').package;
  assert.ok(ids.every((id) => cut.takePlan.lines.find((l) => l.id === id).decision === 'drop'));
  assert.ok(cut.takePlan.marks.every((m) => !m.kept), 'cut, not kept');
  const back = many(createEditProject(cut), ids, null).package;
  assert.ok(back.takePlan.lines.every((l) => l.status === 'kept'));
  assert.deepEqual(back.takePlan.marks, project.package.takePlan.marks.map((m) => ({ ...m, kept: true })));
  assert.ok(many(createEditProject(back), [ids[0]], 'drop').package.takePlan.marks.find((m) => m.lineId === ids[0]).kept === undefined);
});

test('keeping an asked line that was never cut is remembered too, by either command', () => {
  const project = createEditProject(withDelivery(asked()));
  const first = lineOf(project.package, ASIDE).id;
  const second = lineOf(project.package, SECOND).id;
  const one = applyEditorCommand(project, { type: 'line.decision', lineId: first, decision: null }).project;
  assert.equal(markOf(one.package, ASIDE).kept, true);
  assert.equal(markOf(one.package, SECOND).kept, undefined);
  assert.equal(markOf(many(one, [second], null).package, SECOND).kept, true);
});

test('what nobody understood: kept it plays at its place, left out it is not asked about again, and Undo is one step', () => {
  const pkg = built([take('a', [HELLO, BILL, missed(14), CARE, MONEY])]);
  const project = createEditProject(withDelivery(pkg));
  const [{ lineId }] = project.package.takePlan.marks;
  const now = (p) => [p.package.takePlan.lines.find((l) => l.id === lineId).status, p.package.takePlan.marks];
  assert.deepEqual(now(project), ['dropped', [{ lineId, ask: 'unheard' }]]);
  for (const send of [(p, d) => many(p, [lineId], d), (p, decision) => applyEditorCommand(p, { type: 'line.decision', lineId, decision }).project]) {
    assert.deepEqual(now(send(project, null)), ['kept', [{ lineId, ask: 'unheard', kept: true }]]);
    assert.deepEqual(now(send(project, 'drop')), ['dropped', [{ lineId, ask: 'unheard', cut: true }]], 'it was out already: his answer is what changes');
    assert.deepEqual(now(send(send(project, null), 'drop')), ['dropped', [{ lineId, ask: 'unheard', cut: true }]]);
    assert.deepEqual(now(send(send(project, 'drop'), null)), ['kept', [{ lineId, ask: 'unheard', kept: true }]]);
  }
});

test('the command refuses as a whole when a point would lose its last line, and names the line', () => {
  const project = createEditProject(withDelivery(asked()));
  const point = project.package.takePlan.lines.filter((l) => l.sceneId === project.package.scenes[0].id);
  const other = lineOf(project.package, SECOND).id;
  const ids = [...new Set([other, ...point.map((l) => l.id)])];
  assert.throws(() => many(project, ids, 'drop'), (e) => e.status === 422 && e.message.includes(point.at(-1).text.slice(0, 30)) && /only line of point 1/.test(e.message));
  assert.ok(project.package.takePlan.lines.every((l) => l.status === 'kept'));
  assert.throws(() => parseEditorCommand({ type: 'lines.decision', lineIds: [], decision: 'drop' }), (e) => e.status === 422);
  assert.throws(() => parseEditorCommand({ type: 'lines.decision', lineIds: Array.from({ length: 201 }, (_, i) => `l${i}`), decision: null }), (e) => e.status === 422);
});

test('many lines are one step in the history, with one Undo', () => {
  const pkg = asked();
  const db = freshDb();
  const item = createContentItem(db, { title: pkg.topic.title, series: pkg.topic.series, pillar: pkg.topic.pillar });
  addVersion(db, item.id, pkg, { createdBy: 'recording' });
  const opened = getEditorDraft(db, item.id);
  const lineIds = opened.project.package.takePlan.marks.map((m) => m.lineId);
  const cut = commandEditorDraft(db, item.id, opened.rev, { type: 'lines.decision', lineIds, decision: 'drop' });
  assert.equal(cut.history.length, 1);
  assert.deepEqual(cut.history[0].commandKinds, ['lines.decision']);
  const undone = undoEditorDraft(db, item.id, cut.rev);
  assert.deepEqual(undone.project.package.takePlan, opened.project.package.takePlan);
});
