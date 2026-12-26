// The reel folder of a script-made Riso reel: written whole into a hidden draft folder beside its place, then renamed into it, so the Series
// page and the other riso jobs never see half a folder.
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../../core/errors.js';
import { renameHeld } from '../../core/rename-held.js';
import { safeParseEpisodeManifest } from '../episode/manifest-schema.js';
import { scriptMarkdown } from './lines.js';

const UNITS = 'units_v1.json';
const SCRIPT = 'research/script_v1.md';

/** The folder of one script version: the same version always has the same folder. */
export function slugFor(contentId, versionNo) {
  const id = String(contentId).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return ['riso', id, `v${versionNo}`].filter(Boolean).join('-');
}

/** The reels folder of this computer; refused in plain words when it is not set, not a full path, or not there. */
export function assertReelsRoot(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new AppError('riso_no_reels_root', 'The Riso reels folder is not set up on this computer.', { status: 409 });
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new AppError('riso_no_reels_root', 'The Riso reels folder does not exist.', { status: 409 });
}

const exists = () => new AppError('riso_folder_exists', 'A reel folder with this name is already there, and it was not made from this script.', { status: 409 });

export function readManifest(reelDir) {
  try {
    return safeParseEpisodeManifest(JSON.parse(fs.readFileSync(path.join(reelDir, 'episode.json'), 'utf8'))).data ?? null;
  } catch {
    return null; // missing or not JSON: not a folder this feature made
  }
}

/** Is the folder already made from this very script version? A folder of anything else is refused, never written over. */
export function reelMadeFor(reelsRoot, { slug, contentId, versionId }) {
  const reelDir = path.join(reelsRoot, slug);
  if (!fs.existsSync(reelDir)) return false;
  const manifest = readManifest(reelDir);
  if (manifest?.contentId !== contentId || manifest?.versionId !== versionId) throw exists();
  return true;
}

const manifestOf = ({ series, number, title, slug, contentId, versionId }) => ({
  series, number, title, slug, contentId, versionId,
  script: SCRIPT, units: `voice/job-inputs/${UNITS}`, pick: 'voice/pick.json', stage: 'stage/episode.js',
  importDef: 'import/import_def.json', clips: 'import/clips.json',
});

/** voice/pick.json: the rules pick.py reads (every key is needed); nothing special for any unit yet. */
const pickOf = (slug, units) => ({
  reel: slug, run: `${slug}-v1`, parts: [{ run: `${slug}-v1`, units: UNITS }], review: `VOICE-${slug}-v1.wav`, out: 'vo_v1',
  chapters: [], hook: units.filter((u) => u.lines[0] === 1).map((u) => u.id), punch: [], beat_before: [], list: [], rise: [], numbers: [], must: {},
});

const timelineConfig = (units) => `// build-only config of this reel (plain data, no imports)
export const SCRIPT_FILE = '../${SCRIPT}';
export const UNITS_FILES = ['${UNITS}'];
export const UNIT_LINES = ${JSON.stringify(Object.fromEntries(units.map((u) => [u.id, u.lines])))};
export const KEY = null;
`;

const json = (value) => `${JSON.stringify(value, null, 1)}\n`;

/** Writes the folder's files into a hidden draft folder under `reelsRoot`; returns the draft. */
export function writeDraft(reelsRoot, episode, { lines, units }) {
  const draft = path.join(reelsRoot, `.${episode.slug}.draft`);
  fs.rmSync(draft, { recursive: true, force: true, maxRetries: 5 });
  const files = {
    'episode.json': json(manifestOf(episode)),
    [SCRIPT]: scriptMarkdown(episode.title, lines),
    [`voice/job-inputs/${UNITS}`]: json({ note: 'Made by the app from a video script.', units }),
    'voice/pick.json': json(pickOf(episode.slug, units)),
    'stage/timeline-config.mjs': timelineConfig(units),
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(draft, rel)), { recursive: true });
    fs.writeFileSync(path.join(draft, rel), text);
  }
  return draft;
}

/** Puts the finished draft in its place; returns the reel folder. */
export function publishDraft(reelsRoot, draft, slug) {
  const reelDir = path.join(reelsRoot, slug);
  if (fs.existsSync(reelDir)) throw exists();
  renameHeld(draft, reelDir);
  return reelDir;
}
