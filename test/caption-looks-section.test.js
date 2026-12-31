// A section preview burns only some of a video's captions, yet the video has one look for all of them: Hindi letters
// anywhere in its words keep the plain captions, in the preview of a section as on the player (FFmpeg and a Windows voice).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

/** A three-point video on the paper strip: the first point is shown alone, `later` is the words of the last one. */
function fixture(later) {
  const db = freshDb('looks-section');
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' } });
  const item = createContentItem(db, { title: 'A section', series: 'ai-in-30', pillar: 'tutorial' });
  const made = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = made.scenes.slice(0, 3).map((scene, i) => ({ ...scene, narration: i === 2 ? later : 'Open the chat and try it.' }));
  const pkg = { ...made, scenes, editSettings: { ...made.editSettings, captions: { highlightStyle: 'paper' } } };
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, pkg };
}

/** The captions the preview of the first point burns, and whether it draws anything under or over the words (a moving look does). */
async function drawsInSection({ db, settings, item }, { packageHint, sceneRange }) {
  const made = await renderContent({ db, secrets: null, settings, contentId: item.id, preview: true, force: true, packageHint, sceneRange });
  const { dir } = db.get('SELECT dir FROM renders WHERE id = ?', made.renderId);
  const events = fs.readFileSync(path.join(dir, 'captions.ass'), 'utf8').split(/\r?\n/).filter((row) => row.startsWith('Dialogue: '));
  assert.ok(events.length, 'the section has captions');
  return events.some((row) => row.includes('\\p1'));
}

const skip = !ffmpegVersion() && 'FFmpeg not installed';
const first = { from: 0, to: 0 };

test('a section preview keeps the plain captions when another part of the video has Hindi letters', { skip, timeout: 420_000 }, async () => {
  const english = fixture('Then read what it says.');
  assert.equal(await drawsInSection(english, { packageHint: english.pkg, sceneRange: first }), true, 'without Hindi letters the strip is drawn');

  const mixed = fixture('अभी करो');
  assert.equal(await drawsInSection(mixed, { packageHint: mixed.pkg, sceneRange: first }), false, 'a chosen range of the script');
  // A few seconds of a recording: the package holds only those seconds, and the whole video comes beside it.
  const part = { ...mixed.pkg, scenes: mixed.pkg.scenes.slice(0, 1) };
  assert.equal(await drawsInSection(mixed, { packageHint: part, sceneRange: { ...first, whole: mixed.pkg } }), false, 'a few seconds of a recording');
});
