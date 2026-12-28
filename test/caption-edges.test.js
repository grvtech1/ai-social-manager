// The edges where the captions of the player, the still and the finished video went apart, or stopped a video (found by a review on 28 Dec 2026):
// a face low in the picture, a web address under a low chin, and a sentence that is said twice.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { captionFace } from '../src/content/caption-face.js';
import { editFor } from '../src/content/caption-lines.js';
import { captionStill } from '../src/content/caption-still.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { buildAss, captionLimits } from '../src/media/captions.js';
import { faceCaptionZone } from '../src/media/face-caption-zone.js';
import { videoCaptions } from '../src/media/shown-words.js';
import { layoutFrame } from '../src/media/slides.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';

/** A made-up video of him talking; his face stands at `y` of the take's height and is `tall` of it. */
function talking(y, tall) {
  const db = freshDb('caption-edges');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const idea = getIdea('counter-arguments');
  const { id } = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const rows = Array.from({ length: 40 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, y, tall, 1]);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, created_at, meta_json) VALUES ('tk_edge', 'take_video', 'x', 'x', 'x', 'user_upload', '', '', 'owned', '2026-12-01', ?)",
    JSON.stringify({ takeFace: { v: 1, fps: 2, width: 1080, height: 1920, seconds: 20, rows }, takeLook: { seconds: 20, width: 1080, height: 1920 } }));
  const base = packageFromIdea(idea, settings);
  const scenes = base.scenes.map((s) => ({ ...s, visual: { type: 'title', headline: 'He talks and nothing else is there' } }));
  addVersion(db, id, base, { createdBy: 'template' });
  const pkg = { ...base, scenes, presenter: { mode: 'camera', layout: 'face', look: 'polish' }, takePlan: { madeAt: '2026-12-01T10:00:00.000Z', by: 'test', points: [{ sceneId: 'hook', takeId: 'tk_edge', start: 0, end: 20, score: 1, why: 'x', added: [], drop: [], alternatives: [] }] } };
  db.run('UPDATE content_versions SET package_json = ? WHERE content_id = ?', JSON.stringify(pkg), id);
  return { db, settings, id, pkg: currentVersion(db, id).package };
}

test('a face low and close: his chin is under the picture, and every screen still has a place for the captions', () => {
  for (const [y, tall] of [[0.7, 0.5], [0.75, 0.42], [0.65, 0.6]]) {
    const v = talking(y, tall);
    const face = captionFace(v.db, v.settings, v.id, v.pkg);
    assert.ok(face?.faceBottom < 1920, `the lowest row of his chin is in the picture: ${JSON.stringify(face)}`);
    assert.ok(captionStill(v.db, v.settings, v.id).caption, `a still with a caption at ${y}, ${tall}`);
  }
});

test('the still of Captions and sound stands on the line of the player and the video, also for a face with room under it', () => {
  for (const y of [0.35, 0.42, 0.47, 0.6]) {
    const v = talking(y, 0.2);
    const { safeBottom } = captionFace(v.db, v.settings, v.id, v.pkg);
    assert.equal(captionStill(v.db, v.settings, v.id).caption.bottom, 1920 - safeBottom, `his face at ${y}`);
  }
});

test('a long web address under a low chin does not stop the video', () => {
  const settings = settingsFor(freshDb('caption-address'));
  const sentence = 'Browser mein https://notebooklm.google.com kholo aur sign in karo.';
  const words = sentence.split(' ').map((text, i) => ({ text, start: 0.2 + i * 0.35, end: 0.5 + i * 0.35 }));
  for (const chin of [1400, 1560, 1650, 1839]) {
    const zone = faceCaptionZone(settings, { face: true, faceMeasured: true, chin }).settings;
    const frame = layoutFrame(zone);
    const cues = videoCaptions({ timings: [{ sceneId: 's1', narration: sentence, start: 0, end: 4, speech: 4 }], shown: [words], onScreen: null, lookOf: () => ({ limits: captionLimits(zone, frame) }), layouts: [] })
      .map((c) => ({ ...c, faceTop: 420, faceBottom: chin }));
    assert.match(buildAss(cues, { settings: zone, frame }).ass, /notebooklm/, `his chin at ${chin}`);
  }
});

test('a caption he changed belongs to its own sentence where nobody knows the plan (the cloud), not to another with the same words', () => {
  const his = { lineId: 'hook:1', was: 'Phir ise save karo.', from: 'Phir ise save karo.', text: 'Phir SAVE dabao.' };
  const twice = { id: 'points:2', text: 'Phir ise save karo.' };
  assert.equal(editFor([his], twice, []), undefined);
  assert.equal(editFor([his], { ...twice, id: 'hook:1' }, []), his);
  assert.equal(editFor([his], twice, [twice]), his, 'its own sentence is gone from the plan: the one with the same words has it');
});
