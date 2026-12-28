// The opening title of his own recording stands as long as it takes to read, and nothing pops up over him that he did not ask for: the same in
// the video, in the Edit screen's plan and in the fingerprint. A video made from a script keeps what it had.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { LONGEST_CLIP, titleLine, titleSeconds } from '../public/v5/features/edit/title.rule.js';
import { previewPlan } from '../public/v5/features/edit/fx.plan.model.js';
import { COLD_OPEN_MAX_S } from '../src/content/cold-open.js';
import { hookLineOf } from '../src/qc/hook.js';
import { aboveHim } from '../src/media/above-him.js';
import { sceneBeats } from '../src/media/beats.js';
import { openingSeconds } from '../src/content/editor-plan.js';
import { nowIso } from '../src/core/util.js';
import { fingerprintFixes, renderSettings, titleIn, titleMost, titleSpan } from '../src/media/render.js';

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

test('after a clip that opens the video the title has its full time, also in a section that starts in the first point without that clip', () => {
  assert.deepEqual(titleIn(HIS, { coldOpenEnd: 3 }), { start: 3, most: 5.5 });
  const section = (range, coldOpenEnd = 0) => { const { start, most } = titleIn(HIS, { coldOpenEnd, range }); return titleSpan({ start, hookEnd: 9, openedAt: range.openedAt, most }); };
  assert.deepEqual(section({ openedAt: 2.5, coldOpen: 3 }), { start: 0.5, end: 3 }, 'the video shows it from 3 to 5.5 seconds');
  assert.deepEqual(section({ openedAt: 4, coldOpen: 3 }), { start: 0, end: 1.5 });
  assert.equal(section({ openedAt: 6, coldOpen: 3 }), null);
  assert.deepEqual(section({ openedAt: 1 }), { start: 0, end: 1.5 }, 'no clip opens it');
  assert.deepEqual(titleIn(SCRIPT, { coldOpenEnd: 2, range: { openedAt: 1, coldOpen: 3 } }), { start: 2, most: 5 }, 'a video from a script as before');
});

/** What Edit takes for busy and for split, in frames, over a talk of 12 seconds in one point. `clock`: what the join's plan adds to it. */
function inEdit(pkg, clock = {}, settings = {}) {
  const words = Array.from({ length: 24 }, (_, i) => ({ i, text: 'baat', start: i / 2, end: i / 2 + 0.4, kept: true, line: 0 }));
  let seen = null;
  const doc = { takeId: 't', words, lines: [{ id: 'hook:1' }], recording: pkg.generation.provider === 'recording' };
  const times = { starts: words.map((w) => w.start), ends: words.map((w) => w.end), end: 12, pieces: [{ from: 0, to: 12, at: 0, rate: 1 }] };
  previewPlan({ planFootage: (plan) => { seen = plan; return { parts: [], notes: [] }; }, effects: {} }, { doc, clock: { ...times, ...clock }, pkg: { ...pkg, takePlan: { lines: [{ id: 'hook:1', sceneId: 'hook' }] } }, settings }, []);
  const flat = (list) => list.map((r) => [r.startFrame, r.startFrame + r.frames]);
  return { busy: flat(seen.busy), splits: flat(seen.clip.splits) };
}
const CLIP = { broll: { kind: 'stock', assetId: 'ast_clip' } };

test('Edit says the title is on screen just as long', () => {
  assert.deepEqual(inEdit(HIS), { busy: [[0, 75]], splits: [] });
  assert.deepEqual(inEdit(SCRIPT), { busy: [[0, 150]], splits: [] });
});

test('a clip that opens the video: Edit has the title after it, as the video, and never says it is gone too early', () => {
  const his = { ...HIS, scenes: [SCENES[0], { ...SCENES[1], ...CLIP }] };
  assert.deepEqual(inEdit(his, { coldOpen: 3 }), { busy: [[90, 165]], splits: [[0, 90]] }, 'as the plan of the join says');
  assert.deepEqual(inEdit(his, { coldOpen: 0 }), { busy: [[0, 75]], splits: [] }, 'its file is not here');
  assert.equal(LONGEST_CLIP, COLD_OPEN_MAX_S);
  assert.deepEqual(inEdit(his), { busy: [[0, 165]], splits: [] }, 'until the plan is there: the longest it can be');
  assert.deepEqual(inEdit({ ...his, coldOpen: null }).busy, [[0, 75]], 'he switched it off');
  assert.deepEqual(inEdit(his, {}, { production: { coldOpen: 'off' } }).busy, [[0, 75]], 'or off in Setup');
  assert.deepEqual(inEdit({ ...his, generation: SCRIPT.generation }, { coldOpen: 3 }), { busy: [[0, 150]], splits: [] }, 'a video from a script as before');
});

test('the plan knows the clip that opens the video before his takes are joined for the first time too', () => {
  const db = freshDb('recording-title-first');
  const settings = settingsFor(db);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, created_at) VALUES ('ast_stock', 'stock_video', ?, 'clip.mp4', 'x', 'user_upload', 'owned', ?)", fileURLToPath(import.meta.url), nowIso());
  const words = 'Aaj ki baat yahi hai doston.'.split(' ').map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 }));
  const line = { id: 'l1', sceneId: 'hook', text: SCENES[0].narration, start: 0, end: 4 };
  const plan = { edit: { lines: [line], words, markers: [4], seconds: 8 }, geometry: { segments: [], shifts: {} } };
  const joined = { ...HIS, takePlan: { engine: 'lines', lines: [] }, scenes: [SCENES[0], scene('p1', { broll: { kind: 'stock', assetId: 'ast_stock' } })] };
  const { mode: _mode, assetId: _assetId, ...presenter } = joined.presenter;
  const seconds = openingSeconds(db, settings, joined, plan);
  assert.ok(seconds >= 1, String(seconds));
  assert.equal(openingSeconds(db, settings, { ...joined, presenter }, plan), seconds);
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
