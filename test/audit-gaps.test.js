// Two guarantees from the 4 October platform audit that rested on code reading alone:
// an HDR clip is refused by the studio compositor, and rescheduling a post late in the evening
// keeps the calendar on the right local date (the publishing timezone, not UTC).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { reschedule, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { newId, nowIso } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { composeStudio } from '../src/media/matte.js';

test('an HDR clip is refused before any encoding, with a hint to export SDR', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 120_000 }, async () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'hdr-'));
  // A clip tagged the way phones tag HDR video (PQ transfer, BT.2020).
  const clip = path.join(dir, 'hdr.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=360x640:r=30:d=0.5', '-vf', 'setparams=color_trc=smpte2084:color_primaries=bt2020:colorspace=bt2020nc', '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-x264-params', 'transfer=smpte2084:colorprim=bt2020:colormatrix=bt2020nc', '-an', clip]);
  assert.equal((await probe(clip)).streams[0].color_transfer, 'smpte2084', 'the fixture really is tagged HDR');
  const out = path.join(dir, 'studio.mp4');
  await assert.rejects(() => composeStudio({ dir, video: clip, matte: path.join(dir, 'none.mkv'), backdrop: path.join(dir, 'none.png'), out }), (err) => {
    assert.match(err.message, /SDR/);
    assert.match(String(err.hint ?? err.details?.hint ?? ''), /SDR/);
    return true;
  });
  assert.equal(fs.existsSync(out), false, 'nothing was encoded');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rescheduling to a late-evening UTC time puts the calendar slot on the next day in India', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', timezone: 'Asia/Kolkata' } });
  saveAccount(db, 'youtube', { status: 'connected', account_name: 'Simulated channel' });
  const item = createContentItem(db, { title: 'Reschedule fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  // A date safely in the future, at 19:30 UTC = 01:00 the next day in India.
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  schedulePublishing(db, settings, item.id, { platforms: ['youtube'], at: `${day}T10:00:00Z` });
  db.run("INSERT INTO calendar_slots (id, date, slot_index, pillar, title, kind, content_id, created_at, updated_at) VALUES (?, ?, 0, 'tutorial', 'Reschedule fixture', 'idea', ?, ?, ?)", newId('slot'), day, item.id, nowIso(), nowIso());
  const moved = reschedule(db, settings, item.id, `${day}T19:30:00Z`);
  assert.equal(moved.moved, 1);
  assert.equal(db.get('SELECT date FROM calendar_slots WHERE content_id = ?', item.id).date, next, 'the slot follows the local date, not the UTC date');
  assert.equal(db.get('SELECT scheduled_at FROM posts WHERE content_id = ?', item.id).scheduled_at, `${day}T19:30:00.000Z`);
  // One live publish job for the new time; the earlier one is cancelled.
  const jobs = db.all("SELECT status, run_after FROM jobs WHERE type = 'publish.post' ORDER BY created_at");
  assert.deepEqual(jobs.map((j) => j.status).sort(), ['cancelled', 'queued']);
  assert.throws(() => reschedule(db, settings, item.id, '2020-01-01T00:00:00Z'), /future/);
});
