// Synthetic W3.2 data. Call once in the empty ASM_DATA_DIR owned by test/env.mjs.
// A V5_SHOTS_DATA copy belongs to the caller and is never seeded here.
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { creatorReviewChecks } from '../src/qc/creator-review.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { serverDirectory } from './v5-w32-server-helper.mjs';

export const WRITTEN_STATES = Object.freeze([
  'scheduled', 'uploading', 'published', 'failed', 'missed', 'cancelled', 'held_for_review',
  'needs_reconciliation', 'processing_remote', 'scheduled_remote', 'uploaded_private', 'uploaded_unlisted',
]);
const platforms = ['youtube', 'instagram', 'facebook'];
const modes = ['camera', 'avatar', 'clone', 'narration'];
const provider = { camera: 'camera', avatar: 'avatar', clone: 'avatar', narration: 'upload' };

function recording({ db, template, clip, hash }, title, kind, variant = 'open') {
  const item = createContentItem(db, { title, series: 'fixture', pillar: 'tutorial', platforms, sample: variant === 'sample' });
  const mode = kind === 'narration' ? 'none' : provider[kind];
  const pkg = { ...template, topic: { ...template.topic, title }, presenter: { mode },
    disclosures: { ...template.disclosures, syntheticPresenter: mode === 'avatar', syntheticVoice: kind === 'clone' } };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const state = variant === 'noRender' ? 'scripted' : variant === 'noQc' ? 'rendered' : 'review_required';
  db.run('UPDATE content_items SET state=? WHERE id=?', state, item.id);
  const row = { id: item.id, version, renderId: newId('rnd'), hash };
  if (variant === 'noRender') return row;
  const video = variant === 'deleted' ? path.join(paths.media, 'missing.mp4') : clip;
  const render = { id: row.renderId, tts_provider: provider[kind] };
  db.run('INSERT INTO renders (id,content_id,version_id,status,dir,video_path,video_sha256,duration_s,tts_provider,created_at,finished_at) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?)', render.id, item.id, version.id, 'succeeded', paths.media, video, hash, 1, render.tts_provider, nowIso(), nowIso());
  if (variant !== 'noQc') reviewChecks(db, row, render, variant);
  return row;
}

function reviewChecks(db, row, render, variant) {
  const closed = variant === 'shut';
  const checks = [
    { id: 'video.format', group: 'File', label: 'Video format', status: closed ? 'fail' : 'pass', detail: 'Fixture' },
    ...creatorReviewChecks(row.version.package, render),
    // A camera report does not rebuild creator.voice, so this legacy warning survives the real API.
    ...(variant === 'warning' ? [{ id: 'creator.voice', group: 'Review', label: 'Check sound', status: 'warn' }] : []),
  ];
  db.run('INSERT INTO qc_reports (id,content_id,version_id,render_id,result,checks_json,created_at) VALUES (?,?,?,?,?,?,?)',
    newId('qc'), row.id, row.version.id, render.id, closed ? 'fail' : 'warn', JSON.stringify(checks), nowIso());
}

// Historical rows only. No approval handler, queue or publisher runs.
function history(db, row, state) {
  const held = state === 'held_for_review';
  const approval = newId('apr');
  const status = held ? 'review_required' : state === 'published' ? 'published' : 'approved';
  db.run('INSERT INTO approvals (id,content_id,version_id,render_id,content_hash,video_sha256,decision,reviewer,created_at,revoked_at,revoked_reason) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?)', approval, row.id, row.version.id, row.renderId, row.version.content_hash, row.hash,
    'approved', 'fixture', nowIso(), held ? nowIso() : null, held ? 'The cover changed.' : null);
  db.run('UPDATE content_items SET state=?, approved_version_id=? WHERE id=?', status, held ? null : row.version.id, row.id);
  return { ...row, approval };
}

