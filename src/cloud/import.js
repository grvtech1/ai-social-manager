// Laptop side of a cloud render: take the downloaded results of a batch and file each finished
// video exactly like a laptop render (data/media/<content>/<render>/ plus a renders row), then
// start QC. What came back over the network is checked before anything is written: only known
// file names, ids that match what was sent, and a video whose sha256 matches the result.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { paths } from '../config.js';
import { enqueue } from '../jobs/queue.js';
import { transition } from '../content/states.js';
import { nowIso, parseJson, sha256File } from '../core/util.js';
import { IntegrationError } from '../core/errors.js';
import { probe } from '../media/ffmpeg.js';
import { presenterMode } from '../content/presenter.js';
import { afterRenderFiledSafe } from '../content/after-render.js';

const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);
const OWN_VOICE = new Set(['upload', 'camera', 'avatar']);
const clip = (v, n) => String(v ?? '').slice(0, n);

/** The voice a render of this version must report, worked out here: the cloud's word is not taken. */
function expectedVoice(db, settings, contentId, versionId) {
  const v = db.get('SELECT package_json FROM content_versions WHERE id = ?', versionId);
  const mode = v ? presenterMode(JSON.parse(v.package_json)) : 'none';
  if (mode === 'camera' || mode === 'avatar') return mode;
  const narration = db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", contentId);
  return settings.production.voice.provider === 'upload' || narration ? 'upload' : settings.production.voice.provider;
}

/**
 * The render's list of what it used, rebuilt from this PC's own records: rights, licences and
 * privacy ticks come from the assets table (QC and approval rely on them), file names are put back
 * (the job file carried neutral names), and anything this PC does not know is refused.
 */
function trustedAssets(db, cloudJson, voice) {
  const known = new Map();
  const asset = (id) => {
    if (!known.has(id)) known.set(id, db.get('SELECT * FROM assets WHERE id = ?', id));
    return known.get(id);
  };
  const realNames = (text) => text.replace(/\b(ast_[a-z0-9]+)\.[a-z0-9]{2,5}\b/g, (m, id) => asset(id)?.original_name ?? m);
  const out = [];
  for (const e of Array.isArray(cloudJson) ? cloudJson : []) {
    if (e?.assetId) {
      const a = asset(String(e.assetId));
      if (!a) throw new Error(`the render names a file this PC does not know (${clip(e.assetId, 60)})`);
      const entry = { kind: e.kind === 'music' ? 'music' : a.kind, name: a.original_name, origin: a.origin, license: a.license, attribution: a.attribution, usage_rights: a.usage_rights, assetId: a.id, privacy_checked: Boolean(a.privacy_checked) };
      out.push(e.kind === 'music' ? { ...entry, platforms: parseJson(a.platforms_allowed_json, []) } : entry);
    } else if (e?.kind === 'font') {
      out.push({ kind: 'font', name: clip(e.name, 100), origin: 'bundled', license: clip(e.license, 200), usage_rights: 'ofl', attribution: clip(e.attribution, 300) });
    } else if (e?.kind === 'tts_voice') {
      out.push({ kind: 'tts_voice', name: realNames(clip(e.name, 300)), origin: voice, license: clip(e.license, 200), usage_rights: OWN_VOICE.has(voice) ? 'owned' : 'licensed' });
    }
  }
  return out;
}
export const RESULT_FILE = /^(final\.mp4|cover\.png|captions\.(ass|srt|vtt)|scene_\d{1,2}\.png|voice_16k\.flac)$/;
const ID = /^[a-z]{2,4}_[a-z0-9]{6,40}$/;
const jsonText = (max) => z.string().max(max).refine((t) => {
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}, 'not JSON');

const resultSchema = z.object({
  contentId: z.string().regex(ID),
  versionId: z.string().regex(ID),
  ok: z.boolean(),
  seconds: z.number().nonnegative().optional(),
  files: z.array(z.string().regex(RESULT_FILE)).max(40).optional(),
  error: z.string().max(2000).optional(),
  hint: z.string().max(500).nullable().optional(),
  log: z.array(z.string().max(4000)).max(400).optional(),
  voiceAi: z.object({ model: z.string().max(60), applied: z.boolean(), seconds: z.number().optional(), lagMs: z.number().min(-60).max(60).optional(), speechDb: z.array(z.number()).max(2).optional(), noiseDb: z.array(z.number()).max(2).optional(), reason: z.string().max(300).optional() }).nullable().optional(),
  render: z.object({
    id: z.string().regex(ID),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
    video: z.literal('final.mp4'),
    videoSha256: z.string().regex(/^[0-9a-f]{64}$/),
    durationS: z.number().positive().max(600),
    probeJson: jsonText(200_000),
    timingsJson: jsonText(2_000_000),
    ttsProvider: z.string().max(40).nullable(),
    assetsJson: jsonText(200_000),
    costUsd: z.number().min(0).max(100),
  }).optional(),
});
const resultsSchema = z.object({ format: z.literal(1), batchId: z.string().max(60).nullable().optional(), codeHash: z.string().max(64).optional(), ffmpeg: z.string().max(200).nullable().optional(), results: z.array(resultSchema).max(50) });

