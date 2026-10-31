// Acceptance: cursor-cc reel, voice-flow port.
// Run by hand only (not in the automated test suite):
//   node scripts/acceptance/cursor-cc-voice-flow.mjs
//
// Reads real WAVs from AI-PopUp-work/voice-data/cursor-cc-run1/.
// Writes REPORT.md and out-cursor-cc.wav to AI-PopUp-review/190-PORT-VOICE-FLOW/.
//
// Critical assertion: u14 must NOT be seed 21 (MUST_HEAR /\bSVC\b/ excludes seed 21
// which heard "ASVC" instead of "SVC").
//
// Exits 0 on pass, 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// External paths (outside the repo — never read inside data/ or .env).
const WAV_DIR     = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\voice-data\\cursor-cc-run1';
const UNITS_FILE  = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\cursor-cc\\voice\\job-inputs\\units_v1.json';
const ASR_FILE    = path.join(WAV_DIR, 'asr.json');
const PICKS_V3_F  = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\cursor-cc\\voice\\picks_v3.json';
const OUT_DIR     = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-review\\190-PORT-VOICE-FLOW';

// Chapter starts for this reel: units where a new scene begins.
const CHAPTER_STARTS = new Set(['u02', 'u06', 'u11', 'u14', 'u18', 'u21']);

// MUST_HEAR for u14: heard must contain standalone "SVC".
// Seed 21 heard "ASVC" — the word boundary before the 'S' in "ASVC" is absent so
// /\bSVC\b/ does not match, excluding seed 21 from Viterbi for this unit.
const MUST_HEAR = {
  u14: [/\bSVC\b/i],
};

const SAMPLE_RATE   = 48000;
const LEAD_S        = 0.12;
const GAP_SAME_S    = 0.25;   // gap between units in the same scene
const GAP_CROSS_S   = 0.45;   // gap between units across a scene boundary

// ── helpers ──────────────────────────────────────────────────────────────────

function check(cond, label) {
  if (!cond) throw new Error(`FAIL: ${label}`);
  console.log(`  pass: ${label}`);
}

/** Run ffmpeg silencedetect on a WAV file; return the raw stderr string. */
function silencedetectStderr(wavFile) {
  const r = spawnSync('ffmpeg', [
    '-i', wavFile,
    '-af', 'silencedetect=noise=-38dB:d=0.22',
    '-f', 'null', '-',
  ], { encoding: 'utf8', timeout: 30_000 });
  if (r.status !== 0 && !r.stderr) throw new Error(`ffmpeg failed on ${wavFile}: ${r.error}`);
  return r.stderr ?? '';
}

/** Parse the Duration: h:m:s line from ffmpeg stderr. Returns 0 if absent. */
function durationFromStderr(stderr) {
  const m = /Duration:\s+(\d+):(\d+):([\d.]+)/.exec(stderr);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * Extract the raw PCM payload from a WAV buffer.
 * Walks the RIFF chunk list to find the 'data' chunk; tolerates extra chunks
 * (INFO, LIST, etc.) between 'fmt ' and 'data'.
 */
function extractPcm(wavBuf) {
  let off = 12;  // skip RIFF / WAVE headers
  while (off + 8 <= wavBuf.length) {
    const tag = wavBuf.toString('ascii', off, off + 4);
    const sz  = wavBuf.readUInt32LE(off + 4);
    if (tag === 'data') return wavBuf.subarray(off + 8, off + 8 + sz);
    off += 8 + sz + (sz % 2);  // chunks are word-aligned
  }
  throw new Error('no data chunk found in WAV');
}

/** Write a minimal 44-byte PCM WAV header. */
function wavHeader(pcmBytes) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);           h.writeUInt32LE(36 + pcmBytes, 4);
  h.write('WAVE', 8);           h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);      h.writeUInt16LE(1, 20);  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SAMPLE_RATE, 24);
  h.writeUInt32LE(SAMPLE_RATE * 2, 28);
  h.writeUInt16LE(2, 32);       h.writeUInt16LE(16, 34);
  h.write('data', 36);          h.writeUInt32LE(pcmBytes, 40);
  return h;
}

/** RMS loudness in dBFS relative to full-scale Int16. */
function rmsDb(pcm) {
  if (pcm.length < 2) return -Infinity;
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 2) {
    const s = pcm.readInt16LE(i);
    sum += s * s;
  }
  const rms = Math.sqrt(sum / (pcm.length / 2));
  return rms > 0 ? 20 * Math.log10(rms / 32768) : -Infinity;
}

// ── check ffmpeg is on PATH ────────────────────────────────────────────────

{
  const r = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('ffmpeg not found on PATH — install ffmpeg and try again.');
    process.exit(1);
  }
}

// ── load input data ───────────────────────────────────────────────────────

const unitsJson = JSON.parse(fs.readFileSync(UNITS_FILE, 'utf8'));
const asrData   = JSON.parse(fs.readFileSync(ASR_FILE, 'utf8'));
const picksV3   = JSON.parse(fs.readFileSync(PICKS_V3_F, 'utf8'));

