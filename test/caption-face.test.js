// The captions of a face-first video stand lower once the render has measured his face on a cut-out of him (src/media/render.js captionClearance, face-caption-zone.js).
// What the screens are told of it: the player of the Edit screen, the still of Captions and sound.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { nowIso } from '../src/core/util.js';
import { forScreen } from '../src/content/caption-anchor-context.js';
import { captionFace } from '../src/content/caption-face.js';
import { captionStill } from '../src/content/caption-still.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';

const CAMERA = Object.freeze({ mode: 'camera', layout: 'face', look: 'depth' });
const MEASURED = Object.freeze({ status: 'measured', faceTop: 640, faceBottom: 1340 });

/** A made-up video with this presenter. made(clearance, his): it was made so once. */
function video(presenter) {
  const db = freshDb('caption-face');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const idea = getIdea('counter-arguments');
  const { id } = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const version = currentVersion(db, id);
  const pkg = { ...version.package, presenter };
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), version.id);
  let n = 0;
  const made = (captionClearance, his = presenter, status = 'succeeded') => {
    n += 1;
    db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', `ver_face${n}`, id, 100 + n, JSON.stringify({ ...pkg, presenter: his }), `face${n}`, 'template', nowIso());
    db.run('INSERT INTO renders (id, content_id, version_id, status, timings_json, created_at) VALUES (?, ?, ?, ?, ?, ?)', `rnd_face${n}`, id, `ver_face${n}`, status, JSON.stringify({ captionClearance }), new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString());
  };
  return { db, settings, id, pkg, made, face: (his = presenter) => captionFace(db, settings, id, { ...pkg, presenter: his }) };
}

test('a video without a cut-out of him does not measure his face: his look as recorded or polished, a split picture, no presenter', () => {
  const v = video(CAMERA);
  v.made(MEASURED);
  for (const his of [{ ...CAMERA, layout: 'split' }, { mode: 'none' }, null]) assert.equal(v.face(his), null, JSON.stringify(his));
  for (const look of ['polish', undefined]) assert.deepEqual(v.face({ ...CAMERA, look }), { safeBottom: 210 }, 'cards bring him down here: the captions go under where his chin is taken to be');
});

test('a video with one: the low line, and his head and neck once it was made', () => {
  const v = video(CAMERA);
  assert.deepEqual(v.face(), { safeBottom: 210 });
  assert.deepEqual(v.face({ mode: 'camera', layout: 'face', background: 'studio' }), { safeBottom: 210 }, 'the studio cuts him out too');
  v.made({ status: 'unknown' }, { ...CAMERA, look: 'polish' });
  assert.deepEqual(v.face(), { safeBottom: 210 }, 'made without a cut-out says nothing about one');
  v.made(MEASURED);
  assert.deepEqual(v.face(), { safeBottom: 210, faceTop: 640, faceBottom: 1340 });
  v.made({ ...MEASURED, faceBottom: 1400 }, CAMERA, 'preview');
  v.made({ status: 'unknown' }, CAMERA, 'failed');
  assert.equal(v.face().faceBottom, 1400, 'the newest one that was made');
  v.made({ status: 'unknown' });
  assert.deepEqual(v.face(), { safeBottom: 210 }, 'this computer could not cut him out: he is taken to stand low, under his cards');
});

test('the Edit screen is told with every draft, and the still of Captions and sound stands on the same line', () => {
  for (const [presenter, captionFace, bottom] of [[CAMERA, { safeBottom: 210 }, 1710], [{ ...CAMERA, look: 'polish' }, { safeBottom: 210 }, 1710]]) {
    const v = video(presenter);
    if (!captionFace) v.made(MEASURED, CAMERA); // it had another look once
    const draft = getEditorDraft(v.db, v.id);
    assert.deepEqual(forScreen(v.db, v.id, draft).captionFace, captionFace);
    assert.deepEqual(forScreen(v.db, v.id, { draft, summary: 'x' }).draft.captionFace, captionFace);
    const still = captionStill(v.db, v.settings, v.id);
    assert.deepEqual([still.caption.bottom, still.faceMeasured], [bottom, Boolean(captionFace)]);
  }
});

test('a moving look over a video with a Hindi word somewhere else: the still stands where the plain captions of the video do', () => {
  const still = (highlightStyle, hindi) => {
    const v = video(CAMERA);
    v.made({ ...MEASURED, faceTop: 500, faceBottom: 1200 }); // so placed that a moving look and the plain one differ
    const said = (s) => `${s.narration} करो अभी`;
    const scenes = v.pkg.scenes.map((s, i) => (hindi && i === v.pkg.scenes.length - 1 ? { ...s, narration: said(s), delivery: { ...s.delivery, cue: said(s) } } : s));
    v.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...v.pkg, scenes }), currentVersion(v.db, v.id).id);
    return captionStill(v.db, settingsFor(v.db, { production: { captions: { highlightStyle } } }), v.id).caption;
  };
  assert.notDeepEqual(still('paper', false), still('colour', false), 'in Latin letters the paper strip has its own place beside his face');
  assert.deepEqual(still('paper', true), still('colour', true), 'with a Hindi word anywhere it is the plain caption');
});

test('the still says which moving looks have no room beside his face, from every caption of the video', () => {
  const still = (faceBottom) => {
    const v = video(CAMERA);
    v.made({ ...MEASURED, faceTop: 300, faceBottom });
    return captionStill(v.db, settingsFor(v.db, { production: { captions: { highlightStyle: 'paper' } } }), v.id);
  };
  assert.deepEqual(still(900).crowded, [], 'with room under his chin every look is drawn');
  assert.deepEqual(still(1525).crowded, ['paper'], 'low on the screen the strips do not fit and the other looks do');
});
