// Run riso mux.mjs from stageDir to produce the final mp4.
//
// mux.mjs contract (render.mjs line 4 + mux.mjs line 9):
//   node mux.mjs <video | segments.txt> <mix.wav> <out.mp4>
// With --segments-only, render writes segments.txt; we pass that as the video argument.
// mux.mjs handles segments.txt natively via ffmpeg concat.
//
// Security: shell: false, windowsHide: true; stdout/stderr stripped of abs paths.
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stripAbsPaths } from '../../core/strip-paths.js';

const execFileAsync = promisify(execFile);
const MUX_SCRIPT = 'mux.mjs';
const MUX_TIMEOUT_MS = 15 * 60_000; // 15 minutes: two-pass loudnorm + H.264 encode
const MAX_OUTPUT = 256 * 1024;       // 256 KB: stderr holds loudness summary only

/**
 * Run <stageDir>/mux.mjs <segmentsTxt> <mixWav> <outMp4>.
 *
 * @param {{ stageDir: string, segmentsTxt: string, mixWav: string, outMp4: string, lemoLibDir?: string, signal?: AbortSignal }} opts
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export async function runMux({ stageDir, segmentsTxt, mixWav, outMp4, lemoLibDir = '', signal }) {
  const script = path.join(stageDir, MUX_SCRIPT);
  const env = {
    ...process.env,
    ...(lemoLibDir ? { LIB: lemoLibDir } : {}),
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUTF8: '1',
  };
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [script, segmentsTxt, mixWav, outMp4],
      {
        cwd: stageDir,
        env,
        shell: false,
        windowsHide: true,
        timeout: MUX_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT,
        ...(signal ? { signal } : {}),
      },
    );
    return {
      stdout: stripAbsPaths(stdout ?? '').slice(0, MAX_OUTPUT),
      stderr: stripAbsPaths(stderr ?? '').slice(0, MAX_OUTPUT),
    };
  } catch (err) {
    const msg = stripAbsPaths(err.message ?? '').slice(0, 500);
    const stderr = stripAbsPaths(err.stderr ?? '').slice(0, 500);
    const e = new Error(`mux.mjs failed: ${msg}`);
    e.code = 'riso_mux_failed';
    e.detail = stderr;
    throw e;
  }
}
