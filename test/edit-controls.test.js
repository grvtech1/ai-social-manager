// Editor 3a + 3b: his sound levels (mix.set -> editSettings.mix) and the caption place buttons (caption.place ->
// editSettings.captions.position), checked as commands, carried through a draft and Apply, shown as a diff row and read
// by the render (withEditSettings, buildAss). Nothing stored = today's output.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, defaultSettings } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { applyEditorCommand, createEditProject, parseEditorCommand } from '../src/content/edit-project.js';
import { CAPTION_PLACES } from '../src/content/edit-controls.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { buildAss } from '../src/media/captions.js';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands } from './edit-diff-helpers.js';
import { diffSummary } from '../public/js/editor-diff-lines.js';

function fixture() {
  const db = freshDb('edit-controls');
  const settings = defaultSettings();
  const item = createContentItem(db, { title: 'Controls test', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'test' });
  return { db, settings, item, version };
}
const project = () => createEditProject(packageFromIdea(getIdea('token-basics'), defaultSettings()));
const run = (p, ...commands) => commands.reduce((acc, c) => applyEditorCommand(acc, c).project, p);

test('mix.set: voice -6..+6 dB, music and effects -24..+6 dB, at least one level named', () => {
  assert.deepEqual(parseEditorCommand({ type: 'mix.set', voiceDb: 2, musicDb: -12 }), { type: 'mix.set', voiceDb: 2, musicDb: -12 });
  for (const bad of [{ voiceDb: 7 }, { voiceDb: -6.5 }, { musicDb: -25 }, { sfxDb: 7 }, {}, { musicDb: Number.NaN }, { music: 3 }]) {
    assert.throws(() => parseEditorCommand({ type: 'mix.set', ...bad }), undefined, JSON.stringify(bad));
  }
});

test('mix.set stores only non-zero levels; back to 0 everywhere removes the mix (the package is as before)', () => {
  const start = project();
  const louder = run(start, { type: 'mix.set', voiceDb: 2 }, { type: 'mix.set', musicDb: -12 });
  assert.deepEqual(louder.package.editSettings.mix, { voiceDb: 2, musicDb: -12 });
  const back = run(louder, { type: 'mix.set', voiceDb: 0, musicDb: 0 });
  assert.equal(back.package.editSettings?.mix, undefined);
  assert.deepEqual(back.package, start.package, 'nothing left behind, not even an empty editSettings');
  assert.equal(start.package.editSettings, undefined, 'the input project is never changed');
});

test('caption.place: Top / Middle / Bottom set a centred position, keeping a scale he set; Auto removes it', () => {
  assert.deepEqual(CAPTION_PLACES, { top: 0.34, middle: 0.6, bottom: 1 });
  assert.throws(() => parseEditorCommand({ type: 'caption.place', place: 'left' }));
  const start = project();
  const top = run(start, { type: 'caption.place', place: 'top' });
  assert.deepEqual(top.package.editSettings.captions.position, { x: 0.5, y: 0.34, scale: 1 });
  const scaled = run(start, { type: 'caption.position', x: 0.4, y: 0.5, scale: 1.2 }, { type: 'caption.place', place: 'bottom' });
  assert.deepEqual(scaled.package.editSettings.captions.position, { x: 0.5, y: 1, scale: 1.2 });
  const auto = run(top, { type: 'caption.place', place: 'auto' });
  assert.deepEqual(auto.package, start.package, 'Auto leaves no captions object behind');
  const styled = run(start, { type: 'captions.set', highlightStyle: 'none' }, { type: 'caption.place', place: 'middle' }, { type: 'caption.place', place: 'auto' });
  assert.deepEqual(styled.package.editSettings.captions, { highlightStyle: 'none' }, 'Auto keeps his other caption choices');
});

test('carried through the draft and Apply: the new version keeps the mix and the caption place', () => {
  const { db, settings, item } = fixture();
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, { type: 'mix.set', voiceDb: 2, musicDb: -12 });
  d = commandEditorDraft(db, item.id, d.rev, { type: 'caption.place', place: 'top' });
  assert.equal(d.dirty, true);
  const result = applyEditorDraft(db, settings, item.id, d.rev);
  assert.deepEqual(result.version.package.editSettings.mix, { voiceDb: 2, musicDb: -12 });
  assert.equal(result.version.package.editSettings.captions.position.y, 0.34);
  assert.equal(result.job.type, 'content.preview', 'levels and caption place need a new preview, not a new join');
});

test('diff: a level change is one "audio" row for mix.set with before and after levels', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'mix.set', voiceDb: 2, musicDb: -12 });
  const items = diffProjects(before, after, baseContext()).filter((i) => i.kind === 'audio');
  assert.equal(items.length, 1);
  assert.equal(items[0].labelKey, 'diff.audio.mix');
  assert.equal(items[0].command, 'mix.set');
  assert.deepEqual([items[0].before, items[0].after], [{ voiceDb: 0, musicDb: 0 }, { voiceDb: 2, musicDb: -12 }]);
});

test('diff row in simple English, in the same steps as the controls: "Your voice level: As made to 1 step louder"', () => {
  const before = baseProject();
  const [item] = diffProjects(before, afterCommands(before, { type: 'mix.set', voiceDb: 2, musicDb: -12 }), baseContext()).filter((i) => i.kind === 'audio');
  const summary = diffSummary(item);
  assert.equal(summary.title, 'Change the sound levels');
  assert.deepEqual(summary.lines, ['Your voice level: As made to 1 step louder', 'Music level: As made to 4 steps quieter']);
  const back = diffSummary({ ...item, before: { sfxDb: -6 }, after: { sfxDb: 0 } });
  assert.deepEqual(back.lines, ['Sound effects level: 2 steps quieter to As made']);
  const none = diffSummary({ ...item, before: {}, after: { voiceDb: -6, musicDb: 6, sfxDb: -24 } });
  assert.doesNotMatch(none.lines.join(' | '), /dB|\d dB|[+-]\d/, 'no dB figures: the same steps wording as the controls');
});

