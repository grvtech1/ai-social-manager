// Animated presenter project generator (P4, 29 Oct 2026).
// Port of AI-PopUp-work/reels/breach-v3/hf/build.mjs --rig muse, restructured as a pure
// generator that takes pre-computed inputs and writes a self-contained HyperFrames project.
//
// Does NOT import from feat/reels-runner.
// TODO: wire result into reels.render job (src/jobs/reels-render.js) once that branch merges.
//
// Usage:
//   buildAnimatedProject({ db, contentId, scenes, voiceFile, mouthCues, rigConfig, duration, blinks, outDir })
//   → { projectDir, voiceFile: copiedWavPath|null, specFile }
//
// selectPose is exported for unit tests.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../../config.js';
import { AppError } from '../../core/errors.js';
import { isUncPath } from '../path-validate.js';

// Mouth shape index (muse-rig.js SHAPES = ['X','A','B','C','D','E','F','G','H'])
const SHAPE_INDEX = { X: 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8 };

// ---------------------------------------------------------------------------
// Validation helpers (isUncPath imported from ../path-validate.js)
// ---------------------------------------------------------------------------

function assertRigConfig({ rigDir, gsapPath }) {
  if (!rigDir) throw new AppError('animated_presenter_config', 'Animated presenter rig directory is not configured. Set presenter.animated.rigDir.', { status: 412 });
  if (isUncPath(rigDir)) throw new AppError('animated_presenter_config', 'Rig directory must not be a UNC path.', { status: 412 });
  if (!fs.existsSync(rigDir)) throw new AppError('animated_presenter_config', `Rig directory not found: ${rigDir}`, { status: 412 });
  if (!fs.statSync(rigDir).isDirectory()) throw new AppError('animated_presenter_config', `Rig path is not a directory: ${rigDir}`, { status: 412 });
  const rigJsonPath = path.join(rigDir, 'muse-rig.json');
  if (!fs.existsSync(rigJsonPath)) throw new AppError('animated_presenter_config', `muse-rig.json not found in ${rigDir}`, { status: 412 });
  if (!gsapPath || !fs.existsSync(gsapPath)) throw new AppError('animated_presenter_config', `gsap.min.js not found at ${gsapPath}. Set gsapPath in the rig config.`, { status: 412 });
  return rigJsonPath;
}

// ---------------------------------------------------------------------------
// selectPose — pure, no I/O
// ---------------------------------------------------------------------------

/**
 * Pick a rig pose name for a scene's gesture tag.
 * If the gesture is in `availablePoses`, return it.
 * Otherwise fall back to 'rest' (if available) or the first pose in the list.
 *
 * @param {string|null} gesture     The scene's gesture tag
 * @param {string[]}    available   Valid pose names from the rig
 * @returns {string}
 */
export function selectPose(gesture, available) {
  if (gesture && available.includes(gesture)) return gesture;
  if (available.includes('rest')) return 'rest';
  return available[0] ?? 'rest';
}

// ---------------------------------------------------------------------------
// Blink seeding (deterministic LCG — same seed as outside build.mjs)
// ---------------------------------------------------------------------------

function seededBlinks(duration) {
  let seed = 1662;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const blinks = [];
  for (let t = 1.3; t < duration; t += 2.6 + rnd() * 2.6) blinks.push(Number(t.toFixed(2)));
  return blinks;
}

// ---------------------------------------------------------------------------
// HTML escaping (immutable, no side effects)
// ---------------------------------------------------------------------------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------------------------------------------------------------------------
// HTML generator — pure function of inputs
// ---------------------------------------------------------------------------

