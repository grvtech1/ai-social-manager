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
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// External paths (outside the repo — never read inside data/ or .env).
const WAV_DIR      = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\voice-data\\cursor-cc-run1';
const UNITS_FILE   = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\cursor-cc\\voice\\job-inputs\\units_v1.json';
const ASR_FILE     = path.join(WAV_DIR, 'asr.json');
const PICKS_V3_F   = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\cursor-cc\\voice\\picks_v3.json';
const TIMELINE_F   = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\cursor-cc\\voice\\vo_timeline_v3.json';
const OUT_DIR      = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-review\\190-PORT-VOICE-FLOW';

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

// ── load input data ───────────────────────────────────────────────────────

const unitsJson  = JSON.parse(fs.readFileSync(UNITS_FILE, 'utf8'));
const asrData    = JSON.parse(fs.readFileSync(ASR_FILE, 'utf8'));
const picksV3    = JSON.parse(fs.readFileSync(PICKS_V3_F, 'utf8'));
const timelineV3 = JSON.parse(fs.readFileSync(TIMELINE_F, 'utf8'));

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

const mod = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const { countSyllables, wavStats, pickNarration, smoothPausesBuffer, remapTime, skelMatchRatio, keyTermsFor } =
  await mod('src/content/voice-pick.js');

// ── run wavStats on every candidate WAV ──────────────────────────────────

const totalCandidates = units.reduce((n, u) => n + (asrData[u.id]?.takes?.length ?? 0), 0);
console.log(`Running wavStats on ${totalCandidates} WAV files (pure PCM, no ffmpeg)...`);

// candidatesByUnit[i]: array of {seed, asrScore, heard, sylPerS, count, longest, innerPauses}
const candidatesByUnit = [];

for (const unit of units) {
  const asrUnit = asrData[unit.id];
  if (!asrUnit) throw new Error(`asr.json missing unit ${unit.id}`);
  const cands = [];
  for (const take of asrUnit.takes) {
    const wavFile = path.join(WAV_DIR, `v_${unit.id}_s${take.seed}.wav`);
    const rawBuf  = fs.readFileSync(wavFile);
    const pcm     = extractPcm(rawBuf);
    const stats   = wavStats(pcm, SAMPLE_RATE, unit.text);
    cands.push({
      seed:        take.seed,
      asrScore:    take.score,
      heard:       take.heard,
      sylPerS:     stats.sylPerS,
      pauses:      stats.count,
      longest:     stats.longest,
      innerPauses: stats.innerPauses,
    });
  }
  candidatesByUnit.push(cands);
}

console.log('wavStats done. Running Viterbi...');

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

  const ourCand  = candidatesByUnit[i].find(c => c.seed === ourSeed);
  const ourRate  = ourCand?.sylPerS ?? 0;
  ourRates.push(ourRate);

  const v3Rate = v3Entry?.syl_per_s ?? 0;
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

// -- good-take diagnostic for differing units ---------------------------------

lines.push('## 2. Good-take diagnostic (differing units: skelMatch per seed, step that drops/keeps)');
lines.push('');
lines.push('Per-unit good-take selection shows which step is the last filter and which seeds survive.');
lines.push('Steps: (1) MUST_HEAR patterns  (2) keys_ok Latin key terms  (3) skelMatch ≥ best−0.03');
lines.push('');
lines.push('Unit  | Seed | asrScore | skelMatch | keys_ok | step3_ok | kept | our pick | v3 pick');
lines.push('------|------|----------|-----------|---------|----------|------|----------|--------');

