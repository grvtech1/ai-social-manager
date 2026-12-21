// segkey.mjs - the render cache is keyed per ABSOLUTE window (window k = [k*segS, (k+1)*segS) s, whatever --from/--to is) and by CONTENT:
// a window's key covers only what can change its pixels - the beats it shows (+ the beat before when a transition is still running), the
// pose/blink/counter/mouth state in force, the shared sections (chapters, tracker, motion, events), the engine page code, the full import
// closure of every scene those beats use (+ the spec assets they name) and the encoder/preview settings.
// Edit a helper imported by one chapter -> only the windows that show that chapter change their key.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PAGE_DIR, RUNNER, MUSE_RIG_JS, MUSE_DIR, VENDOR_DIR, FONTS_SRC, FONT_MAP, CHROME_VERSION, PUPPETEER_VERSION } from './paths.mjs';
import { pageSpec, specFps, specDuration } from './spec.mjs';
import { importClosure, assetRefs, reelFileRefs } from './importgraph.mjs';
import { EngineError } from './result.mjs';

export const ENGINE_KEY = 'seg-v1.1';            // bump to invalidate every cached window after an engine change that the files below cannot show
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');

const digestCache = new Map();                    // path -> { sig, hash } (re-read when mtime/size change; one process, many windows)
export function fileDigest(f) {
  if (!fs.existsSync(f)) return 'missing';
  const st = fs.statSync(f), sig = `${st.mtimeMs}:${st.size}`, c = digestCache.get(f);
  if (c && c.sig === sig) return c.hash;
  const hash = sha(fs.readFileSync(f)); digestCache.set(f, { sig, hash });
  return hash;
}

/**
 * R3 phase 0 (F7): the path (relative to dir, with /) and the sha1 of the CONTENT of every file under dir (to `depth` levels), in code-point order. No file time and no
 * absolute path reaches the digest, so a copy of the folder, a restored backup or a `touch` keeps every window key - and a same-size re-cut picture still changes it.
 * (Until v1.1 this was name + size + mtime. THE KEYS CHANGE ONCE because of the new formula: every window cached by v1.1 renders once more under v1.2-p0.
 * Fix round 1 changes them ONCE MORE, before the swap, so only runner-next test windows are affected: the key now also covers the Chrome and puppeteer-core versions and the asset
 * cache STAMP INPUTS instead of the built cache folder - see sharedInputs.)
 * `digest` hashes one file; the default shares the per-process memo of fileDigest.
 */
export function dirDigest(dir, depth = 3, digest = fileDigest) {
  if (!fs.existsSync(dir)) return 'missing';
  const out = [];
  const walk = (d, k) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (k < depth) walk(f, k + 1); } else out.push(`${path.relative(dir, f).split(path.sep).join('/')}:${digest(f)}`);
    }
  };
  walk(dir, 0);
  return sha(out.join('|'));
}

/**
 * the inputs the asset cache is built from - the same hashes ensureAssets stamps its cache with: the pose pictures (MUSE_DIR content), clean-poses.py, make-typeface.py and the Inter
 * ExtraBold font. The built cache is a function of these, so keying on them (not on the built folder) gives the same keys before and after the cache exists, on a fresh state folder,
 * and for a standalone assemble. `digest` hashes one file (default: the per-process memo; the cache build passes a version that always reads).
 */
export function assetInputs({ museDir = MUSE_DIR, fontsSrc = FONTS_SRC, digest = fileDigest } = {}) {
  const tool = (n) => path.join(RUNNER, 'tools', n);
  return { muse: dirDigest(museDir, 8, digest), cleanPoses: digest(tool('clean-poses.py')), makeTypeface: digest(tool('make-typeface.py')), font: digest(path.join(fontsSrc, 'Inter_800ExtraBold.ttf')) };
}

/** the digest of the engine page folder: the `page` part of sharedInputs(). lf: every file is read with CRLF turned into LF first, so two checkouts of the same page files that differ only
 *  in line endings give the same value (test/shot-guard.test.mjs G2b tells that drift, which skips, from a changed page, which fails). Not part of any key: the default is what the keys use. */
export const pageDigest = (dir = PAGE_DIR, { lf = false } = {}) => sha(fs.readdirSync(dir).sort()
  .map((n) => n + (lf ? sha(Buffer.from(fs.readFileSync(`${dir}/${n}`).toString('latin1').replace(/\r\n/g, '\n'), 'latin1')) : fileDigest(`${dir}/${n}`))).join('|'));

/**
 * everything outside the spec that changes pixels in EVERY window: the engine page, the presenter rig (shared file + our patch of it + the pose pictures it
 * draws, source and cleaned cache), the vendor three build, the bundled fonts and the cleaned typeface/bbox (found by the review: re-cutting a pose picture used
 * to leave every key unchanged, so stale presenter pixels were reported as "cached"). Fix round 1 (Opus M4, Sonnet L11 / L13): the Chrome version (from the folder name of the resolved
 * chrome-headless-shell) and the puppeteer-core version are part of the key, and the asset cache is keyed by its stamp INPUTS (assetInputs), not by the built folder.
 */
export function sharedInputs() {
  return {
    page: pageDigest(),
    rig: [fileDigest(MUSE_RIG_JS), fileDigest(path.join(RUNNER, 'lib/rigpatch.mjs'))].join(':'),
    poses: dirDigest(MUSE_DIR), assets: sha(JSON.stringify(assetInputs())), vendor: dirDigest(VENDOR_DIR, 2),
    chrome: CHROME_VERSION ?? 'unknown', puppeteer: PUPPETEER_VERSION ?? 'unknown',
    fonts: sha(Object.values(FONT_MAP).sort().map((n) => n + ':' + fileDigest(path.join(FONTS_SRC, n))).join('|')),
  };
}

