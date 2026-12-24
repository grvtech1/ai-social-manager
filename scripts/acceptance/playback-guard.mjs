// v2.2 P05 Performance rule: the start-up checks and small helpers of scripts/acceptance/playback-measure.mjs. The script runs
// its OWN app copy, so it must never touch the live app: not its port, not its data folder.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { APP_DATA, MAIN_DATA, scratchProblem } from './safe-scratch.mjs';

/** The live app's dashboard port and its share port. */
export const LIVE_PORTS = Object.freeze([8787, 8788]);
const FLOOR_PORT = 1024;
const OPTIONS = Object.freeze({ '--out': 'out', '--seed': 'seed', '--seeks': 'seeks', '--sections': 'sections', '--section-seconds': 'sectionSeconds' });

/** Why the script may not start on `port` (the app's, and port + 1 for its share listener) with `scratch` as data folder, else null. opts go to scratchProblem (tests). */
export function launchRefusal({ port, scratch, ...opts }) {
  const p = typeof port === 'string' && port.trim() !== '' ? Number(port) : port;
  if (!Number.isInteger(p) || p < FLOOR_PORT || p + 1 > 65535) return `the port ${String(port)} is not a usable port number`;
  const hit = LIVE_PORTS.find((live) => live === p || live === p + 1);
  if (hit !== undefined) return `port ${p} (or its share port ${p + 1}) is the live app's port ${hit}: this script runs its own copy on another port`;
  // The "live" folder is the main checkout's data folder (the live app's); scratchProblem also guards this checkout's own.
  const problem = scratchProblem({ scratch, live: opts.mainData ?? MAIN_DATA ?? APP_DATA, ...opts });
  return problem === null ? null : `data folder refused: ${problem}`;
}

const whole = (name, value) => {
  const n = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isInteger(n) || n < 1) throw new Error(`${name} needs a whole number of at least 1`);
  return n;
};

/**
 * Command line -> { out (absolute path or null), seed, seeks, sections, sectionSeconds, fixture }. Strict: an unknown option or
 * a missing value stops the run before anything starts. --small makes the synthetic take 360x640 at 15 fps (a quick look, not
 * a measurement of a phone-size recording).
 */
export function parseArgs(argv) {
  const o = { out: null, seed: 1, seeks: 50, sections: 3, sectionSeconds: 10, small: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--small') { o.small = true; continue; }
    const key = OPTIONS[arg];
    if (!key) throw new Error(`Unknown option: ${arg}. Options: --out <file.json> --seed <n> --seeks <n> --sections <n> --section-seconds <n> --small`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
    i += 1;
    o[key] = key === 'out' ? path.resolve(value) : whole(arg, value);
  }
  const { small, ...rest } = o;
  return { ...rest, fixture: small ? { width: 360, height: 640, fps: 15, seconds: 60 } : { width: 1080, height: 1920, fps: 30, seconds: 60 } };
}

/** FFmpeg arguments for the synthetic take: test pattern with a tone, an ordinary phone-like file (one key frame every 250 frames). */
export function fixtureOf({ width, height, fps, seconds }, file) {
  return [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `testsrc2=s=${width}x${height}:r=${fps}:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=16000:d=${seconds}`,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-g', '250', '-c:a', 'aac', '-b:a', '64k', '-shortest', file,
  ];
}

const listening = (port) => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});

/** A port in 23000-38999 whose own and next port are both free on 127.0.0.1 and neither is a live one. */
export async function freePort() {
  for (let tries = 0; tries < 50; tries += 1) {
    const port = 23000 + Math.floor(Math.random() * 8000) * 2;
    if (LIVE_PORTS.some((l) => l === port || l === port + 1)) continue;
    if ((await listening(port)) && (await listening(port + 1))) return port;
  }
  throw new Error('No free port found for the app copy');
}

const freeBytes = (dir) => {
  try {
    const s = fs.statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Number.NaN;
  }
};

/** A plain sentence when the disk holding `dir` has less than `floorMb` MB free (or cannot say), else null. `free(dir)` is the tests' stand-in. */
export function lowDisk({ dir, floorMb, free = freeBytes }) {
  const bytes = free(dir);
  if (!Number.isFinite(bytes)) return 'this system cannot tell how much disk is free, so the run does not start';
  const mb = Math.floor(bytes / 1048576);
  return mb < floorMb ? `only ${mb} MB free where the run works; it needs at least ${floorMb} MB` : null;
}
