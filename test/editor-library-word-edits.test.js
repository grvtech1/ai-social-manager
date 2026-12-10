// P1C PR C2 review fixes: a preset never carries this video's inserts; a packaged project names the takes its word edits use.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { listEditorPresets, referencedAssets, saveEditorPreset } from '../src/content/editor-library.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { baseProject } from './edit-diff-helpers.js';

const insert = { takeId: 'tk_a', fromWord: 0, toWord: 3, from: 0, to: 1.9, look: 'text', by: 'owner' };

test('a saved preset leaves out the inserts', () => {
  const db = freshDb('preset-inserts');
  const saved = saveEditorPreset(db, { name: 'Calm', settings: { captions: { style: 'chunk' }, inserts: [insert] } });
  assert.equal(saved.settings.inserts, undefined);
  assert.equal(listEditorPresets(db)[0].settings.inserts, undefined);
  assert.equal(saved.settings.captions.style, 'chunk');
  db.close();
});

test('preset.apply refuses inserts (the preset schema has none)', () => {
  const project = createEditProject(baseProject().package);
  assert.throws(() => applyEditorCommand(project, { type: 'preset.apply', editSettings: { inserts: [insert] } }), /The editor command is invalid/);
  assert.ok(applyEditorCommand(project, { type: 'preset.apply', editSettings: { captions: { style: 'kinetic' } } }).project);
});

test('referencedAssets names the takes of word cuts and inserts', () => {
  const pkg = baseProject().package;
  const withEdits = {
    ...pkg,
    takePlan: { ...pkg.takePlan, lines: [], points: [], wordCuts: [{ takeId: 'tk_cut', ranges: [{ firstWord: 1, lastWord: 1, from: 0.5, to: 0.9 }] }] },
    editSettings: { ...pkg.editSettings, inserts: [{ ...insert, takeId: 'tk_card' }] },
  };
  const ids = referencedAssets(withEdits);
  assert.ok(ids.includes('tk_cut'));
  assert.ok(ids.includes('tk_card'));
});
