// Which looks can be made now, and if not, why and what to do (P1D plan, PR D1). Pure: the preflight checks, the settings and the
// signals are plain objects that the read model gathers later; nothing is read here.
//   looksAvailability({ checks, settings, signals, looks })
//     checks: GET /api/preflight answers [{ id, ok, level: 'ok'|'warn'|'block', message, fix }], or null when they did not load.
//     settings: the app settings (engineReels.enabled, risoReels.enabled).
//     signals: { madeAs, hasFace, engineMissing: [ids] | null, risoPack, clipsToken, kaggleOver, hasSource, hasBrowser, hinglish?, shotAdapters? }; a missing madeAs, hasFace or hasSource is "not checked".
//       hinglish: false = the script is not Hinglish, so Paper drawing cannot be made (a missing value says nothing).
//       shotAdapters: the looks whose shot maker exists (default SHOT_ADAPTERS); any other look is "cannot be made on this screen yet".
//     looks: look keys or catalog entries (default: every look of the catalog).
//   -> { [key]: { available: true | false | null, reason, fix, waits: 'none'|'drive'|'kaggle'|'disk'|'setup' } }
// null means "not checked": the screen never shows it as ready. Words are plain English and never suggest another Kaggle account.
import { LOOK_KEYS, LOOKS } from './catalog.js';

const DISK_NEED_GB = 3; // the render floor of src/ops/prune.js (MIN_FREE_BYTES)
const CAPTURE_NEED_GB = 1.2; // a Real screen page capture (P1D plan: "a real capture needs C: >= 1.2 GB free")
const PREVIEW_NEED_GB = 1; // a one-line 3D preview: the engine's own floor of 600 MB (engine-disk.js DISK.floorMB) + about 60 MB of windows and margin, rounded up
const COULD_NOT = /could not be (checked|read)/i; // how the preflight words a check that failed to run
export const SHOT_ADAPTERS = Object.freeze(['face', 'text', 'screen', 'clip', 'riso', '3d']); // the looks that have a shot maker (D3, D5, D6, D7)
export const VIDEO_LOOKS = Object.freeze(['face', 'text', 'screen', 'clip']); // the looks Next: Check can put into the video; a maker alone (3D, Paper) does not add a look here
const FREE_GB = /\(([\d.]+) GB free\)/;
const TOOL_WORDS = Object.freeze({ chrome: 'Chrome', puppeteer: 'the page tool', python: 'the script tool', rhubarb: 'the mouth timing tool', rig: 'the presenter rig' });

const bad = (reason, fix, waits = 'setup') => ({ state: 'bad', reason, fix, waits });
const unknown = (what) => ({ state: 'unknown', reason: `This look was not checked: ${what}.`, fix: 'Reload this page to check again.', waits: 'none' });
const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** 'unknown' (no list, or the check could not run), 'absent', or the level of the check. `group` is the id of the step that made it. */
function checkState(checks, id, group = id) {
  if (!Array.isArray(checks)) return { state: 'unknown' };
  const own = checks.find((c) => c?.id === id);
  const step = checks.find((c) => c?.id === group && c !== own);
  if (COULD_NOT.test(own?.message ?? '') || COULD_NOT.test(step?.message ?? '')) return { state: 'unknown' };
  return own ? { state: own.level, message: own.message ?? '' } : { state: 'absent' };
}

function diskRule({ checks }) {
  const disk = checkState(checks, 'disk');
  if (disk.state === 'unknown' || disk.state === 'absent') return unknown('the free space on the main drive could not be read');
  if (disk.state !== 'block') return null;
  const gb = FREE_GB.exec(disk.message)?.[1];
  return bad(`The main drive is low (${gb ? `about ${gb} GB free, a` : 'a'} video needs ${DISK_NEED_GB} GB).`,
    'Free some space on the main drive (empty the Recycle Bin or delete old downloads). Making videos waits until then.', 'disk');
}

