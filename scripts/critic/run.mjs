// The critic on any video file, outside the app's QC: a video edited by hand, an import, a render. Read-only on
// the file; prints the checks (the same ones QC runs, src/critic).
//   node scripts/critic/run.mjs <video> [--cover <image>] [--voice <voice-only audio>] [--cuts 1.2,3.45] [--json]
// --cuts: the cuts in the voice, in seconds (the app's renders know them; for other videos only speech that stops
// dead is checked, since the picture often changes while he goes on talking).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { criticChecks } from '../../src/critic/index.js';

export function parseArgs(argv) {
  const args = { video: null, cover: null, voice: null, cuts: [], json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--cover') args.cover = argv[++i];
    else if (a === '--voice') args.voice = argv[++i];
    else if (a === '--cuts') args.cuts = String(argv[++i] ?? '').split(',').map(Number).filter(Number.isFinite);
    else if (a === '--json') args.json = true;
    else if (!args.video) args.video = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!args.video) throw new Error('usage: node scripts/critic/run.mjs <video> [--cover <image>] [--voice <audio>] [--cuts 1.2,3.4] [--json]');
  for (const [what, file] of [['video', args.video], ['cover', args.cover], ['voice', args.voice]]) {
    if (file && !fs.existsSync(file)) throw new Error(`The ${what} file is missing: ${file}`);
  }
  return args;
}

/** The critic's checks of one file: [{ id, status, detail, fix }]. A voice track given is used as the render's own. */
export async function critique({ video, cover = null, voice = null, cuts = [] }) {
  let dir = null;
  if (voice) {
    // The critic reads the voice from <render dir>/voice_16k.flac: a throw-away folder holds a copy of it.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-run-'));
    const { ffmpeg } = await import('../../src/media/ffmpeg.js');
    const { VOICE_FILE } = await import('../../src/critic/index.js');
    await ffmpeg(['-y', '-v', 'error', '-i', voice, '-ac', '1', '-ar', '16000', '-c:a', 'flac', path.join(dir, VOICE_FILE)]);
  }
  try {
    return await criticChecks({ render: { video_path: video, dir, cover_path: cover }, timings: { cutTimes: cuts } });
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const checks = await critique(args);
    if (args.json) console.log(JSON.stringify(checks, null, 2));
    else for (const c of checks) console.log(`${c.status.toUpperCase().padEnd(6)} ${c.label}: ${c.detail}${c.fix && c.status !== 'pass' ? `\n       → ${c.fix}` : ''}`);
    process.exitCode = checks.some((c) => c.status === 'fail') ? 2 : 0;
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
