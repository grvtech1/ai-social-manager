import test from 'node:test';
import assert from 'node:assert/strict';
import { productionNotes } from '../src/scripting/production-notes.js';

const narration = 'Aapki website ka version hosting provider se abhi check karo';
const card = (id) => ({ id, role: 'explanation', narration, broll: { kind: 'motion', motion: { type: 'quote', text: narration } } });
const pkg = (scenes) => ({ presenter: { mode: 'none' }, scenes });

test('repeated text-only lecture exposes concrete plan gaps and never reports creator approval', () => {
  const out = productionNotes(pkg([card('a'), card('b'), card('c')]));
  assert.deepEqual(out.notes.find((n) => n.id === 'visual.repeated-cards').sceneIds, ['a', 'b', 'c']);
  assert.ok(out.notes.some((n) => n.id === 'visual.proof-late'));
  assert.equal(out.notes.filter((n) => n.id === 'visual.repeats-narration').length, 3);
  assert.ok(out.notes.every((n) => n.status === 'needs-review'));
});

test('a real screen action breaks the repeated-card run and supplies early proof', () => {
  const screen = { id: 'screen', narration, role: 'demo', broll: { kind: 'recording', assetId: 'screen1' } };
  const out = productionNotes(pkg([card('a'), screen, card('c')]));
  assert.ok(!out.notes.some((n) => n.id === 'visual.repeated-cards'));
  assert.ok(!out.notes.some((n) => n.id === 'visual.proof-late'));
  assert.ok(!out.notes.some((n) => n.id === 'visual.demo-needs-screen'));
});

test('estimated reading burden and a demo replaced with graphics remain visible', () => {
  const out = productionNotes(pkg([{ ...card('a'), role: 'demo', narration: 'Check karo', broll: { kind: 'motion', motion: { type: 'quote', text: 'A long article needs more time to read while somebody explains a different thing.' } } }]));
  assert.ok(out.notes.some((n) => n.id === 'visual.reading-load'));
  assert.ok(out.notes.some((n) => n.id === 'visual.demo-needs-screen'));
});

test('camera face-only delivery is not falsely flagged as missing documentary proof', () => {
  const out = productionNotes({ presenter: { mode: 'camera' }, scenes: [{ id: 'a', narration }] });
  assert.deepEqual(out.notes, []);
});
