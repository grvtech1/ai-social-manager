// Makes the sound of a 3D repair shot (P07): the three cues (shot-repair-cues.js) are rendered by the sound engine in ONE bounded child process, and the WAV and receipt it
// writes are checked (shot-sound-check.js) before anything says "sound ready". Nothing here is a setting of the request: the program is fixed (below), the input is small and fixed.
//   soundToolsFrom(pythonExe) -> { python, engineDir, packRoot } | null
//     The ONLY interpreter is <work>/venv-mp/Scripts/python.exe (the `pythonExe` of data/local-tools.json), and the engine is <work>/reels/engine, the recordings <work>/assets-cc0/kenney.
//     Any other name or folder, a relative path or a missing engine file is no tool: the shot is then saved without sound.
//   produceShotSound({ spec, tools, outDir, tmpDir, signal?, timeoutMs? }) -> frozen { state, stemSha256, receiptSha256, events, seatFrame, files: { wav, receipt } }
//     `outDir` ends up with exactly sfx_dry.wav and sfx-receipt.json; on ANY failure it is removed. A cancel rejects with the cancel itself (signal.reason); every other failure is an Error
//     whose message holds no path. The child runs `python -I -X utf8 shot-sound-bridge.py` with the input on stdin, a minimal environment, a time limit, capped output; its whole tree is
//     killed on a limit or a cancel. Only the two approved recordings (PACK_FILES: size and sha256) are copied to a private pack, so no other file can be decoded.
//   copyPack(from, to, table = PACK_FILES) -> the relative names copied (a missing, changed or unlisted file is left out: the engine then says "replacement sound" in the receipt)
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { locateFfmpeg } from '../media/ffmpeg.js';
import { sha256 } from '../core/util.js';
import { fxNames } from './engine/lib/sfxcues.mjs';
import { killTree } from './engine-runner.js';
import { repairCues } from './shot-repair-cues.js';
import { PACK_FILES, SOUND_LIMITS, checkSoundPair } from './shot-sound-check.js';

export const SOUND_TIMEOUT_MS = 30_000;
export const KILL_GRACE_MS = 5_000;
const OUTPUT_CAP = 16 * 1024;
const OGG_CAP = 1024 * 1024;
const BRIDGE = path.join(import.meta.dirname, 'shot-sound-bridge.py');
const KEEP = Object.freeze(['sfx_dry.wav', 'sfx-receipt.json']);
const fold = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const isFile = (p) => {
  try {
    const st = fs.lstatSync(p);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
};
/** Removes a folder or file; a lock (a virus scanner, a child still closing) is retried and never thrown: a clean-up must not change the answer. */
export const rmQuiet = (target) => {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch { /* left for the next sweep of the scratch folder */ }
};
const failed = (why) => new Error(`The sound could not be made (${why}).`);

export function soundToolsFrom(pythonExe) {
  if (typeof pythonExe !== 'string' || !path.isAbsolute(pythonExe)) return null;
  const python = path.resolve(pythonExe);
  const scripts = path.dirname(python);
  const venv = path.dirname(scripts);
  if (fold(python) !== fold(path.join(venv, 'Scripts', 'python.exe'))) return null; // exactly this name, nothing like python3.exe or pythonw.exe
  if (path.basename(venv).toLowerCase() !== 'venv-mp') return null;
  const work = path.dirname(venv);
  const engineDir = path.join(work, 'reels', 'engine');
  if (![python, path.join(engineDir, 'audio_reel.py'), path.join(engineDir, 'audio_receipt.py')].every(isFile)) return null;
  return Object.freeze({ python, engineDir, packRoot: path.join(work, 'assets-cc0', 'kenney') });
}

export function copyPack(from, to, table = PACK_FILES) {
  const copied = [];
  for (const [rel, want] of Object.entries(table)) {
    try {
      const source = path.join(from, ...rel.split('/'));
      if (!isFile(source) || fs.statSync(source).size !== want.bytes || want.bytes > OGG_CAP) continue;
      const bytes = fs.readFileSync(source);
      if (bytes.length !== want.bytes || sha256(bytes) !== want.sha256) continue; // what was hashed is what is written: the file is not read again
      const target = path.join(to, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: 'wx' });
      copied.push(rel);
    } catch {
      /* this recording is not used: the engine's own sound takes its place and the receipt says so */
    }
  }
  return copied;
}

