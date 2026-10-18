// Cloud side of a render batch: `node src/cloud/runner.mjs <jobDir> <outDir>`.
// Renders each video in the unpacked job with the app's own pipeline, in a throw-away data folder,
// and writes the finished files to <outDir>/<contentId>/ plus <outDir>/results.json. One video
// failing does not stop the others; results.json is rewritten after every video.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [jobDir, outDir] = process.argv.slice(2).map((p) => (p ? path.resolve(p) : p));
if (!jobDir || !outDir) {
  console.error('usage: node src/cloud/runner.mjs <jobDir> <outDir>');
  process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(path.join(jobDir, 'job.json'), 'utf8'));
if (manifest.format !== 1) {
  console.error(`unsupported job format ${manifest.format}`);
  process.exit(2);
}
// Paths are fixed when the app's modules load, so the data folder is chosen first.
process.env.ASM_DATA_DIR ??= fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cloud-'));

const { ensureDataDirs, paths } = await import('../config.js');
const { openDatabase } = await import('../db/database.js');
const { renderContent } = await import('../media/render.js');
const { ffmpegVersion } = await import('../media/ffmpeg.js');

ensureDataDirs();
fs.mkdirSync(outDir, { recursive: true });
const db = openDatabase(path.join(paths.data, 'cloud.db'));
// The rows come from the laptop's database; topics and calendar slots they point to are not sent.
db.exec('PRAGMA foreign_keys = OFF;');

// Two videos of one batch may share a file (a copy of a video, or one screenshot in both): it is
// one asset row, and the first job's copy of the file serves both.
function insertRow(table, row, { ignoreExisting = false } = {}) {
  const cols = Object.keys(row);
  db.run(`INSERT ${ignoreExisting ? 'OR IGNORE ' : ''}INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c]));
}

// Files a render leaves in its folder that the laptop imports (everything else is working files).
// voice_16k.flac: the voice alone, for the critic's word checks (src/critic).
const KEEP = /^(final\.mp4|cover\.png|captions\.(ass|srt|vtt)|scene_\d+\.png|voice_16k\.flac)$/;
const results = [];
// What the AI voice clean-up did (kaggle-kernel.py writes it before rendering), by file name.
const voiceReport = fs.existsSync(path.join(jobDir, 'voice-ai.json')) ? JSON.parse(fs.readFileSync(path.join(jobDir, 'voice-ai.json'), 'utf8')) : null;
const voiceFor = (job) => {
  const own = job.assets.map((a) => voiceReport?.files?.[path.basename(a.path)]).find(Boolean);
  return own ? { model: voiceReport.model, ...own } : null;
};
const save = () => fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ format: 1, batchId: manifest.batchId ?? null, codeHash: manifest.codeHash, ffmpeg: ffmpegVersion(), results }, null, 1));

for (const job of manifest.jobs) {
  const started = Date.now();
  const log = [];
  const say = (message) => {
    const line = String(message);
    log.push(line);
    console.log(`[${job.contentId}] ${line}`);
  };
  try {
    insertRow('content_items', job.item);
    insertRow('content_versions', job.version);
    for (const a of job.assets) insertRow('assets', { ...a, path: path.join(jobDir, ...a.path.split('/')) }, { ignoreExisting: true });
    const r = await renderContent({ db, secrets: null, settings: manifest.settings, contentId: job.contentId, log: say, force: true });
    const row = db.get('SELECT * FROM renders WHERE id = ?', r.renderId);
    const dest = path.join(outDir, job.contentId);
    fs.mkdirSync(dest, { recursive: true });
    const files = fs.readdirSync(row.dir).filter((f) => KEEP.test(f));
    for (const f of files) fs.copyFileSync(path.join(row.dir, f), path.join(dest, f));
    results.push({
      contentId: job.contentId,
      versionId: job.versionId,
      ok: true,
      seconds: Math.round((Date.now() - started) / 1000),
      voiceAi: voiceFor(job),
      files,
      render: {
        id: row.id,
        fingerprint: row.fingerprint,
        video: path.basename(row.video_path),
        videoSha256: row.video_sha256,
        durationS: row.duration_s,
        probeJson: row.probe_json,
        timingsJson: row.timings_json,
        ttsProvider: row.tts_provider,
        assetsJson: row.assets_json,
        costUsd: row.cost_usd,
      },
      log: log.slice(-200),
    });
    fs.rmSync(row.dir, { recursive: true, force: true });
  } catch (err) {
    say(`failed: ${err?.message ?? err}`);
    results.push({ contentId: job.contentId, versionId: job.versionId, ok: false, seconds: Math.round((Date.now() - started) / 1000), error: String(err?.message ?? err).slice(0, 1000), hint: err?.hint ?? null, log: log.slice(-200) });
  }
  save();
}
save();
const failed = results.filter((r) => !r.ok).length;
console.log(`cloud batch finished: ${results.length - failed} rendered, ${failed} failed`);