export function readResults(outDir) {
  const file = path.join(outDir, 'results.json');
  if (!fs.existsSync(file)) throw new IntegrationError('The cloud run produced no results.json', { hint: 'Open the run log on Kaggle (Your Work → Code) to see where it stopped.' });
  const parsed = resultsSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!parsed.success) throw new IntegrationError(`The cloud results are not in the expected shape: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}

/**
 * Import one batch. `sent` lists the { contentId, versionId } the batch was built from; results
 * for anything else are ignored. Returns one outcome per sent video:
 * { contentId, status: 'imported' | 'stale' | 'failed' | 'missing' | 'locked' | 'already', renderId?, error? }.
 */
export async function importCloudResults({ db, settings, outDir, sent, batchId, log = () => {} }) {
  const { results } = readResults(outDir);
  const outcomes = [];
  for (const job of sent) {
    const r = results.find((x) => x.contentId === job.contentId && x.versionId === job.versionId);
    if (!r) {
      outcomes.push({ contentId: job.contentId, status: 'missing', error: 'no result came back for this video' });
      continue;
    }
    if (!r.ok || !r.render) {
      outcomes.push({ contentId: job.contentId, status: 'failed', error: r.error ?? 'render failed in the cloud', hint: r.hint ?? null });
      continue;
    }
    if (db.get('SELECT id FROM renders WHERE id = ?', r.render.id)) {
      outcomes.push({ contentId: job.contentId, status: 'already', renderId: r.render.id });
      continue;
    }
    const item = db.get('SELECT id, state, current_version_id FROM content_items WHERE id = ?', job.contentId);
    if (!item) {
      outcomes.push({ contentId: job.contentId, status: 'missing', error: 'the video was deleted on this PC' });
      continue;
    }
    const src = path.join(outDir, job.contentId);
    const files = r.files ?? [];
    if (!files.includes('final.mp4') || !fs.existsSync(path.join(src, 'final.mp4'))) {
      outcomes.push({ contentId: job.contentId, status: 'failed', error: 'the finished video did not download' });
      continue;
    }
    if ((await sha256File(path.join(src, 'final.mp4'))) !== r.render.videoSha256) {
      outcomes.push({ contentId: job.contentId, status: 'failed', error: 'the downloaded video does not match the cloud render (checksum)' });
      continue;
    }
    // What QC and approval rely on is measured or looked up here, not taken from the cloud's report.
    let probeJson;
    let assetsJson;
    const voice = expectedVoice(db, settings, job.contentId, job.versionId);
    try {
      const probed = await probe(path.join(src, 'final.mp4'));
      const seconds = Number(probed?.format?.duration);
      if (!Number.isFinite(seconds) || Math.abs(seconds - r.render.durationS) > 1) throw new Error(`the video is ${seconds.toFixed?.(1) ?? '?'} s long, not ${r.render.durationS} s as reported`);
      if (r.render.ttsProvider !== voice) throw new Error(`the render reports the voice "${r.render.ttsProvider}", but this video uses "${voice}"`);
      probeJson = JSON.stringify(probed);
      assetsJson = JSON.stringify(trustedAssets(db, JSON.parse(r.render.assetsJson), voice));
    } catch (err) {
      outcomes.push({ contentId: job.contentId, status: 'failed', error: `the cloud render does not check out: ${err.message}` });
      continue;
    }

    const renderId = r.render.id;
    const dir = path.join(paths.media, job.contentId, renderId);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) if (RESULT_FILE.test(f) && fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(dir, f));
    const at = nowIso();
    // The Facebook version is cut here on the laptop after the import: a cloud result never names one.
    const { fbVersion: _fromCloud, ...reported } = JSON.parse(r.render.timingsJson);
    const timings = { ...reported, cloud: { provider: 'kaggle', batchId, renderSeconds: r.seconds ?? null, ...(r.voiceAi ? { voiceAi: r.voiceAi } : {}) } };
    const has = (f) => files.includes(f);
    let outcome;
    try {
      outcome = db.tx(() => {
        db.run(
          `INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, video_path, video_sha256, cover_path, srt_path, vtt_path, ass_path, duration_s, probe_json, timings_json, tts_provider, assets_json, cost_usd, created_at, finished_at)
           VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          renderId, job.contentId, job.versionId, r.render.fingerprint, dir, path.join(dir, 'final.mp4'), r.render.videoSha256,
          has('cover.png') ? path.join(dir, 'cover.png') : null, has('captions.srt') ? path.join(dir, 'captions.srt') : null,
          has('captions.vtt') ? path.join(dir, 'captions.vtt') : null, has('captions.ass') ? path.join(dir, 'captions.ass') : null,
          r.render.durationS, probeJson, JSON.stringify(timings), voice, assetsJson, 0, at, at
        );

        // The script changed (or the video was approved) while it rendered: keep the render, start nothing.
        if (item.current_version_id !== job.versionId) return 'stale';
        if (LOCKED.has(item.state)) return 'locked';
        if (item.state !== 'rendered') transition(db, job.contentId, 'rendered', { reason: 'Rendered in the cloud (Kaggle)' });
        enqueue(db, { type: 'content.qc', payload: { contentId: job.contentId }, idempotencyKey: `qc:${renderId}`, maxAttempts: 2 });
        return 'imported';
      });
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      outcomes.push({ contentId: job.contentId, status: 'failed', error: `could not file the render: ${err.message}` });
      continue;
    }
    // afterRenderFiledSafe is isolated: a failing enqueue logs a warning and never deletes
    // the committed render's directory (it is outside the try/catch that calls rmSync).
    if (outcome === 'imported') await afterRenderFiledSafe(db, renderId, { settings, log });
    if (outcome === 'stale') log(`${job.contentId}: imported, but the script changed meanwhile — render the new version`);
    if (outcome !== 'imported') {
      outcomes.push({ contentId: job.contentId, status: outcome, renderId });
      continue;
    }
    log(`${job.contentId}: imported render ${renderId}, quality checks queued`);
    outcomes.push({ contentId: job.contentId, status: 'imported', renderId });
  }
  return outcomes;
}