// a file's identity in the key: its path relative to the reel (moving or restoring the reel folder must not invalidate every window)
const slash = (p) => p.split(path.sep).join('/');
// a file OUTSIDE the reel folder is keyed by its absolute path only when --allow-outside-paths was given (S.allowOutside); otherwise it is an error, not a silent fallback (fix round 1, Sonnet L10)
const relKey = (S, f) => {
  const r = path.relative(S.dir, f);
  if (!r.startsWith('..') && !path.isAbsolute(r)) return slash(r);
  if (!S.allowOutside) throw new EngineError('spec_path_outside', `${f} is outside the spec folder ${S.dir}: a scene import or an asset may not leave the reel folder (--allow-outside-paths overrides)`, { file: f });
  return slash(f);
};

/** the mouth schedule runs ([startFrame, len, state]) that touch frames [f0, f1) - a retimed mouth elsewhere does not touch this window.
 *  The caller widens the window by 1 s of frames each side (v1.3b: `fps`, was a fixed 30 = 1 s only at 30 fps; at 30 fps the key is unchanged) */
function mouthSlice(mouthFile, f0, f1) {
  if (!mouthFile || !fs.existsSync(mouthFile)) return 'no-mouth';
  const runs = JSON.parse(fs.readFileSync(mouthFile, 'utf8')).runs || [];
  return JSON.stringify(runs.filter(([s, n]) => s < f1 && s + n > f0));
}

/** counter entries in force inside [a, b): the last one at or before a, and every one that starts before b */
function counterSlice(counter, a, b) {
  const list = [...(counter || [])].sort((x, y) => x.t - y.t);
  const before = list.filter((e) => e.t <= a).slice(-1);
  return before.concat(list.filter((e) => e.t > a && e.t < b));
}

/**
 * -> [{ k, a, b, f0, f1, key, beats:[ids], scenes:[ids], files:n }] for every window of the reel.
 * opts: segS (window length, default 8), enc (encoder settings), shot, motion ('on'|'off'), dsf (1 = full size, 0.5 = preview), mouthFile.
 */
export function windowKeys(S, { segS = 8, enc = {}, shot = 'png', motion = 'on', dsf = 1, mouthFile = null } = {}) {
  const ps = pageSpec(S), fps = specFps(S), dur = specDuration(S);
  if (!(segS > 0)) throw new Error(`--seg must be > 0 (got ${segS})`);
  const total = Math.round(dur * fps), segF = Math.round(segS * fps);
  // v1.3b: props / idle (presenter opt-ins) are undefined unless used, and JSON.stringify drops them, so an old spec keeps this string (motion.chipPop rides in motion)
  const shared = sha(JSON.stringify({ ENGINE_KEY, size: ps.size, fps, dur, chapters: ps.chapters, tracker: ps.tracker, motion: ps.motion, events: ps.events, poseFade: ps.poseFade, props: ps.props, idle: ps.idle, enc, shot, motionFlag: motion, dsf, shared: sharedInputs() }));
  const sceneFiles = Object.fromEntries(Object.entries(S.raw.scenes || {}).map(([id, p]) => [id, S.rel(p)]));
  const closureCache = new Map();
  const closureOf = (id) => {
    if (!closureCache.has(id)) {
      const files = sceneFiles[id] ? importClosure(sceneFiles[id], { specDir: S.dir }) : [];
      const text = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
      closureCache.set(id, [...new Set([...files, ...assetRefs(text, S.raw.assets, S.rel), ...reelFileRefs(text, S.dir)])].sort());
    }
    return closureCache.get(id);
  };
  const out = [];
  for (let k = 0, f0 = 0; f0 < total; k++, f0 += segF) {
    const f1 = Math.min(total, f0 + segF), a = f0 / fps, b = f1 / fps;
    const idx = []; ps.beats.forEach((bt, i) => { if (bt.b > a + 1e-9 && bt.a < b - 1e-9) idx.push(i); });
    const first = idx[0] ?? 0;
    if (first > 0 && ps.beats[first].a + (ps.beats[first].in?.dur || 0) > a + 1e-9) idx.unshift(first - 1);      // the outgoing beat of a running transition
    const beats = idx.map((i) => ps.beats[i]);
    const sceneIds = [...new Set(beats.map((bt) => bt.scene))];
    const files = [...new Set(sceneIds.flatMap(closureOf))].sort();
    const beatAssets = assetRefs(JSON.stringify(beats), S.raw.assets, S.rel);
    const poses = ps.poses.filter(([t]) => t >= a - 1 && t < b), prevPose = ps.poses.filter(([t]) => t < a - 1).slice(-1);
    const blinks = ps.blinks.filter((t) => t >= a - 1 && t < b);
    const parts = [shared, JSON.stringify(beats), JSON.stringify([prevPose, poses, blinks]), JSON.stringify(counterSlice(ps.counter, a, b)),
      mouthSlice(mouthFile, f0 - fps, f1 + fps), ...[...files, ...beatAssets].map((f) => `${relKey(S, f)}=${fileDigest(f)}`)];
    out.push({ k, a, b, f0, f1, key: sha(parts.join('\n')).slice(0, 12), beats: beats.map((x) => x.id), scenes: sceneIds, files: files.length });
  }
  return out;
}

/** windows (indexes) that overlap the frame range [f0, f1) */
export function windowsForRange(wins, f0, f1) {
  return wins.filter((w) => w.f1 > f0 && w.f0 < f1);
}