/** The child's environment: what Windows and the recording decoder (ffmpeg, by name) need, nothing of the app's. */
function childEnv(tmpDir, ffmpegDir) {
  const system = process.env.SystemRoot || 'C:\\Windows';
  const search = [ffmpegDir, path.join(system, 'System32')].filter(Boolean).join(path.delimiter);
  return { SystemRoot: system, windir: system, PATH: search, TEMP: tmpDir, TMP: tmpDir, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', PYTHONNOUSERSITE: '1' };
}

function ffmpegDirOf(given) {
  if (given !== undefined) return given;
  try {
    return path.dirname(locateFfmpeg().ffmpeg);
  } catch {
    return null; // no decoder: the recordings fail, the engine's own sound plays and says so
  }
}

/** Runs the child to its end. Resolves with the bridge's answer line; rejects (after the tree is stopped) on a limit, a cancel or a failure. */
function runChild({ child, input, signal, timeoutMs, kill, graceMs }) {
  return new Promise((resolve, reject) => {
    let out = '';
    let stopped = null;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const stop = async (error) => {
      if (stopped) return;
      stopped = error;
      try {
        await kill(child);
      } catch { /* the child may already be gone */ }
      // wait (not longer than the grace) until the child has really closed, so its folder can be removed
      if (child.exitCode === null && child.signalCode === null) await new Promise((done) => { child.once('close', done); setTimeout(done, graceMs); });
      finish(reject, error);
    };
    const onAbort = () => stop(signal.reason ?? new Error('stopped'));
    const timer = setTimeout(() => stop(failed('it took too long')), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    let seen = 0;
    child.stdout.on('data', (d) => {
      if (stopped) return; // a child being stopped is not listened to any more
      seen += d.length;
      if (seen > OUTPUT_CAP) return stop(failed('it printed too much'));
      out += d;
    });
    child.stderr.on('data', () => {}); // captured nowhere: a message of the engine is never shown
    child.once('error', () => stop(failed('the program did not start')));
    child.once('close', (code) => {
      if (stopped) return finish(reject, stopped);
      const line = out.split(/\r?\n/).reverse().find((l) => l.startsWith('SHOTSOUND'));
      if (code !== 0 || !line || line.startsWith('SHOTSOUND-ERROR')) return finish(reject, failed('the sound engine stopped'));
      return finish(resolve, line);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    if (signal?.aborted) onAbort();
  });
}

const answerOf = (line) => {
  try {
    const { receiptSha256 } = JSON.parse(line.slice('SHOTSOUND '.length));
    return typeof receiptSha256 === 'string' ? receiptSha256 : null;
  } catch {
    return null;
  }
};

/** The two kept files, read with their size caps; any other file the engine wrote is removed. */
function readPair(outDir) {
  for (const name of fs.readdirSync(outDir)) if (!KEEP.includes(name)) rmQuiet(path.join(outDir, name));
  const read = (name, cap) => {
    const file = path.join(outDir, name);
    if (!isFile(file) || fs.statSync(file).size > cap) throw failed('a sound file is missing or too big');
    return fs.readFileSync(file);
  };
  return { wav: read('sfx_dry.wav', SOUND_LIMITS.wavBytes), receipt: read('sfx-receipt.json', SOUND_LIMITS.receiptBytes) };
}

export async function produceShotSound({
  spec, tools, outDir, tmpDir, signal, timeoutMs = SOUND_TIMEOUT_MS, killGraceMs = KILL_GRACE_MS, _spawn = spawn, _kill, _names, _ffmpegDir,
}) {
  if (!tools) throw failed('no sound engine is set up');
  const asked = repairCues({ spec, names: _names ?? fxNames(path.join(tools.engineDir, 'audio_reel.py')) });
  signal?.throwIfAborted();
  const work = path.join(tmpDir, `sound-${crypto.randomBytes(6).toString('hex')}`);
  rmQuiet(outDir);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  try {
    const pack = path.join(work, 'pack');
    fs.mkdirSync(pack);
    copyPack(tools.packRoot, pack);
    const input = JSON.stringify({ engineDir: tools.engineDir, outDir, events: { durationS: asked.durationS, cues: asked.cues, dropped: asked.dropped, kenney_sfx_root: pack } });
    const child = behind(_spawn(tools.python, ['-I', '-X', 'utf8', BRIDGE], { cwd: work, env: childEnv(work, ffmpegDirOf(_ffmpegDir)), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
    const line = await runChild({ child, input, signal, timeoutMs, kill: _kill ?? ((c) => killTree(c, spawn, killGraceMs)), graceMs: killGraceMs });
    const { wav, receipt } = readPair(outDir);
    const checked = checkSoundPair({ wav, receipt, asked });
    if (answerOf(line) !== checked.receiptSha256) throw failed('the receipt is not the one the engine named');
    return Object.freeze({ ...checked, seatFrame: asked.seatFrame, files: Object.freeze({ wav: path.join(outDir, KEEP[0]), receipt: path.join(outDir, KEEP[1]) }) });
  } catch (err) {
    rmQuiet(outDir);
    throw err;
  } finally {
    rmQuiet(work);
  }
}
