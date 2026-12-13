// Editor phase 2b real-data acceptance: every real take of the live app gets its light copy with the app's own FFmpeg
// arguments (proxyArgs, src/media/take-proxy.js), written into a scratch data folder (ASM_DATA_DIR), never the live one.
// (requestProxy itself refuses takes outside its data folder, so the queue is covered by test/take-proxy.test.js.) The takes are listed
// from a VACUUM INTO copy of the live database (opened read-only, and must be byte-for-byte the same after); the live
// database is never opened. The take videos are only read.
//   ASM_DATA_DIR=<scratch folder> node scripts/acceptance/editor-proxies.mjs <db copy> <live data folder>
// Checks per take: a. made, size and time; b. same number of video frames; c. same length (within one frame) and sound
// kept; d. a key frame at least every 0.51 s; e. the same moment on both (PSNR at 3 times, against 0.5 s later).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../../src/config.js';
import { ffmpeg, runBinary, locateFfmpeg } from '../../src/media/ffmpeg.js';
import { proxyArgs, proxyFile } from '../../src/media/take-proxy.js';
import { isInside, scratchProblem } from './safe-scratch.mjs';

const liveDb = path.resolve(process.argv[2] ?? ''); // the copy: only ever opened read-only
const live = path.resolve(process.argv[3] ?? '');
const refusal = fs.existsSync(live) ? scratchProblem({ scratch: process.env.ASM_DATA_DIR, live }) : null;
if (!fs.existsSync(liveDb) || path.basename(liveDb) === 'app.db' || isInside(live, liveDb) || !fs.existsSync(live) || refusal !== null || path.resolve(paths.data) !== path.resolve(process.env.ASM_DATA_DIR)) {
  console.error('Usage: ASM_DATA_DIR=<scratch folder> node scripts/acceptance/editor-proxies.mjs <db copy, not app.db> <live data folder>');
  if (refusal) console.error(`Refused: ${refusal}`);
  process.exit(2);
}
const shaOf = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const before = { sha: shaOf(liveDb), mtime: fs.statSync(liveDb).mtimeMs };
const { ffprobe } = locateFfmpeg();
const probeJson = async (args) => JSON.parse((await runBinary(ffprobe, ['-v', 'error', ...args, '-of', 'json'])).stdout);

async function streams(file) {
  const j = await probeJson(['-count_packets', '-show_entries', 'stream=codec_type,width,height,duration,nb_read_packets', file]);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio') ?? null;
  return { w: v.width, h: v.height, frames: Number(v.nb_read_packets), seconds: Number(v.duration), audio: a ? Number(a.duration) : null };
}

async function keyGap(file) {
  const out = (await runBinary(ffprobe, ['-v', 'error', '-skip_frame', 'nokey', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file])).stdout;
  const t = out.split(/\r?\n/).filter(Boolean).map((l) => Number.parseFloat(l));
  return Math.max(...t.slice(1).map((x, i) => x - t[i]));
}

async function psnr(orig, copy, at, copyAt, { w, h }) {
  const { stderr } = await ffmpeg(['-v', 'info', '-ss', at.toFixed(3), '-i', orig, '-ss', copyAt.toFixed(3), '-i', copy,
    '-filter_complex', `[0:v]scale=${w}:${h},format=yuv420p[a];[1:v]format=yuv420p[b];[a][b]psnr`, '-frames:v', '1', '-f', 'null', '-'], { timeoutMs: 120_000 });
  const m = stderr.match(/average:([\d.]+|inf)/);
  return m ? (m[1] === 'inf' ? 99 : Number(m[1])) : Number.NaN;
}

const db = new DatabaseSync(liveDb, { readOnly: true });
const takes = db.prepare("SELECT id, path, meta_json FROM assets WHERE kind = 'take_video' ORDER BY created_at").all();
db.close();
const rows = [];
let bad = 0;
for (const t of takes) {
  const src = path.isAbsolute(t.path) ? t.path : path.join(live, t.path);
  if (!fs.existsSync(src)) { rows.push({ id: t.id, skipped: 'file gone' }); continue; }
  const seconds = JSON.parse(t.meta_json ?? '{}').takeLook?.seconds ?? null;
  const started = Date.now();
  const file = proxyFile(t.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    await ffmpeg(proxyArgs(src, file), { timeoutMs: 20 * 60_000 });
  } catch (err) {
    bad += 1; rows.push({ id: t.id, seconds, fail: `not made: ${err.message.slice(0, 200)}` }); continue;
  }
  const o = await streams(src);
  const c = await streams(file);
  const gap = await keyGap(file);
  const mid = o.seconds / 2;
  const same = [];
  for (const at of [o.seconds * 0.1, mid, o.seconds * 0.9]) same.push(await psnr(src, file, at, at, c));
  const shifted = await psnr(src, file, mid, Math.min(o.seconds - 0.1, mid + 0.5), c);
  const checks = {
    frames: o.frames === c.frames,
    length: Math.abs(o.seconds - c.seconds) <= 1 / 30 + 1e-3,
    sound: o.audio === null || (c.audio !== null && Math.abs(o.audio - c.audio) <= 0.05),
    keys: gap <= 0.51,
    sameMoment: Math.min(...same) >= 28,
  };
  const pass = Object.values(checks).every(Boolean);
  if (!pass) bad += 1;
  rows.push({ id: t.id, pass, checks, src: `${o.w}x${o.h} ${o.frames}f ${o.seconds.toFixed(2)}s ${(fs.statSync(src).size / 1048576).toFixed(0)}MB`,
    copy: `${c.w}x${c.h} ${c.frames}f ${c.seconds.toFixed(2)}s ${(fs.statSync(file).size / 1048576).toFixed(1)}MB`, makeSec: ((Date.now() - started) / 1000).toFixed(1),
    keyGap: gap.toFixed(3), psnrSame: same.map((x) => x.toFixed(1)), psnrHalfSecondLater: shifted.toFixed(1) });
}
const after = { sha: shaOf(liveDb), mtime: fs.statSync(liveDb).mtimeMs };
const untouched = before.sha === after.sha && before.mtime === after.mtime;
for (const r of rows) console.log(JSON.stringify(r));
console.log(JSON.stringify({ takes: takes.length, bad, dbCopyUntouched: untouched }));
process.exit(bad === 0 && untouched ? 0 : 1);