const units = unitsJson.units;   // [{id, text}, ...]

// Assign sceneIds: units before the first CHAPTER_START share scene "s0";
// each CHAPTER_START begins a new scene number.
{
  let sceneNo = 0;
  for (const u of units) {
    if (CHAPTER_STARTS.has(u.id)) sceneNo++;
    u.sceneId = `s${sceneNo}`;
  }
}

// ── import pure functions from voice-pick.js ──────────────────────────────
// These are the same functions used by the app in production.
// We avoid importing candidatePauses / candidateFullPauses (they need a job
// context); we run ffmpeg directly with spawnSync instead.

const mod = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const { parseSilencedetectFull, countSyllables, pickNarration, smoothPausesBuffer } =
  await mod('src/content/voice-pick.js');

// ── run silencedetect on every candidate WAV ─────────────────────────────

const totalCandidates = units.reduce((n, u) => n + (asrData[u.id]?.takes?.length ?? 0), 0);
console.log(`Running ffmpeg silencedetect on ${totalCandidates} WAV files (this takes ~1-2 min)...`);

// candidatesByUnit[i]: array of {seed, asrScore, heard, sylPerS, pauses, longest, fullPauses}
// fullPauses is stored alongside but NOT passed to pickNarration (it only needs count/longest).
const candidatesByUnit = [];
// fullPausesByUnit[i][j]: full pause array for smoothPausesBuffer after picking
const fullPausesByUnit = [];

for (const unit of units) {
  const asrUnit = asrData[unit.id];
  if (!asrUnit) throw new Error(`asr.json missing unit ${unit.id}`);
  const cands    = [];
  const fpPerCand = [];
  for (const take of asrUnit.takes) {
    const wavFile = path.join(WAV_DIR, `v_${unit.id}_s${take.seed}.wav`);
    const stderr  = silencedetectStderr(wavFile);
    const total   = durationFromStderr(stderr) || take.dur;
    const full    = parseSilencedetectFull(stderr, total);
    const syl     = countSyllables(unit.text);
    const speech  = Math.max(take.dur - (full.totalPauseS ?? 0), 0.1);
    cands.push({
      seed:     take.seed,
      asrScore: take.score,
      heard:    take.heard,
      sylPerS:  syl / speech,
      pauses:   full.count,
      longest:  full.longest,
    });
    fpPerCand.push(full.pauses);
  }
  candidatesByUnit.push(cands);
  fullPausesByUnit.push(fpPerCand);
}

console.log('silencedetect done. Running Viterbi...');

// ── run pickNarration ─────────────────────────────────────────────────────

const picked = pickNarration(units, candidatesByUnit, {
  mustHear:    MUST_HEAR,
  manualSeeds: {},
});

// ── build report ──────────────────────────────────────────────────────────

const lines = [];

lines.push('# cursor-cc voice-flow acceptance report');
lines.push(`Generated: ${new Date().toISOString()}`);
lines.push('');

// -- seed comparison ---------------------------------------------------------

lines.push('## 1. Seed comparison (our Viterbi vs picks_v3)');
lines.push('');
lines.push('Unit  | Our seed | v3 seed | Match | needsReview | our rate | v3 rate');
lines.push('------|----------|---------|-------|-------------|----------|--------');

let matchCount = 0;
const ourRates = [];
const v3Rates  = [];

for (let i = 0; i < units.length; i++) {
  const unit    = units[i];
  const ourSeed = picked[i].seed;
  const v3Entry = picksV3.picks[unit.id];
  const v3Seed  = v3Entry?.seed;
  const match   = ourSeed === v3Seed;
  if (match) matchCount++;

  // Our rate: from the candidate we picked.
  const ourCand  = candidatesByUnit[i].find(c => c.seed === ourSeed);
  const ourRate  = ourCand?.sylPerS ?? 0;
  ourRates.push(ourRate);

  const v3Rate   = v3Entry?.syl_per_s ?? 0;
  v3Rates.push(v3Rate);

  lines.push(
    `${unit.id.padEnd(6)}` +
    `| ${String(ourSeed).padEnd(9)}` +
    `| ${String(v3Seed ?? '-').padEnd(8)}` +
    `| ${match ? 'YES' : 'no '}   ` +
    `| ${String(picked[i].needsReview).padEnd(12)}` +
    `| ${ourRate.toFixed(2).padStart(7)} ` +
    `| ${v3Rate.toFixed(2)}`
  );
}
lines.push('');
lines.push(`Match rate: ${matchCount}/${units.length} (${Math.round(matchCount/units.length*100)}%)`);
lines.push('');

// Critical check.
const u14Idx  = units.findIndex(u => u.id === 'u14');
const u14Pick = picked[u14Idx];
const u14Pass = u14Pick.seed !== 21;
lines.push(`u14 MUST_HEAR check: picked seed=${u14Pick.seed} (must not be 21) — ${u14Pass ? 'PASS' : 'FAIL'}`);
lines.push('');