function post(db, row, state, platform, published = null) {
  const id = newId('pst');
  const at = published ?? nowIso();
  const scheduled = state.startsWith('scheduled') ? new Date(Date.now() + 86400000).toISOString() : null;
  db.run('INSERT INTO posts (id,content_id,platform,version_id,approval_id,state,mode,scheduled_at,published_at,created_at,updated_at) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, row.id, platform, row.version.id, row.approval, state, 'publish_approved', scheduled, published, at, at);
  return id;
}

function snapshot(db, postId, platform, published, index, edge) {
  const views = edge === 'low' ? 65 : 120 + index * 25;
  const metrics = {
    facebook: { views: 0, plays: 0, reach: 0, shares: 0, follows: 0, fb_reels_avg_watch_time: 0 },
    instagram: { views, reach: views - 10, reels_skip_rate: 22 + index, ig_reels_avg_watch_time: 640, follows: index },
    youtube: { views, averageViewPercentage: 70, subscribersGained: index + 1, subscribersLost: edge === 'loss' ? index + 3 : 1 },
  };
  const at = new Date(Date.parse(published) + 72 * 3600000).toISOString();
  for (const [metric, value] of Object.entries(metrics[platform])) {
    db.run('INSERT INTO metric_observations (post_id,platform,metric,value,collected_at,post_age_hours,snapshot_label,source) ' +
      'VALUES (?,?,?,?,?,?,?,?)', postId, platform, metric, value, at, 72, '72h', 'fixture');
  }
}

function posted(ctx, now, daysAgo, index, edge = null) {
  const { db } = ctx;
  const published = new Date(now - daysAgo * 86400000).toISOString();
  const row = history(db, recording(ctx, 'Sample ' + (index + 1), modes[index % modes.length],
    edge === 'sample' ? 'sample' : 'open'), 'published');
  const ids = platforms.map(platform => {
    const id = post(db, row, 'published', platform, published);
    snapshot(db, id, platform, published, index, edge);
    return id;
  });
  return { id: row.id, firstPost: ids[0] };
}

function analytics(ctx) {
  // One clock for all platforms. Even the youngest item has a complete 72-hour observation.
  const now = Date.now();
  const group = (size, oldest, offset) => Array.from({ length: size }, (_, i) =>
    posted(ctx, now, oldest - 3.5 * i / (size - 1), offset + i));
  const weeks = [group(4, 13.75, 0), group(6, 6.75, 4)];
  const edges = Object.fromEntries(['low', 'loss', 'sample'].map((edge, i) =>
    [edge, posted(ctx, now, 9.25 - i * 0.5, 10 + i, edge).id]));
  return { weeks, edges };
}

function populate(ctx) {
  const { db } = ctx;
  const review = Object.fromEntries(modes.map(kind => [kind, {
    open: recording(ctx, kind + ' available', kind).id,
    shut: recording(ctx, kind + ' blocked', kind, 'shut').id,
  }]));
  const edge = Object.fromEntries(['noRender', 'noQc', 'warning', 'deleted'].map(v => [v, recording(ctx, 'Sample ' + v, 'camera', v).id]));
  const { weeks, edges } = analytics(ctx);
  const states = Object.fromEntries(WRITTEN_STATES.map(state => {
    if (state === 'published') return [state, weeks[0][0].firstPost];
    const row = history(db, recording(ctx, 'Sample ' + state, 'camera'), state);
    return [state, post(db, row, state, state === 'processing_remote' ? 'instagram' : 'youtube')];
  }));
  const held = db.get('SELECT content_id FROM posts WHERE id=?', states.held_for_review).content_id;
  return { review, ...edge, held, states, edges, weeks: weeks.map(week => week.map(row => row.id)) };
}

export async function seedW32() {
  const dir = serverDirectory();
  if (process.env.V5_SHOTS_DATA || dir !== fs.realpathSync.native(paths.data) || fs.readdirSync(dir).length) {
    throw Error('Seed only an empty throw-away test directory.');
  }
  ensureDataDirs();
  const clip = path.join(paths.media, 'fixture.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=90x160:rate=6', '-frames:v', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
  const hash = await sha256File(clip);
  const db = openDatabase(paths.db);
  try {
    // Only this new synthetic DB can exercise open avatar gates alongside camera gates.
    updateSettings(db, { review: { humanOnly: false } }, 'fixture');
    const template = packageFromIdea(getIdea('agents-explained'), getSettings(db));
    return db.tx(() => populate({ db, template, clip, hash }));
  } finally { db.close(); }
}
