// The cover's eyes, measured by MediaPipe on this PC (scripts/creator/look/eyes_check.py, run by the Python named
// as pythonExe in data/local-tools.json). The cover never leaves the PC.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBinary } from '../media/ffmpeg.js';
import { locatePython } from '../core/local-tools.js';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'creator', 'look', 'eyes_check.py');

/** { faces, eyes_open, gaze } for an image (eyes_open null when no face), or { error }. Throws when Python is missing. */
export async function coverEyes(file, { python = locatePython, run = runBinary } = {}) {
  const exe = python();
  const r = await run(exe, ['-I', SCRIPT, file], { timeoutMs: 2 * 60_000 });
  const line = String(r.stdout ?? '').trim().split('\n').at(-1);
  try {
    return JSON.parse(line);
  } catch {
    return { error: 'the eye check gave no result' };
  }
}
