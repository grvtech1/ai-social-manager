// Preloaded into every test process: a private, throw-away data directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-test-'));
process.env.ASM_DATA_DIR = dir;
// Tests never download speech models; uploaded narration falls back to word-count timing.
process.env.ASM_DISABLE_WHISPER = '1';
// ...nor the Kokoro voice model (a render that needs it fails fast instead of downloading 325 MB).
process.env.ASM_NO_MODEL_DOWNLOADS = '1';
// Test renders are a few MB in a throw-away folder: the 2 GB a real render needs is not asked of them.
process.env.ASM_MIN_FREE_BYTES = String(300e6);
process.on('exit', () => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows may still hold a handle; the OS temp cleaner will remove it.
  }
});
