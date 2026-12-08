// The ZONOS voice's files on this PC (named in data/local-tools.json, never over HTTP).
import fs from 'node:fs';
import path from 'node:path';
import { localTools } from '../core/local-tools.js';
import { isNetworkPath } from '../core/safe-paths.js';

const isFile = (p) => { try { return !isNetworkPath(p) && path.isAbsolute(p) && fs.statSync(p).isFile(); } catch { return false; } };

/** The ZONOS files on this PC, and what is missing in plain words ([] = ready). */
export function zonosTools() {
  const { zonosDir, risoVoiceRefDir } = localTools();
  const t = { exe: path.join(zonosDir, 'bin', 'llama-tts.exe'), model: path.join(zonosDir, 'ZONOS3-Mini-AD-Q4_K_M.gguf'), mmproj: path.join(zonosDir, 'mmproj.gguf'), ref: path.join(risoVoiceRefDir, 'ref_plus.wav') };
  return { ...t, missing: [
    ...([t.exe, t.model, t.mmproj].every(isFile) ? [] : ['ZONOS is not set up on this PC (zonosDir in data\\local-tools.json)']),
    ...(isFile(t.ref) ? [] : ['Your voice clip ref_plus.wav was not found (risoVoiceRefDir in data\\local-tools.json)']),
  ] };
}
