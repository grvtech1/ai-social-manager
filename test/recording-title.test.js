// The opening title of his own recording stands as long as it takes to read, and nothing pops up over him that he did not ask for: the same in
// the video, in the Edit screen's plan and in the fingerprint. A video made from a script keeps what it had.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { titleLine, titleSeconds } from '../public/v5/features/edit/title.rule.js';
import { previewPlan } from '../public/v5/features/edit/fx.plan.model.js';
import { hookLineOf } from '../src/qc/hook.js';
import { aboveHim } from '../src/media/above-him.js';
import { sceneBeats } from '../src/media/beats.js';
import { fingerprintFixes, renderSettings, titleMost, titleSpan } from '../src/media/render.js';

const scene = (id, over = {}) => ({ id, role: 'explanation', narration: 'Aaj ki baat yahi hai doston.', visual: { type: 'title', headline: 'Aaj ki baat' }, delivery: { cue: 'Stress "yahi" in this line.' }, claimIds: [], ...over });
const SCENES = [scene('hook', { role: 'hook' }), scene('p1')];
const made = (provider, over = {}) => ({
  language: 'hinglish', scenes: SCENES, sources: [], claims: [], cover: { text: 'Aaj ki baat' }, presenter: { mode: 'camera', assetId: 'ast_x', layout: 'face' },
  generation: { method: 'manual', provider }, ...over,
});
const [HIS, SCRIPT] = [made('recording'), made('template')];

test('a title stands as long as it takes to read and a little more, from 2.5 to 5 seconds', () => {
  assert.deepEqual(['Token', 'Token kya hai', 'Meri nayi app kaise bani', 'ek do teen char paanch chhe saat aath', 'word '.repeat(30), ''].map(titleSeconds), [2.5, 2.5, 2.9, 4.1, 5, 2.5]);
});

test('the line is the one the video draws', () => {
  assert.equal(titleLine(HIS), hookLineOf(HIS));
  assert.equal(titleLine({ ...HIS, scenes: [scene('hook', { visual: { type: 'steps' } })] }), 'Aaj ki baat', 'the words of the cover without a title of its own');
});

test('his recording: the title of the video ends then; a video from a script keeps its five seconds', () => {
  assert.equal(titleMost(HIS), titleSeconds('Aaj ki baat'));
  assert.equal(titleMost(SCRIPT), 5);
  assert.deepEqual(titleSpan({ hookEnd: 12, most: titleMost(HIS) }), { start: 0, end: 2.5 });
  assert.deepEqual(titleSpan({ hookEnd: 12, openedAt: 1, most: titleMost(HIS) }), { start: 0, end: 1.5 }, 'a section that starts in it');
  assert.equal(titleSpan({ hookEnd: 12, openedAt: 3, most: titleMost(HIS) }), null, 'or after it');
});

test('Edit says the title is on screen just as long', () => {
  const words = Array.from({ length: 24 }, (_, i) => ({ i, text: 'baat', start: i / 2, end: i / 2 + 0.4, kept: true, line: 0 }));
  const busy = (pkg) => {
    let seen = null;
    const doc = { takeId: 't', words, lines: [{ id: 'hook:1' }], recording: pkg === HIS };
    const clock = { starts: words.map((w) => w.start), ends: words.map((w) => w.end), end: 12, pieces: [{ from: 0, to: 12, at: 0, rate: 1 }] };
    previewPlan({ planFootage: (plan) => { seen = plan; return { parts: [], notes: [] }; }, effects: {} }, { doc, clock, pkg: { ...pkg, takePlan: { lines: [{ id: 'hook:1', sceneId: 'hook' }] } }, settings: {} }, []);
    return JSON.stringify(seen).match(/"what":"The opening title","startFrame":0,"frames":(\d+)/)?.[1];
  };
  assert.equal(busy(HIS), String(2.5 * 30));
  assert.equal(busy(SCRIPT), String(5 * 30));
});

test('his recording shows only the pop-ups he asked for, and keeps no room over his head for others', () => {
  const asked = scene('p2', { beats: [{ kind: 'keyword', word: 'baat', text: 'baat' }] });
  assert.equal(sceneBeats(SCENES[1], SCRIPT).length, 1, 'the app picks a word of a script');
  assert.deepEqual(sceneBeats(SCENES[1], HIS), []);
  assert.deepEqual(sceneBeats(asked, HIS), asked.beats);
  const db = freshDb('recording-title');
  const zone = (pkg) => aboveHim({ db, settings: settingsFor(db), pkg }).zone;
  assert.equal(zone(HIS), 0);
  assert.ok(zone(SCRIPT) > 0);
});

test('a finished video of his recording is made again, one from a script or on a split screen is not', () => {
  const db = freshDb('recording-title-print');
  const settings = settingsFor(db);
  const fixes = (pkg, layout = 'face') => fingerprintFixes(db, settings, pkg, layout);
  assert.equal(fixes(HIS).ownLook, true);
  for (const other of [fixes(SCRIPT), fixes(HIS, 'split'), fixes(HIS, 'full')]) assert.ok(!('ownLook' in other));
  const key = (f) => renderSettings(settings, null, HIS, null, null, null, false, null, null, f);
  assert.equal(key({ ownLook: true }).ownLook, 1);
  assert.ok(!('ownLook' in key({})));
});
