// "Keep this look and sound" on the Edit screen: what is kept, what is not, the offer on a video with no look of its own, and the presses on the real Edit route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hasOwn, keptOf, nameProblem, newestOf, useKept } from '../public/v5/features/edit/keep.view.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { baseProject } from './edit-diff-helpers.js';
import { open } from './v5-edit-route-kit.js';

const PRESETS = '/api/editor/presets';
const DESK = { id: 'pre_1', name: 'Desk', settings: { captions: { highlightStyle: 'highlighter' }, mix: { musicDb: -6 } }, updatedAt: '2026-01-02T00:00:00Z' };
const plain = () => { const pkg = baseProject().package; return { ...pkg, editSettings: undefined }; };

test('kept: the look of the captions, the fades, the levels and the card style; never his words, the caption times or the tune', () => {
  const pkg = { cardStyle: 'pink', editSettings: { captions: { highlightStyle: 'box', cues: [{}], lines: [{}] }, music: { assetId: 'a', enabled: true, mute: false, fadeIn: 1 }, mix: { voiceDb: 2 } } };
  assert.deepEqual(keptOf(pkg), { settings: { captions: { highlightStyle: 'box' }, music: { fadeIn: 1 }, mix: { voiceDb: 2 } }, cardStyle: 'pink' });
  assert.equal(hasOwn({ editSettings: { captions: { lines: [{}] }, music: { assetId: 'a', enabled: true } } }), false, 'a fixed word and a tune are not a look');
  const used = applyEditorCommand({ package: plain() }, useKept(DESK), {}).project.package;
  assert.equal(used.editSettings.captions.highlightStyle, 'highlighter');
  assert.equal(used.editSettings.mix.musicDb, -6);
  assert.equal(newestOf([DESK, { ...DESK, id: 'pre_2', updatedAt: '2026-02-01T00:00:00Z' }]).id, 'pre_2');
  assert.match(nameProblem(' desk ', [DESK]), /already have one called desk/);
  assert.match(nameProblem('  ', []), /Type a name/);
});

test('a video with no look of its own: the one he kept last is offered first; one press uses it, and the offer goes', async (t) => {
  const p = await open(t, { pkg: plain(), reads: { [PRESETS]: () => [DESK] } });
  assert.match(p.shown('#e-fold'), /data-cs="kept:pre_1"><b>Use Desk<\/b>[\s\S]*data-cs="open:captions"/);
  await p.click({ cs: 'open:captions' });
  assert.match(p.shown('#e-cs'), /<span>Desk<\/span><button [^>]*data-cs="kept:pre_1" aria-label="Use this one: Desk">Use this one</, 'the name stands once in the list');
  await p.click({ cs: 'kept:pre_1' });
  assert.equal(p.truth().editSettings.captions.highlightStyle, 'highlighter');
  assert.doesNotMatch(p.shown('#e-fold'), /kept:pre_1/);
  const own = await open(t, { reads: { [PRESETS]: () => [DESK] } });
  assert.doesNotMatch(own.shown('#e-fold'), /kept:pre_1/, 'a video that has its own look');
  const stale = await open(t, { pkg: plain(), stale: true, reads: { [PRESETS]: () => [DESK] } });
  assert.doesNotMatch(stale.shown('#e-fold'), /kept:pre_1/);
});

test('a look he picked a moment before is in what he keeps', async (t) => {
  const p = await open(t, { pkg: plain(), reads: { [PRESETS]: () => [] } });
  await p.click({ cs: 'open:captions' });
  await p.click({ cs: 'keep:ask' });
  p.node('#e-keep-name').value = 'Calm';
  p.hold();
  p.click({ cap: 'bold' });
  p.click({ cs: 'keep:save' });
  await p.release();
  const kept = p.writes.filter((w) => w.path === PRESETS);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].body.settings.captions.highlightStyle, 'highlighter');
});

test('he keeps this one under a name: asked for in the panel, saved once, said; no name, a name he has, and a refusal say what to do', async (t) => {
  let list = [DESK];
  const p = await open(t, { reads: { [PRESETS]: () => list }, realCommands: false });
  await p.click({ cs: 'open:sound' });
  await p.click({ cs: 'keep:ask' });
  assert.match(p.shown('#e-cs'), /id="e-keep-name"/);
  const field = p.node('#e-keep-name');
  await p.click({ cs: 'keep:save' });
  assert.match(p.shown('#e-cs'), /Type a name first/);
  field.value = 'Desk';
  await p.click({ cs: 'keep:save' });
  assert.match(p.shown('#e-cs'), /already have one called Desk/);
  assert.equal(p.writes.length, 0);
  field.value = 'Calm';
  p.refuseWrite(1, 507, { code: 'disk_full', message: 'The disk is full.' });
  await p.click({ cs: 'keep:save' });
  assert.match(p.shown('#e-cs'), /could not be kept: The disk is full\. Try again/);
  p.hold();
  p.click({ cs: 'keep:save' });
  await p.click({ cs: 'keep:save' });
  list = [...list, { ...DESK, id: 'pre_2', name: 'Calm' }];
  await p.release();
  assert.equal(p.writes.length, 2, 'a double press keeps it once');
  assert.equal(p.writes[1].body.name, 'Calm');
  assert.equal(p.writes[1].body.settings.music.assetId, undefined);
  assert.match(p.shown('#e-cs'), /Kept as Calm/);
});
