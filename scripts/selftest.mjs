// Environment self-test: database, secret store, fonts/slides, FFmpeg, local voices, settings.
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { createSecretStore } from '../src/core/secrets.js';
import { ffmpegVersion, ffmpeg } from '../src/media/ffmpeg.js';
import { sceneSvg, svgToPng } from '../src/media/slides.js';
import { kokoroModelReady, listSapiVoices, runKokoro } from '../src/media/tts.js';
import { transcribeWords } from '../src/media/asr.js';
import { fontPaths } from '../src/media/fonts.js';

ensureDataDirs();
let failed = 0;
const check = async (name, fn) => {
  try {
    const detail = await fn();
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name} — ${err.message}${err.hint ? ` (${err.hint})` : ''}`);
  }
};

console.log('Self-test');
await check('Database (node:sqlite, migrations)', () => {
  const db = openDatabase(paths.db);
  const v = db.get('SELECT MAX(version) AS v FROM schema_migrations').v;
  db.close();
  return `schema v${v} at ${paths.db}`;
});
await check('Settings load and validate', () => {
  const db = openDatabase(paths.db);
  const s = getSettings(db);
  db.close();
  return `mode ${s.publishing.mode}, tz ${s.publishing.timezone}`;
});
await check('Secret store round-trip (Windows DPAPI)', async () => {
  const dir = path.join(paths.tmp, 'selftest-secrets');
  const store = createSecretStore({ dir });
  await store.set('anthropic_api_key', 'selftest-value');
  const back = await createSecretStore({ dir }).get('anthropic_api_key');
  fs.rmSync(dir, { recursive: true, force: true });
  if (back !== 'selftest-value') throw new Error('value mismatch');
  return process.platform === 'win32' ? 'DPAPI CurrentUser' : 'AES key file';
});
await check('Fonts (OFL) present', () => {
  const missing = fontPaths().filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`missing ${missing.map((m) => path.basename(m)).join(', ')}`);
  return `${fontPaths().length} files`;
});
await check('Slide rendering (resvg)', () => {
  const db = openDatabase(paths.db);
  const s = getSettings(db);
  db.close();
  const r = sceneSvg({ visual: { type: 'title', kicker: 'Self-test', headline: 'Rendering works' }, settings: s, index: 0, total: 1 });
  const png = svgToPng(r.svg);
  return `${(png.length / 1024).toFixed(0)} KB PNG`;
});
await check('FFmpeg + libass/x264', async () => {
  const v = ffmpegVersion();
  if (!v) throw new Error('FFmpeg not found');
  const { stdout } = await ffmpeg(['-hide_banner', '-buildconf']);
  for (const lib of ['libass', 'libx264', 'libfreetype']) if (!stdout.includes(`enable-${lib}`)) throw new Error(`FFmpeg build lacks ${lib}`);
  return v.split(' ').slice(0, 3).join(' ');
});
await check('Local Windows voices (fallback narration)', async () => {
  const voices = await listSapiVoices();
  if (!voices.length) throw new Error('no SAPI voices — choose another voice provider or upload narration');
  return voices.map((v) => v.name).join(', ');
});
// Kokoro is the default voice. The first run downloads the model (~325 MB) into data/models.
// A failure here is a warning, not a setup failure: the app still works with the Windows voice.
try {
  const had = kokoroModelReady();
  const t0 = Date.now();
  await runKokoro({ jobs: [], voice: 'af_heart', speed: 1, listVoices: true, timeoutMs: 15 * 60_000 });
  console.log(`  ✓ Kokoro neural voice — ${had ? 'model present' : 'model downloaded'}, loads in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
} catch (err) {
  console.log(`  ! Kokoro neural voice — ${err.message}. Renders fail while Kokoro is selected: switch Setup → Production & voice → Voice to "sapi", or re-run setup when online.`);
}
// Whisper times your own recordings (voice, camera, avatar clips) word by word; first run
// downloads ~80 MB. Without it the app falls back to word-count timing — a warning only.
try {
  const tone = path.join(paths.tmp, 'selftest-tone.wav');
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1', tone]);
  const t0 = Date.now();
  await transcribeWords(tone, { language: 'english', timeoutMs: 15 * 60_000 });
  fs.rmSync(tone, { force: true });
  console.log(`  ✓ Whisper speech timing — ready (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
} catch (err) {
  console.log(`  ! Whisper speech timing — ${err.message}. Your recordings will be timed by word count until it works (re-run setup when online).`);
}
const free = fs.statfsSync ? fs.statfsSync(paths.data) : null;
if (free) console.log(`  · Free disk: ${((free.bavail * free.bsize) / 1e9).toFixed(1)} GB`);
console.log(failed ? `${failed} check(s) failed.` : 'All checks passed.');
process.exit(failed ? 1 : 0);
