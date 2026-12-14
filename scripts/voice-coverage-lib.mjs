// The release check of the voice dictionary (W0.3, gate B): how much of the newest scripts' words the table covers, how long
// the stop-and-ask list of each script is, and how many words would be spoken without a spelling (a guess: must be 0).
// Pure of the command line: scripts in, numbers out. No script text is ever returned or printed, only counts.
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/database.js';
import { resolveUnits, saveWords, scriptWords, lookupWords, wordKey } from '../src/voice/dictionary.js';
import { importSeed } from '../src/voice/dictionary-seed.js';
import { numberWord } from '../src/voice/numbers-hi.js';
import { segmentUnits } from '../src/voice/segment-units.js';

// The stop-list line is judged on the mean words per script (his pick, 14 Dec); the most and the count over 15 are still shown.
export const GATE = Object.freeze({ coveragePct: 90, listMean: 15, guessed: 0 });
export const MODES = Object.freeze(['seed', 'older', 'growing']);
const TAUGHT = 'अ'; // stands for the spelling the provider or he would give: only its presence matters here

/** Latest version of every video that has narration, oldest first: [{ id, at, scenes }]. Opens the file read-only. */
export function readScripts(file) {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = raw.prepare(`SELECT v.content_id AS id, v.created_at AS at, v.package_json AS pkg FROM content_versions v
      WHERE v.version_no = (SELECT MAX(version_no) FROM content_versions WHERE content_id = v.content_id) ORDER BY v.created_at, v.content_id`).all();
    return rows.flatMap((r) => {
      let scenes = [];
      try { scenes = (JSON.parse(r.pkg).scenes ?? []).filter((s) => s.narration); } catch { /* a damaged package has no script */ }
      return scenes.length ? [{ id: r.id, at: r.at, scenes }] : [];
    });
  } finally {
    raw.close();
  }
}

/** One script against the table: { total, covered, list (unknown words), guessed }. */
function measureOne(db, script) {
  const units = segmentUnits(script.scenes);
  const total = units.reduce((n, u) => n + scriptWords(u.text).length, 0);
  // What the table knows is read BEFORE the resolver runs, so the check does not trust the resolver's own answer.
  const known = lookupWords(db, units.flatMap((u) => scriptWords(u.text).map((w) => w.key)), 'zonos');
  const r = resolveUnits(db, units, 'zonos');
  const listed = r.unknown.reduce((n, w) => n + w.uses, 0);
  const spoken = (r.units ?? []).flatMap((u) => u.tokens.map((t) => wordKey(t.rom)));
  const guessed = spoken.filter((k) => !known.has(k) && numberWord(k) === null).length; // spoken, yet in no table
  return { total, covered: total - listed, list: r.unknown.length, guessed };
}

const teach = (db, script) => {
  const { unknown } = resolveUnits(db, segmentUnits(script.scenes), 'zonos');
  if (unknown.length) saveWords(db, unknown.map((w) => ({ word: w.key, dev: TAUGHT, engine: 'any' })), 'ai');
};

/**
 * mode 'seed': the table is the seed only. 'older': seed + every word of the scripts before the window (the window is held out
 * and teaches nothing). 'growing': like real life, each script of the window also teaches the ones after it.
 * Returns { mode, scripts, coveragePct, listMax, listMean, over, guessed, pass, perScript }.
 */
export function measure({ scripts, seedFile, count = 30, mode = 'growing' }) {
  if (!MODES.includes(mode)) throw new Error(`Unknown mode "${mode}" (use ${MODES.join(', ')})`);
  const db = openDatabase(':memory:');
  try {
    const seeded = importSeed(db, seedFile);
    const window = scripts.slice(-count);
    if (mode !== 'seed') for (const s of scripts.slice(0, scripts.length - window.length)) teach(db, s);
    const perScript = window.map((s) => {
      const m = measureOne(db, s);
      if (mode === 'growing') teach(db, s);
      return m;
    });
    const total = perScript.reduce((n, m) => n + m.total, 0);
    const covered = perScript.reduce((n, m) => n + m.covered, 0);
    const lists = perScript.map((m) => m.list);
    const out = {
      mode,
      scripts: window.length,
      seedKeys: seeded.imported,
      coveragePct: total ? Math.round((1000 * covered) / total) / 10 : 0,
      listMax: Math.max(0, ...lists),
      listMean: lists.length ? Math.round((10 * lists.reduce((a, b) => a + b, 0)) / lists.length) / 10 : 0,
      over: lists.filter((n) => n > GATE.listMean).length,
      guessed: perScript.reduce((n, m) => n + m.guessed, 0),
      perScript,
    };
    return { ...out, pass: out.coveragePct >= GATE.coveragePct && out.listMean <= GATE.listMean && out.guessed <= GATE.guessed };
  } finally {
    db.close();
  }
}