test('the render reads the mix from the package; no mix = the same settings object as before', () => {
  const s = defaultSettings();
  assert.equal(withEditSettings(s, { editSettings: { captions: {} } }).production.mix, undefined);
  const mixed = withEditSettings(s, { editSettings: { mix: { musicDb: -12 } } });
  assert.deepEqual(mixed.production.mix, { musicDb: -12 });
  assert.equal(s.production.mix, undefined, 'Setup is never changed');
});

const FRAME = { w: 1080, captionBottom: 1450 };
const CUE = { start: 0, end: 3, text: 'Clear of the buttons' };
const posOf = (ass) => Number(ass.split('\n').find((l) => l.startsWith('Dialogue:')).match(/\\pos\(([\d.]+),([\d.]+)\)/)?.[2] ?? Number.NaN);
const placed = (place, frame = FRAME) => {
  const pkg = run(project(), { type: 'caption.place', place }).package;
  return buildAss([CUE], { settings: withEditSettings(defaultSettings(), pkg), frame });
};

test('render: Top sits high, Bottom sits on the safe line above the app buttons, Auto keeps today\'s file', () => {
  const top = posOf(placed('top').ass);
  const bottom = posOf(placed('bottom').ass);
  assert.ok(Math.abs(top - 0.34 * 1920) < 1, `top at ${top}`);
  assert.equal(bottom, 1920 - 470, 'never below the bottom safe area');
  const today = buildAss([CUE], { settings: defaultSettings(), frame: FRAME }).ass;
  assert.equal(placed('auto').ass, today, 'golden: Auto = no position = byte-identical captions');
});

test('render: with his face measured, Top and Middle stay below the chin (never over the face)', () => {
  const face = { ...FRAME, faceTop: 300, faceBottom: 1000 };
  for (const place of ['top', 'middle']) {
    const { placements } = placed(place, face);
    const p = placements[0];
    assert.ok(p.bottom - p.height >= 1000, `${place}: block top ${p.bottom - p.height} is below the chin`);
  }
});

// Setup's smallest caption font is 40 (settings schema); a video's own override can be as small as 24.
const rendered = (pkg, setupFont) => {
  const settings = defaultSettings();
  settings.production.captions.fontSize = setupFont;
  return buildAss([CUE], { settings: withEditSettings(settings, pkg), frame: FRAME });
};

test('caption.place never makes a render fail: a small scale he set is raised so the text stays at least 24 px', () => {
  const small = run(project(), { type: 'caption.position', x: 0.4, y: 0.5, scale: 0.5 });
  for (const place of ['top', 'middle', 'bottom']) {
    const pkg = run(small, { type: 'caption.place', place }).package;
    assert.ok(pkg.editSettings.captions.position.scale >= 0.6, `${place}: scale ${pkg.editSettings.captions.position.scale}`);
    assert.doesNotThrow(() => rendered(pkg, 40), `${place} with Setup's smallest font`);
  }
  const bigger = run(small, { type: 'caption.position', x: 0.4, y: 0.5, scale: 1.2 }, { type: 'caption.place', place: 'top' }).package;
  assert.equal(bigger.editSettings.captions.position.scale, 1.2, 'a scale that is already readable is kept');
});

test('caption.place with a video caption size of 24 keeps the scale at 1 (24 px floor)', () => {
  const tiny = run(project(), { type: 'captions.set', fontSize: 24 }, { type: 'caption.position', x: 0.5, y: 0.5, scale: 0.5 });
  const pkg = run(tiny, { type: 'caption.place', place: 'middle' }).package;
  assert.equal(pkg.editSettings.captions.position.scale, 1);
  assert.doesNotThrow(() => rendered(pkg, 40));
});

test('Auto drops the scale together with the position: captions are exactly today\'s again (documented)', () => {
  const start = project();
  const scaled = run(start, { type: 'caption.position', x: 0.4, y: 0.5, scale: 1.3 }, { type: 'caption.place', place: 'auto' });
  assert.equal(scaled.package.editSettings, undefined, 'no position, no scale left behind');
  assert.equal(rendered(scaled.package, 60).ass, buildAss([CUE], { settings: (() => { const s = defaultSettings(); s.production.captions.fontSize = 60; return s; })(), frame: FRAME }).ass);
  const again = run(scaled, { type: 'caption.place', place: 'top' }).package;
  assert.equal(again.editSettings.captions.position.scale, 1, 'placing again starts from scale 1, not the old scale');
});

test('mix.set stores clean 0.1 dB values: a tiny value becomes 0 (not stored), 1e-7 never reaches the package', () => {
  const start = project();
  const tiny = run(start, { type: 'mix.set', voiceDb: 1e-7, musicDb: -2.04, sfxDb: -2.06 });
  assert.deepEqual(tiny.package.editSettings.mix, { musicDb: -2, sfxDb: -2.1 });
  const only = run(start, { type: 'mix.set', voiceDb: 1e-7 });
  assert.deepEqual(only.package, start.package, 'a level that rounds to 0 is "as made": nothing stored');
  const clean = run(start, { type: 'mix.set', musicDb: -6.000000001 }).package.editSettings.mix.musicDb;
  assert.equal(clean, -6);
});
