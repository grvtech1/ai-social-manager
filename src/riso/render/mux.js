// Run riso mux.mjs from stageDir to produce the final mp4.
//
// mux.mjs contract (render.mjs line 4 + mux.mjs line 9):
//   node mux.mjs <video | segments.txt> <mix.wav> <out.mp4>
// With --segments-only, render writes segments.txt; we pass that as the video argument.
// mux.mjs handles segments.txt natively via ffmpeg concat.
//
// Security: shell: false, windowsHide: true, system env only; stdout/stderr stripped of abs paths.
// Cancel or timeout kills the whole tree (mux.mjs starts ffmpeg), via runChild.
import path from 'node:path';
import { stripAbsPaths } from '../../core/strip-paths.js';
import { baseChildEnv, runChild } from './run-render.js';

const MUX_SCRIPT = 'mux.mjs';
const MUX_TIMEOUT_MS = 15 * 60_000; // 15 minutes: two-pass loudnorm + H.264 encode

/**
 * Run <stageDir>/mux.mjs <segmentsTxt> <mixWav> <outMp4>.
 *
 * @param {{ stageDir: string, segmentsTxt: string, mixWav: string, outMp4: string, lemoLibDir?: string, signal?: AbortSignal }} opts
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export async function runMux({ stageDir, segmentsTxt, mixWav, outMp4, lemoLibDir = '', signal }) {
  const script = path.join(stageDir, MUX_SCRIPT);
  // Same rule as every riso child: system + profile folders only, never the app's whole environment.
  const env = { ...baseChildEnv(), ...(lemoLibDir ? { LIB: lemoLibDir } : {}) };
  try {
    return await runChild(process.execPath, [script, segmentsTxt, mixWav, outMp4], {
      cwd: stageDir, env, timeoutMs: MUX_TIMEOUT_MS, signal,
    });
  } catch (err) {
    const e = new Error(`mux.mjs failed: ${stripAbsPaths(err.message ?? '').slice(0, 500)}`);
    e.code = err.code === 'riso_child_cancelled' ? 'riso_render_cancelled' : 'riso_mux_failed';
    throw e;
  }
}
