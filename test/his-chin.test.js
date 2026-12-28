// Captions of one or two lines under his chin, wherever he sits in his picture and also while the punch-in has grown it; the player is told the render's own numbers.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { captionFace } from '../src/content/caption-face.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { captionFontSize, captionPlacement } from '../src/media/captions.js';
import { faceCaptionZone } from '../src/media/face-caption-zone.js';
import { layoutFrame } from '../src/media/slides.js';
import { JUMP_ZOOM } from '../src/media/split.js';
import { chinAt, hisPlace } from '../public/v5/features/edit/place.rule.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';

const ABOVE = {
  nothing: {}, title: { title: true, hair: 440 }, 'a pop-up': { hair: 454 }, cards: { cards: true }, 'the title behind his head': { title: true, cutOut: true, hair: 440 },
};
const above = (over) => ({ cards: false, title: false, cutOut: false, hair: 0, ...over });
const headAt = (faceY, tall) => ({ faceY, headTop: faceY - 0.85 * tall, neck: faceY + 0.55 * tall });

test('one or two lines stand clear of his chin and above the platform\'s own text, at every height of his face, also in the punch-in', () => {
  const settings = settingsFor(freshDb());
  const seen = new Set();
  for (const [name, over] of Object.entries(ABOVE)) {
    for (const faceY of [0.25, 0.3, 0.37, 0.42, 0.5, 0.6, 0.7]) {
      for (const tall of [0.12, 0.18, 0.24]) {
        const place = hisPlace({ iw: 1080, ih: 1920, focusY: faceY, face: headAt(faceY, tall), above: above(over) });
        const chin = chinAt(place, JUMP_ZOOM);
        const zone = faceCaptionZone(settings, { face: true, faceMeasured: true, chin });
        for (const lineCount of [1, 2]) {
          const box = captionPlacement({ faceTop: place.hairAt, faceBottom: chin }, { settings: zone.settings, frame: layoutFrame(zone.settings), fontSize: captionFontSize(settings), lineCount });
          const what = `${name}, face at ${faceY}, ${tall} tall, ${lineCount} line(s): ${JSON.stringify(box)} chin ${chin}`;
          assert.ok(box.bottom <= 1710, what);
          assert.ok(box.bottom - box.height >= chin || box.bottom <= place.hairAt, what);
          seen.add(box.bottom);
        }
      }
    }
  }
  assert.ok(seen.has(1450) && [...seen].some((y) => y > 1450), 'Setup\'s line where he leaves room for it, the lower one where he does not');
});

test('a chin that leaves no room above Setup\'s line lowers the captions; with room they stay there, and a face nobody measured changes nothing', () => {
  const settings = settingsFor(freshDb());
  const zone = (chin) => faceCaptionZone(settings, { face: true, faceMeasured: chin !== null, chin }).safeBottom;
  const last = 1450 - 28 - Math.ceil(captionFontSize(settings) * 2 * 1.3 + 17); // two lines and the gap under his chin just fit
  assert.deepEqual([zone(1100), zone(last), zone(last + 1), zone(1400), zone(null)], [470, 470, 210, 210, 470]);
});

test('the player is told the hair and the chin the render keeps clear of', () => {
  const db = freshDb('his-chin');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const idea = getIdea('counter-arguments');
  const { id } = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const rows = Array.from({ length: 40 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, 0.47, 0.18, 1]);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, created_at, meta_json) VALUES ('take', 'take_video', 'x', 'x', 'x', 'user_upload', '', '', 'owned', '2026-12-01', ?)", JSON.stringify({ takeFace: { fps: 2, rows } }));
  const talk = { type: 'title', headline: 'He talks and nothing else is there' };
  const pkg = { ...currentVersion(db, id).package, scenes: currentVersion(db, id).package.scenes.map((s) => ({ ...s, visual: talk })), presenter: { mode: 'camera', layout: 'face', look: 'polish' }, takePlan: { points: [{ sceneId: 'hook', takeId: 'take', start: 0, end: 20 }] } };
  const face = captionFace(db, settings, id, pkg);
  assert.deepEqual([face.safeBottom, face.faceBottom - face.faceTop > 480], [470, true]);
  assert.equal(captionFace(db, settings, id, { ...pkg, takePlan: undefined }), null);
});