function generateHtml({ museRig, rigJs, duration, fps, poses, mouthIndices, blinks, scenes }) {
  const DURATION = Number(duration.toFixed(2));
  const data = JSON.stringify({ fps, poses, mouth: mouthIndices, blinks, rig: museRig, base: 'assets/muse/' });

  // Caption chunks from scenes (simple per-scene display, no word timing)
  const captionChunks = scenes.map((sc, i) => {
    const start = Number((sc.start ?? (i / scenes.length * duration)).toFixed(2));
    const end = Number((sc.end ?? ((i + 1) / scenes.length * duration)).toFixed(2));
    return { start, end, text: esc(sc.narration ?? '') };
  });

  // Muse position from rig canvas metadata
  const left = 540 - Math.round((800 - museRig.canvas.master_origin[0]) * museRig.canvas.scale);
  const top = 1920 - museRig.canvas.h;

  const captionHtml = captionChunks.map((c, i) =>
    `<div id="cap${i}" class="caption clip" data-start="${c.start}" data-duration="${(c.end - c.start).toFixed(2)}" data-track-index="4">${c.text}</div>`,
  ).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=1080, height=1920" />
<!-- Generated by src/presenter/animated/build.js (P4). Edit the content package and rebuild; do not hand-edit. -->
<script src="assets/vendor/gsap.min.js"></script>
<script src="assets/${path.basename(rigJs)}"></script>
<style>
  :root { --paper:#F2EFE8; --ink:#161616; --red:#E63946; --grey:#B9B4AA; }
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { width:1080px; height:1920px; overflow:hidden; background:var(--paper); }
  #root { position:relative; width:1080px; height:1920px; background:var(--paper); font-family:"Inter"; color:var(--ink); overflow:hidden; }
  #caps { position:absolute; left:90px; top:276px; width:900px; height:190px; }
  .caption { position:absolute; left:0; top:0; width:900px; font-weight:900; font-size:64px; line-height:1.12; letter-spacing:-0.01em; display:none; }
  #muse { position:absolute; left:${left}px; top:${top}px; }
  .ailabel { position:absolute; left:90px; top:174px; padding:7px 18px; border-radius:999px; background:var(--ink); color:#fff; font-family:"JetBrains Mono"; font-size:24px; letter-spacing:0.08em; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${DURATION}" data-width="1080" data-height="1920">
<!-- AI label (AI voice / AI character are labelled): first 4.6 s and the last 3 s -->
<div id="ai-open" class="ailabel clip" data-start="0" data-duration="4.6" data-track-index="10">AI VOICE · AI ANIMATION</div>
<div id="ai-close" class="ailabel clip" data-start="${Math.max(0, DURATION - 3).toFixed(2)}" data-duration="3" data-track-index="10">AI VOICE · AI ANIMATION</div>
<div id="caps" class="clip" data-start="0" data-duration="${DURATION}" data-track-index="4" data-layout-allow-overlap>${captionHtml}</div>
<div id="presenter-host" class="clip" data-start="0" data-duration="${DURATION}" data-track-index="5"><div id="muse"></div></div>
<audio id="vo" class="clip" src="assets/vo.wav" data-start="0" data-duration="${DURATION}" data-track-index="20"></audio>
</div>
<script>
  const DATA = ${data};
  MuseRig.mount(document.getElementById('muse'), DATA);
  const tl = gsap.timeline({ paused: true });
  const capEls = ${JSON.stringify(captionChunks.map((c, i) => i))}.map((i) => document.getElementById('cap' + i));
  function captions(t) {
    ${JSON.stringify(captionChunks)}.forEach((c, i) => {
      capEls[i].style.display = (t >= c.start && t < c.end) ? 'block' : 'none';
    });
  }
  const clock = { v: 0 };
  tl.to(clock, { v: 1, duration: ${DURATION}, ease: 'none', onUpdate: () => { const t = tl.time(); MuseRig.render(t); captions(t); } }, 0);
  window.__timelines['main'] = tl;
  tl.seek(0);
  MuseRig.render(0); captions(0);
</script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// buildAnimatedProject
// ---------------------------------------------------------------------------

/**
 * Generate a self-contained HyperFrames project for the animated presenter.
 *
 * @param {object}   opts
 * @param {object}   opts.db          Database handle (not used yet; reserved for TODO wiring)
 * @param {string}   opts.contentId   Content item ID (used for directory naming)
 * @param {object[]} opts.scenes      Array of { id, narration, gesture, start?, end? }
 * @param {string|null} opts.voiceFile Absolute path to the voice WAV (null = no audio in project)
 * @param {string[]} opts.mouthCues   Array of shape strings per frame ('X','A',…,'H')
 * @param {object}   opts.rigConfig   { rigDir, gsapPath, fps? }
 * @param {number}   opts.duration    Total duration in seconds
 * @param {number[]|null} [opts.blinks] Blink start times; if null, generates seeded blinks
 * @param {string}   [opts.outDir]    Override output directory (default: data/tmp/projects/<id>)
 * @returns {Promise<{ projectDir: string, voiceFile: string|null, specFile: string }>}
 */
export async function buildAnimatedProject({
  db: _db,         // reserved for TODO: reels.render wiring
  contentId,
  scenes,
  voiceFile,
  mouthCues,
  rigConfig,
  duration,
  blinks: blinkOverride = null,
  outDir,
}) {
  // Validate contentId at entry — must be URL-safe and bounded
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(contentId ?? ''))) {
    throw new AppError(
      'animated_presenter_config',
      `contentId must match /^[A-Za-z0-9_-]{1,80}$/, got: ${String(contentId).slice(0, 30)}`,
      { status: 422 },
    );
  }

  const { rigDir, gsapPath, fps = 30 } = rigConfig;

  // Validate rig configuration
  const rigJsonPath = assertRigConfig({ rigDir, gsapPath });
  const rigJsPath = path.join(path.dirname(rigDir), 'muse-rig.js');
  if (!fs.existsSync(rigJsPath)) {
    throw new AppError('animated_presenter_config', `muse-rig.js not found at ${rigJsPath}`, { status: 412 });
  }

  const museRig = JSON.parse(fs.readFileSync(rigJsonPath, 'utf8'));
  const availablePoses = Object.keys(museRig.poses);

  // Poses that have "cut hands" (touch a non-top edge): must be swapped to open_palms
  const cutPoses = new Set(
    Object.entries(museRig.poses)
      .filter(([, p]) => p.touches && p.touches.some((s) => s !== 'top'))
      .map(([name]) => name),
  );

  // Build pose timeline from scene gesture tags
  const posesTimeline = [[0, 'rest']];
  for (const sc of scenes) {
    const start = sc.start ?? 0;
    let poseName = selectPose(sc.gesture ?? null, availablePoses);
    if (cutPoses.has(poseName)) poseName = 'open_palms';
    posesTimeline.push([Number(Math.max(0.05, start - 0.12).toFixed(3)), poseName]);
  }
  // Final wave after last scene
  const lastEnd = scenes.at(-1)?.end ?? duration;
  posesTimeline.push([Number(Math.max(0, lastEnd + 0.3).toFixed(2)), 'wave']);

  const blinks = blinkOverride ?? seededBlinks(duration);

  // Convert shape strings to rig SHAPES indices
  const mouthIndices = mouthCues.map((s) => SHAPE_INDEX[s] ?? 0);

  // Prepare output directory
  const projectDir = outDir
    ? path.join(outDir, `proj-${contentId}`)
    : path.join(paths.tmp, 'projects', `${contentId}-animated`);
  fs.mkdirSync(path.join(projectDir, 'assets', 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'assets', 'muse'), { recursive: true });

  // Copy rig assets (no http URLs, all local files)
  fs.copyFileSync(gsapPath, path.join(projectDir, 'assets', 'vendor', 'gsap.min.js'));
  fs.copyFileSync(rigJsPath, path.join(projectDir, 'assets', path.basename(rigJsPath)));
  for (const f of fs.readdirSync(rigDir)) {
    if (f.endsWith('.png')) {
      fs.copyFileSync(path.join(rigDir, f), path.join(projectDir, 'assets', 'muse', f));
    }
  }

  // Copy voice WAV if provided
  let copiedWavPath = null;
  if (voiceFile && fs.existsSync(voiceFile)) {
    copiedWavPath = path.join(projectDir, 'assets', 'vo.wav');
    fs.copyFileSync(voiceFile, copiedWavPath);
  }

  // Write HTML
  const html = generateHtml({
    museRig,
    rigJs: rigJsPath,
    duration,
    fps,
    poses: posesTimeline,
    mouthIndices,
    blinks,
    scenes,
  });
  fs.writeFileSync(path.join(projectDir, 'index.html'), html);

  // Write HyperFrames config (relative paths only — P3's lint rejects http URLs in src/href)
  const hyperframesJson = JSON.stringify({
    paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' },
    media: { autoProxy: true },
  }, null, 2);
  if (!fs.existsSync(path.join(projectDir, 'hyperframes.json'))) {
    fs.writeFileSync(path.join(projectDir, 'hyperframes.json'), hyperframesJson);
  }

  // Write meta.json and package.json (skip if already exist)
  if (!fs.existsSync(path.join(projectDir, 'meta.json'))) {
    fs.writeFileSync(path.join(projectDir, 'meta.json'), JSON.stringify({
      id: `${contentId}-animated`,
      name: `${contentId}-animated`,
      generatedBy: 'src/presenter/animated/build.js',
    }, null, 2));
  }
  if (!fs.existsSync(path.join(projectDir, 'package.json'))) {
    fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({
      name: `${contentId}-animated`,
      private: true,
      type: 'module',
    }, null, 2));
  }

  // Write spec.json (for P3's reels.render job — TODO: wire into reels.render)
  const specFile = path.join(projectDir, 'spec.json');
  fs.writeFileSync(specFile, JSON.stringify({
    contentId,
    duration: Number(duration.toFixed(2)),
    fps,
    poses: posesTimeline,
    blinks,
    mouthFrames: mouthIndices.length,
    sceneCount: scenes.length,
    rigDir,
  }, null, 2));

  return { projectDir, voiceFile: copiedWavPath, specFile };
}