for (let i = 0; i < units.length; i++) {
  const unit    = units[i];
  const ourSeed = picked[i].seed;
  const v3Seed  = picksV3.picks[unit.id]?.seed;
  if (ourSeed === v3Seed) continue;   // only show differing units

  const cands   = candidatesByUnit[i];
  const keys    = keyTermsFor(unit.text);
  const mustPat = MUST_HEAR[unit.id] ?? null;

  // Replicate goodTakes steps for diagnostics.
  let step1cands = cands;
  if (mustPat) {
    const passing = cands.filter(c => mustPat.every(p => p.test(c.heard ?? '')));
    if (passing.length > 0) step1cands = passing;
  }
  let step2cands = step1cands;
  if (keys.length > 0) {
    const keyed = step1cands.filter(c => keys.every(k => k.pattern.test(c.heard ?? '')));
    if (keyed.length > 0) step2cands = keyed;
  }
  const withMatch = step2cands.map(c => ({
    ...c, _m: Math.round(skelMatchRatio(c.heard ?? '', unit.text ?? '') * 1000) / 1000,
  }));
  const bestM = Math.max(...withMatch.map(c => c._m));
  const step3Set = new Set(withMatch.filter(c => c._m >= bestM - 0.03).map(c => c.seed));

  for (const c of cands) {
    const keysOk = keys.length === 0 || keys.every(k => k.pattern.test(c.heard ?? ''));
    const sm     = Math.round(skelMatchRatio(c.heard ?? '', unit.text ?? '') * 1000) / 1000;
    const step3ok = step3Set.has(c.seed);
    const kept   = step3Set.has(c.seed);
    lines.push(
      `${unit.id.padEnd(6)}` +
      `| ${String(c.seed).padEnd(5)}` +
      `| ${c.asrScore.toFixed(3).padStart(8)}  ` +
      `| ${sm.toFixed(3).padStart(9)} ` +
      `| ${String(keysOk).padEnd(8)}` +
      `| ${String(step3ok).padEnd(9)}` +
      `| ${kept ? 'YES' : 'no '}  ` +
      `| ${c.seed === ourSeed ? '← ours' : '      '}` +
      `${c.seed === v3Seed   ? '  ← v3' : ''}`
    );
  }
  lines.push('');
}
lines.push('Note: units not shown here matched v3 seed exactly (good-take set not a factor).');
lines.push('');

// -- rate jumps ---------------------------------------------------------------

lines.push('## 3. Rate jumps > 1 syl/s between adjacent units');
lines.push('');

let v3JumpCount  = 0;
let ourJumpCount = 0;

for (let i = 1; i < units.length; i++) {
  const v3Jump  = Math.abs(v3Rates[i]  - v3Rates[i - 1]);
  const ourJump = Math.abs(ourRates[i] - ourRates[i - 1]);
  if (v3Jump > 1) {
    v3JumpCount++;
    lines.push(
      `  v3  ${units[i-1].id}→${units[i].id}: jump=${v3Jump.toFixed(2)} syl/s ` +
      `(seeds ${picksV3.picks[units[i-1].id]?.seed}→${picksV3.picks[units[i].id]?.seed})`
    );
  }
  if (ourJump > 1) {
    ourJumpCount++;
    lines.push(
      `  ours ${units[i-1].id}→${units[i].id}: jump=${ourJump.toFixed(2)} syl/s ` +
      `(seeds ${picked[i-1].seed}→${picked[i].seed})`
    );
  }
}
if (v3JumpCount === 0 && ourJumpCount === 0) lines.push('  None.');
lines.push('');
lines.push(`Before (picks_v3): ${v3JumpCount} jump(s) > 1 syl/s`);
lines.push(`After  (Viterbi):  ${ourJumpCount} jump(s) > 1 syl/s`);
lines.push('');

// -- smooth pauses + assemble -------------------------------------------------

lines.push('## 4. Silence smoothing and assembly');
lines.push('');

const pcmParts = [Buffer.alloc(Math.round(LEAD_S * SAMPLE_RATE) * 2)];  // lead silence

let shortenedUnits = 0;
let totalSavedMs   = 0;

// cutsPerUnit[i] = cuts[] for unit i (populated below)
const cutsPerUnit    = [];
const rawPcmPerUnit  = [];

