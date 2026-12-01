// Ready check for a reel episode (PLAN §3.2 and Phase 1).
// Checks which files Claude has written and which app outputs exist.
// Derives the current stage from what is on disk (never from a column).
//
// Stages in ascending order:
//   script_ready   → script + units present
//   pick_ready     → + pick.json present (no narration yet)
//   voice_ready    → script_ready + voice/vo_v* (a picked narration) exists; pick.json is not required
//   timeline_ready → + stage/timeline.json exists
//   filed          → + import/out/import_spec.json exists (filed externally or by the app)
//
// Returns an immutable { stage, scriptLines, unitCount, checks: [...] } object.
// Each check: { key, status: 'ok'|'missing'|'flagged'|'na', path: relPath }
import fs from 'node:fs';
import path from 'node:path';

/** 2 MB: maximum size for a script or units file; larger files are skipped (DoS guard). */
const FILE_SIZE_CAP = 2 * 1024 * 1024;

/** Returns the realpath of `p` or null if it doesn't exist / access is denied. */
function tryRealpath(p) {
  try { return fs.realpathSync.native(p); } catch { return null; }
}

/** Returns true when `child` is strictly inside `parent` (not equal, not escaping). */
function strictlyInside(parent, child) {
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const rel = path.relative(fold(parent), fold(child));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Count numbered lines (^\d+\.) in a script file; returns 0 if file is too large or unreadable. */
function countScriptLines(scriptPath) {
  try {
    const stat = fs.statSync(scriptPath);
    if (stat.size > FILE_SIZE_CAP) return 0;
    const text = fs.readFileSync(scriptPath, 'utf8');
    const lines = text.split('\n').filter((l) => /^\d+\./.test(l.trim()));
    return lines.length;
  } catch {
    return 0;
  }
}

/** Count units in a units JSON file; returns 0 if file is too large or unreadable. */
function countUnits(unitsPath) {
  try {
    const stat = fs.statSync(unitsPath);
    if (stat.size > FILE_SIZE_CAP) return 0;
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
 * Run the ready check for one episode. Synchronous.
 * @param {string} reelDir   Absolute path to the reel folder (already resolved by the caller).
 * @param {object} manifest  Validated episode manifest (from episodeSchema.safeParse().data).
 * @returns {object}  Frozen result with stage, scriptLines, unitCount, checks[].
 */
export function checkReadiness(reelDir, manifest) {
  // Resolve the real reel dir once for containment checks below.
  const realReelDir = tryRealpath(reelDir) ?? reelDir;

  const checks = [];

  const check = (key, relFile, required = true) => {
    if (!relFile) {
      checks.push(Object.freeze({ key, status: 'na', path: null }));
      return false;
    }
    const absPath = path.join(reelDir, relFile);
    // Security: resolve to real path and require it to stay inside the reel dir.
    const realAbs = tryRealpath(absPath);
    let exists = false;
    if (realAbs && strictlyInside(realReelDir, realAbs)) {
      try { fs.accessSync(realAbs, fs.constants.F_OK); exists = true; } catch { /* nope */ }
    }
    // exists=false for escaping symlinks: treat as missing/na (not flagged, not ok)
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

  const scriptPath = scriptOk ? path.join(reelDir, manifest.script) : null;
  const unitsPath = unitsOk ? path.join(reelDir, manifest.units) : null;
  const scriptLines = scriptPath ? countScriptLines(scriptPath) : 0;
  const unitCount = unitsPath ? countUnits(unitsPath) : 0;

  // Derive stage in strict ascending order — each level requires the previous.
  let stage = 'waiting';

  // script_ready: both script and units on disk
  if (scriptOk && unitsOk) stage = 'script_ready';

  // pick_ready: requires script_ready AND pick file exists
  if (stage === 'script_ready' && manifest.pick) {
    const pickPath = path.join(reelDir, manifest.pick);
    try { fs.accessSync(pickPath, fs.constants.F_OK); stage = 'pick_ready'; } catch { /* no pick yet */ }
  }

  // voice_ready: requires script_ready AND a picked narration directory exists. The take rules (pick.json) are not a
  // gate: until the picker reads them as data (PLAN Phase 0.4), the finished episodes keep their rules in the picker,
  // and a missing pick.json is already shown as its own check item.
  if ((stage === 'script_ready' || stage === 'pick_ready') && hasPickedNarration(reelDir)) stage = 'voice_ready';

  // timeline_ready: requires voice_ready AND timeline.json exists
  const timelineExists = (() => {
    try { fs.accessSync(path.join(reelDir, 'stage', 'timeline.json'), fs.constants.F_OK); return true; } catch { return false; }
  })();
  if (stage === 'voice_ready' && timelineExists) stage = 'timeline_ready';

  // filed: requires ALL preceding stages PLUS stage/episode.js, narration, timeline, AND import_spec.json
  if (stage === 'timeline_ready' && stageOk && hasFiled(reelDir)) stage = 'filed';

  return Object.freeze({ stage, scriptLines, unitCount, checks: Object.freeze(checks) });
}