/** A small job (a page capture, a 3D preview): a disk blocked for renders still allows it while `needGb` is free. */
const smallDiskRule = (needGb, what) => ({ checks }) => {
  const disk = checkState(checks, 'disk');
  if (disk.state !== 'block') return diskRule({ checks });
  const gb = Number(FREE_GB.exec(disk.message)?.[1]);
  if (Number.isFinite(gb) && gb >= needGb) return null;
  return bad(`The main drive is low (${Number.isFinite(gb) ? `about ${gb} GB free, a` : 'a'} ${what} needs ${needGb} GB).`,
    'Free some space on the main drive (empty the Recycle Bin or delete old downloads).', 'disk');
};
const captureDiskRule = smallDiskRule(CAPTURE_NEED_GB, 'page capture');
const previewDiskRule = smallDiskRule(PREVIEW_NEED_GB, '3D preview');

function driveRule({ checks }) {
  const drive = checkState(checks, 'drive-d', 'drive');
  if (drive.state === 'unknown') return unknown('the second drive could not be checked');
  if (drive.state === 'absent' || drive.state === 'ok') return null;
  return bad('The second drive is not connected.', 'Plug in the second drive.', 'drive');
}

function kaggleRule({ checks, signals }) {
  const used = bad('The Kaggle hours for this week are used up.', 'AI clips can be made again when the Kaggle week starts over. Pick a different look for now.', 'kaggle');
  if (signals?.kaggleOver === true) return used;
  const kaggle = checkState(checks, 'kaggle');
  if (kaggle.state === 'ok') return null;
  if (kaggle.state === 'warn' || kaggle.state === 'block') return used;
  return kaggle.state === 'absent' && typeof signals?.kaggleOver === 'boolean' ? null : unknown('the Kaggle hours could not be checked');
}

const clipSetupRule = ({ signals }) => (signals?.clipsToken ? null : bad('AI clips need a Kaggle sign-in, and none is saved.', 'Add the Kaggle sign-in in Settings.'));

function faceRule({ signals }) {
  if (!signals || typeof signals !== 'object') return unknown('this video could not be checked');
  if (signals.madeAs === 'ai') return bad('This video is made fully by AI, so it has no face video.', 'Pick a different look for these lines.');
  if (signals.hasFace === false) return bad('This video has no face video yet.', 'Add or record your face video, or pick a different look.');
  // A signal that is missing is never taken as "yes".
  return typeof signals.madeAs === 'string' && typeof signals.hasFace === 'boolean' ? null : unknown('this video could not be checked');
}

function engineRule({ settings, signals }) {
  if (settings?.engineReels?.enabled !== true) return bad('3D reels are switched off.', 'Turn on 3D reels in Settings.');
  if (!Array.isArray(signals?.engineMissing)) return unknown('the 3D set-up could not be checked');
  if (!signals.engineMissing.length) return null;
  const names = signals.engineMissing.map((id) => TOOL_WORDS[id] ?? id);
  return bad(`3D is not set up on this PC: ${listNames(names)} ${names.length > 1 ? 'are' : 'is'} missing.`, 'Finish the 3D set-up in Settings, then try again.');
}

/** Real screen: the page capture opens Chrome or Edge (src/media/cdp.js browserCandidates), not the 3D engine's own Chrome. */
function browserRule({ signals }) {
  if (typeof signals?.hasBrowser !== 'boolean') return unknown('the browser could not be checked');
  return signals.hasBrowser ? null : bad('No Chrome or Edge browser was found on this PC.', 'Install Google Chrome or Microsoft Edge, then reload this page.');
}

function sourceRule({ signals }) {
  if (signals?.hasSource === false) return bad('This video has no web page to show.', 'Add a page to the script, or pick a different look.');
  return typeof signals?.hasSource === 'boolean' ? null : unknown('the web page of this video could not be checked');
}

