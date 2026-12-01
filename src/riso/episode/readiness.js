// Ready check for a reel episode (PLAN §3.2 and Phase 1).
// Checks which files Claude has written and which app outputs exist.
// Derives the current stage from what is on disk (never from a column).
//
// Stages in ascending order:
//   script_ready   → script + units present
//   pick_ready     → + pick.json present
//   voice_ready    → + voice/vo_v* (a picked narration) exists
//   timeline_ready → + stage/timeline.json exists
//   filed          → + import/out/import_spec.json exists (filed externally or by the app)
//
// Returns an immutable { stage, scriptLines, unitCount, checks: [...] } object.
// Each check: { key, status: 'ok'|'missing'|'flagged'|'na', path: relPath }
import fs from 'node:fs';
import path from 'node:path';

/** Count numbered lines (^\d+\.) in a script file. */
function countScriptLines(scriptPath) {
  try {
    const text = fs.readFileSync(scriptPath, 'utf8');
    const lines = text.split('\n').filter((l) => /^\d+\./.test(l.trim()));
    return lines.length;
  } catch {
    return 0;
  }
}

/** Count units in a units JSON file. Format: {units: [...]} or [...]. */
function countUnits(unitsPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(unitsPath, 'utf8'));
    if (Array.isArray(raw)) return raw.length;
    if (raw && Array.isArray(raw.units)) return raw.units.length;
    return 0;
  } catch {
    return 0;
  }
}

/** Returns true when any voice/vo_v* directory exists (a picked narration). */
function hasPickedNarration(reelDir) {
  const voiceDir = path.join(reelDir, 'voice');
  try {
    const entries = fs.readdirSync(voiceDir, { withFileTypes: true });
    return entries.some((e) => e.isDirectory() && /^vo_v\d+/.test(e.name));
  } catch {
    return false;
  }
}

/** Returns true when import/out/import_spec.json exists — the signal that this episode was filed. */
function hasFiled(reelDir) {
  const spec = path.join(reelDir, 'import', 'out', 'import_spec.json');
  try {
    fs.accessSync(spec, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Run the ready check for one episode.
 * @param {string} reelDir   Absolute path to the reel folder.
 * @param {object} manifest  Validated episode manifest (from episodeSchema).
 * @returns {object}  Frozen result with stage, scriptLines, unitCount, checks[].
 */
export async function checkReadiness(reelDir, manifest) {
  const checks = [];

  const check = (key, relFile, required = true) => {
    if (!relFile) {
      checks.push(Object.freeze({ key, status: 'na', path: null }));
      return false;
    }
    const absPath = path.join(reelDir, relFile);
    let exists = false;
    try { fs.accessSync(absPath, fs.constants.F_OK); exists = true; } catch { /* nope */ }
    checks.push(Object.freeze({ key, status: exists ? 'ok' : (required ? 'missing' : 'na'), path: relFile }));
    return exists;
  };

  const scriptOk = check('script', manifest.script);
  const unitsOk = check('units', manifest.units);
  check('pick', manifest.pick, false);
  const stageOk = check('scenes', manifest.stage);
  check('importDef', manifest.importDef);
  check('clips', manifest.clips);
  check('cover', manifest.cover, false);
  check('credits', manifest.credits, false);

  const scriptLines = scriptOk ? countScriptLines(path.join(reelDir, manifest.script)) : 0;
  const unitCount = unitsOk ? countUnits(path.join(reelDir, manifest.units)) : 0;

  // Derive stage
  let stage = 'waiting';
  if (scriptOk && unitsOk) stage = 'script_ready';
  if (stage === 'script_ready' && manifest.pick) {
    const pickPath = path.join(reelDir, manifest.pick);
    try { fs.accessSync(pickPath, fs.constants.F_OK); stage = 'pick_ready'; } catch { /* no pick yet */ }
  }
  if (stage === 'pick_ready' && hasPickedNarration(reelDir)) stage = 'voice_ready';
  const timelineExists = (() => {
    try { fs.accessSync(path.join(reelDir, 'stage', 'timeline.json'), fs.constants.F_OK); return true; } catch { return false; }
  })();
  if (stage === 'voice_ready' && timelineExists) stage = 'timeline_ready';
  // 'filed' requires: stage/episode.js, picked narration, timeline, AND import/out/import_spec.json
  if (stageOk && hasPickedNarration(reelDir) && timelineExists && hasFiled(reelDir)) stage = 'filed';

  return Object.freeze({ stage, scriptLines, unitCount, checks: Object.freeze(checks) });
}