// -- rate jumps ---------------------------------------------------------------

lines.push('## 2. Rate jumps > 1 syl/s between adjacent units');
lines.push('');

let v3JumpCount  = 0;
let ourJumpCount = 0;

for (let i = 1; i < units.length; i++) {
  const v3Jump  = Math.abs(v3Rates[i]  - v3Rates[i - 1]);
  const ourJump = Math.abs(ourRates[i] - ourRates[i - 1]);
  if (v3Jump > 1) {
    v3JumpCount++;
    lines.push(`  ${units[i-1].id}→${units[i].id}: v3 jump=${v3Jump.toFixed(2)} syl/s (seeds ${picksV3.picks[units[i-1].id]?.seed}→${picksV3.picks[units[i].id]?.seed})`);
  }
  if (ourJump > 1) {
    ourJumpCount++;
    lines.push(`  ${units[i-1].id}→${units[i].id}: our jump=${ourJump.toFixed(2)} syl/s (seeds ${picked[i-1].seed}→${picked[i].seed})`);
  }
}
if (v3JumpCount === 0 && ourJumpCount === 0) lines.push('  None.');
lines.push('');
lines.push(`Before (picks_v3): ${v3JumpCount} jump(s) > 1 syl/s`);
lines.push(`After  (Viterbi):  ${ourJumpCount} jump(s) > 1 syl/s`);
lines.push('');

// -- smooth pauses + assemble -------------------------------------------------

lines.push('## 3. Silence smoothing and assembly');
lines.push('');

const pcmParts = [Buffer.alloc(Math.round(LEAD_S * SAMPLE_RATE) * 2)];  // lead silence

let shortenedUnits = 0;
let totalSavedMs   = 0;

for (let i = 0; i < units.length; i++) {
  const unit        = units[i];
  const seed        = picked[i].seed;
  const takeIdx     = asrData[unit.id].takes.findIndex(t => t.seed === seed);
  const fp          = fullPausesByUnit[i][takeIdx] ?? [];
  const commaCount  = (unit.text.match(/[,?।!]/g) ?? []).length;

  const wavFile = path.join(WAV_DIR, `v_${unit.id}_s${seed}.wav`);
  const rawPcm  = extractPcm(fs.readFileSync(wavFile));

  const smoothed = smoothPausesBuffer(rawPcm, SAMPLE_RATE, commaCount, fp);

  if (smoothed !== rawPcm) {
    shortenedUnits++;
    const savedMs = Math.round((rawPcm.length - smoothed.length) / (SAMPLE_RATE * 2) * 1000);
    totalSavedMs += savedMs;
    lines.push(
      `  ${unit.id} seed${seed}: ${fp.length} pause(s); saved ~${savedMs} ms ` +
      `(${(rawPcm.length/2/SAMPLE_RATE).toFixed(3)}s → ${(smoothed.length/2/SAMPLE_RATE).toFixed(3)}s)`
    );
  }

  pcmParts.push(smoothed);

  // Inter-unit gap.
  if (i < units.length - 1) {
    const crossScene = units[i + 1].sceneId !== unit.sceneId;
    const gapS       = crossScene ? GAP_CROSS_S : GAP_SAME_S;
    pcmParts.push(Buffer.alloc(Math.round(gapS * SAMPLE_RATE) * 2));
  }
}

if (shortenedUnits === 0) {
  lines.push('  No pauses exceeded the cap — all within limits.');
}
lines.push('');
lines.push(`Shortened: ${shortenedUnits} unit(s), ~${totalSavedMs} ms saved total`);
lines.push('');

// -- output WAV ---------------------------------------------------------------

const totalPcm  = Buffer.concat(pcmParts);
const durationS = totalPcm.length / (SAMPLE_RATE * 2);
const loudnessDb = rmsDb(totalPcm);

lines.push('## 4. Output WAV');
lines.push('');
lines.push(`Duration:     ${durationS.toFixed(2)} s`);
lines.push(`RMS loudness: ${loudnessDb.toFixed(1)} dBFS`);
lines.push('');

fs.mkdirSync(OUT_DIR, { recursive: true });

const wavPath    = path.join(OUT_DIR, 'out-cursor-cc.wav');
const reportPath = path.join(OUT_DIR, 'REPORT.md');

const outBuf = Buffer.concat([wavHeader(totalPcm.length), totalPcm]);
fs.writeFileSync(wavPath, outBuf);
lines.push(`WAV written: ${wavPath} (${(outBuf.length / 1024 / 1024).toFixed(1)} MB)`);
lines.push('');

// -- verdict ------------------------------------------------------------------

lines.push('## Verdict');
lines.push('');
lines.push(u14Pass ? 'PASS' : 'FAIL');
lines.push('');

const report = lines.join('\n');
fs.writeFileSync(reportPath, report);

console.log('\n' + report);
console.log(`Report: ${reportPath}`);

// Runtime assertions (checked last so the report is always written).
check(u14Pass, `u14 seed=${u14Pick.seed} is not 21`);

process.exit(0);