const orList = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`);

/** Until a look's shot maker exists (PR D5 to D7) it cannot be made on this screen: the mix never picks it. */
function makerRule({ key, signals }) {
  const makers = Array.isArray(signals?.shotAdapters) ? signals.shotAdapters : SHOT_ADAPTERS;
  if (makers.includes(key)) return null;
  // The fix names only looks this video can use: a full AI video has no face, so it is never told to choose Your face. Paper drawing
  // is a look he picks by hand (not mixable): it is never the one the app points him to.
  const usable = makers.filter((k) => !(k === 'face' && signals?.madeAs === 'ai')).map((k) => LOOKS.find((l) => l.key === k && l.mixable)?.label).filter(Boolean);
  const fix = usable.length ? `Choose ${orList(usable)} for now.` : 'Pick a different look for now.';
  return bad('This look cannot be made on this screen yet.', fix);
}

function paperSetupRule({ settings, signals }) {
  if (settings?.risoReels?.enabled !== true) return bad('Paper drawing is switched off.', 'Turn on Paper drawing in Settings.');
  return signals?.risoPack ? null : bad('No Paper drawing pack is active.', 'Choose a pack in Settings, under Backups and repairs.');
}

/** Paper drawing is made only from a Hinglish script. A signal that is missing is no "no": the press says it (the same words). */
function paperLanguageRule({ signals }) {
  return signals?.hinglish === false ? bad('Paper drawing can be made only from a Hinglish script.', 'Write the script in Hinglish, or pick a different look for this line.') : null;
}

// The checks of each look, in the order they are told: the disk first (every render needs it), then set-up, then waits.
const RULES = Object.freeze({
  face: [makerRule, faceRule],
  text: [makerRule],
  screen: [makerRule, captureDiskRule, browserRule, sourceRule],
  '3d': [makerRule, previewDiskRule, engineRule, driveRule],
  riso: [makerRule, diskRule, paperSetupRule, paperLanguageRule, driveRule],
  clip: [makerRule, diskRule, clipSetupRule, kaggleRule],
});

function answerFor(key, ctx) {
  const rules = Object.hasOwn(RULES, key) ? RULES[key] : null;
  if (!rules) return { available: false, reason: 'This look is not known.', fix: 'Choose one of the looks in the list.', waits: 'none' };
  const found = rules.map((rule) => rule({ ...ctx, key })).filter(Boolean);
  const first = found.find((f) => f.state === 'bad') ?? found[0];
  if (!first) return { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  return { available: first.state === 'bad' ? false : null, reason: first.reason, fix: first.fix, waits: first.waits };
}

/**
 * What each look CAN do, apart from whether it can be made on this PC now (P01 A2): canPreview = it has a shot maker (signals
 * .shotAdapters, default SHOT_ADAPTERS); canApply = Next: Check can put it into the video (VIDEO_LOOKS). limit 'preview_only' =
 * a preview can be made but it cannot go into the video (3D and Paper drawing today), said before any job is spent.
 *   looksCapabilities({ signals, looks? }) -> frozen { [key]: { canPreview, canApply, limit: 'preview_only' | null } }
 */
export function looksCapabilities({ signals, looks }) {
  const makers = Array.isArray(signals?.shotAdapters) ? signals.shotAdapters : SHOT_ADAPTERS;
  const keys = (looks ?? LOOK_KEYS).map((l) => (typeof l === 'string' ? l : l?.key));
  return Object.freeze(Object.fromEntries(keys.map((key) => {
    const canPreview = makers.includes(key);
    const canApply = VIDEO_LOOKS.includes(key);
    return [key, Object.freeze({ canPreview, canApply, limit: canPreview && !canApply ? 'preview_only' : null })];
  })));
}

export function looksAvailability({ checks, settings, signals, looks }) {
  const keys = (looks ?? LOOK_KEYS).map((l) => (typeof l === 'string' ? l : l?.key));
  const ctx = { checks, settings, signals };
  return Object.freeze(Object.fromEntries(keys.map((key) => [key, Object.freeze(answerFor(key, ctx))])));
}