for (let i = 0; i < units.length; i++) {
  const unit       = units[i];
  const seed       = picked[i].seed;
  const cand       = candidatesByUnit[i].find(c => c.seed === seed);
  const commaCount = (unit.text.match(/[,?।!]/g) ?? []).length;

  const wavFile = path.join(WAV_DIR, `v_${unit.id}_s${seed}.wav`);
  const rawBuf  = fs.readFileSync(wavFile);
  const rawPcm  = extractPcm(rawBuf);

  const { pcm: smoothedPcm, cuts } = smoothPausesBuffer(
    rawPcm, SAMPLE_RATE, commaCount, cand?.innerPauses ?? []
  );

  cutsPerUnit.push(cuts);
  rawPcmPerUnit.push(rawPcm);

  if (cuts.length > 0) {
    shortenedUnits++;
    const savedMs = Math.round((rawPcm.length - smoothedPcm.length) / (SAMPLE_RATE * 2) * 1000);
    totalSavedMs += savedMs;
    const pauseDescs = cuts.map(c => `@${c.origS.toFixed(3)}s−${(c.removeS*1000).toFixed(0)}ms`).join(', ');
    lines.push(
      `  ${unit.id} seed${seed}: ${cuts.length} cut(s) [${pauseDescs}]; saved ~${savedMs} ms ` +
      `(${(rawPcm.length/2/SAMPLE_RATE).toFixed(3)}s → ${(smoothedPcm.length/2/SAMPLE_RATE).toFixed(3)}s)`
    );
  }

  pcmParts.push(smoothedPcm);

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

// -- caption timing check (words after shortened pauses) ----------------------

lines.push('## 5. Caption-timing check (5 words after each shortened pause)');
lines.push('');
lines.push('Unit    | Word       | origS   | removeS  | newS    | shift');
lines.push('--------|------------|---------|----------|---------|------');

let captionCheckCount = 0;

for (let i = 0; i < units.length && captionCheckCount < 3; i++) {
  const cuts = cutsPerUnit[i];
  if (!cuts || cuts.length === 0) continue;

  const unit   = units[i];
  const seed   = picked[i].seed;
  const firstCut = cuts[0];

  // Get word timing from vo_timeline_v3. Word positions are absolute (timeline)
  // so subtract the unit's absolute start to get unit-relative times — the
  // same coordinate system as cuts.origS.
  const tlUnit     = timelineV3.units[unit.id];
  const unitOffset = tlUnit?.a ?? 0;
  // unit-relative words: a_rel = a_abs - unitOffset
  const words = (tlUnit?.words ?? []).map(w => ({
    roman: w.roman,
    a:     Number((w.a - unitOffset).toFixed(3)),
  }));

  // Find up to 5 words starting after the cut point (unit-relative).
  const wordsAfter = words
    .filter(w => w.a >= firstCut.origS)
    .slice(0, 5);

  if (wordsAfter.length === 0) {
    // Synthetic proof: place 5 words at 0.05s intervals just after the cut.
    for (let j = 0; j < 5; j++) {
      const origS   = Number((firstCut.origS + 0.05 * (j + 1)).toFixed(3));
      const newS    = Number(remapTime(origS, cuts).toFixed(3));
      const shiftMs = Math.round((origS - newS) * 1000);
      lines.push(
        `${unit.id.padEnd(8)}| ${'(synth)'.padEnd(11)}` +
        `| ${origS.toFixed(3).padStart(7)} ` +
        `| ${(firstCut.removeS).toFixed(3).padStart(8)} ` +
        `| ${newS.toFixed(3).padStart(7)} ` +
        `| −${shiftMs}ms`
      );
    }
  } else {
    for (const w of wordsAfter) {
      const origS   = w.a;
      const newS    = Number(remapTime(origS, cuts).toFixed(3));
      const shiftMs = Math.round((origS - newS) * 1000);
      lines.push(
        `${unit.id.padEnd(8)}| ${(w.roman ?? '?').slice(0,10).padEnd(11)}` +
        `| ${origS.toFixed(3).padStart(7)} ` +
        `| ${firstCut.removeS.toFixed(3).padStart(8)} ` +
        `| ${newS.toFixed(3).padStart(7)} ` +
        `| −${shiftMs}ms`
      );
    }
  }

  captionCheckCount++;
  lines.push('');
}

if (captionCheckCount === 0) {
  lines.push('  No pauses were shortened — caption timing check not applicable.');
  lines.push('');
}

// -- output WAV ---------------------------------------------------------------

const totalPcm   = Buffer.concat(pcmParts);
const durationS  = totalPcm.length / (SAMPLE_RATE * 2);
const loudnessDb = rmsDb(totalPcm);

lines.push('## 6. Output WAV');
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

lines.push('## 7. Verdict');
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
