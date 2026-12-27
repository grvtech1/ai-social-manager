// The still of "Captions and sound" against a real preview render (FFmpeg and a Windows voice): kept apart, so the plain tests render nothing.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { captionOfAss, captionStill } from '../src/content/caption-still.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { makePreview } from '../src/content/preview-job.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { placeCommand } from '../public/v5/features/edit/controls.model.js';

function fixture(patch = {}) {
  const db = freshDb('captions-still');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } }, ...patch });
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const change = (command) => commandEditorDraft(db, item.id, getEditorDraft(db, item.id).rev, command);
  return { db, settings, item, change };
}

test('against a real preview: the still\'s words, size and place are in captions.ass, and its picture is that render\'s', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 420_000 }, async () => {
  const { db, settings, item, change } = fixture({ production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });
  change(placeCommand('middle', 'auto'));
  const draft = getEditorDraft(db, item.id);
  addVersion(db, item.id, draft.project.package, { createdBy: 'test' });
  const made = await makePreview({ db, secrets: null, settings, contentId: item.id });
  const dir = db.get('SELECT dir FROM renders WHERE id = ?', made.renderId).dir;

  const still = captionStill(db, settings, item.id);
  const ass = fs.readFileSync(path.join(dir, 'captions.ass'), 'utf8').split(/\r?\n/);
  const style = ass.find((r) => r.startsWith('Style: Caption,'));
  const burned = ass.filter((r) => r.startsWith('Dialogue: ')).map((r) => captionOfAss(`${style}\n${r}`));
  const text = (c) => c.lines.map((l) => l.join(' ')).join('|');
  const same = burned.find((c) => text(c) === text(still.caption));
  assert.ok(same, `the video shows "${text(still.caption)}" as one caption; it shows: ${burned.slice(0, 6).map(text).join(' / ')}`);
  assert.deepEqual([same.size, same.x, same.bottom], [still.caption.size, still.caption.x, still.caption.bottom]);
  assert.ok(still.picture.endsWith(`/${path.basename(dir)}/scene_0.png`), still.picture);
});
