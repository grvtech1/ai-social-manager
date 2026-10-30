// Animated presenter project generator (P4, 29 Oct 2026).
// Port of AI-PopUp-work/reels/breach-v3/hf/build.mjs --rig muse, restructured as a pure
// generator that takes pre-computed inputs and writes a self-contained HyperFrames project.
//
// Does NOT import from feat/reels-runner.
//
// Usage:
//   buildAnimatedProject({ db, contentId, versionId, ts, scenes, voiceFile, mouthCues,
//                          rigConfig, duration, blinks, outDir, wordTimes, poseTriggers,
//                          cards, package, disclosureProfile })
//   → { projectDir, voiceFile: copiedWavPath|null, specFile }
//
// selectPose is exported for unit tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../../config.js';
import { AppError } from '../../core/errors.js';
import { isUncPath } from '../path-validate.js';
import { ffmpeg } from '../../media/ffmpeg.js';

// M1: Move modules must live in src/moves/lib (injectable for tests via _movesLibDir).
// This allowlists the only directory the app author controls.  innerHTML = m.frame(...) is
// safe for these modules because: (a) they only reach assertSafeCopy when they resolve inside
// the allowlisted src/moves/lib directory — an attacker cannot path-traverse to a different
// module; (b) the frame() function is authored by the app developer and consumed by the HyperFrames
// player (a fully offline, sandboxed renderer) — there is no DOM surface a visitor can reach.
const _HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MOVES_LIB_DIR = path.resolve(_HERE, '../../moves/lib');

// M1: moveId allowlist — only lower-case letters, digits and hyphens, max 40 chars.
const MOVE_ID_RE = /^[a-z0-9-]{1,40}$/;

// M1: sceneId allowlist — matches the package schema's scene id pattern.
const SCENE_ID_RE = /^[a-z0-9-]{1,12}$/;

// Mouth shape index (muse-rig.js SHAPES = ['X','A','B','C','D','E','F','G','H'])
const SHAPE_INDEX = { X: 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8 };

// ---------------------------------------------------------------------------
// Validation helpers (isUncPath imported from ../path-validate.js)
// ---------------------------------------------------------------------------

function assertRigConfig({ rigDir, gsapPath }) {
  const PATH_HINT = 'data\\local-tools.json mein set karo';
  if (!rigDir) throw new AppError('animated_presenter_config', 'Animated presenter rig directory is not configured. Set presenter.animated.rigDir.', { status: 412 });
  if (isUncPath(rigDir)) throw new AppError('animated_presenter_config', 'Rig directory must not be a UNC path.', { status: 412 });
  if (!fs.existsSync(rigDir)) throw new AppError('animated_presenter_config', `Rig directory not found: ${path.basename(rigDir)} — ${PATH_HINT}`, { status: 412 });
  if (!fs.statSync(rigDir).isDirectory()) throw new AppError('animated_presenter_config', `Rig path is not a directory: ${path.basename(rigDir)} — ${PATH_HINT}`, { status: 412 });
  const rigJsonPath = path.join(rigDir, 'muse-rig.json');
  if (!fs.existsSync(rigJsonPath)) throw new AppError('animated_presenter_config', `muse-rig.json not found in rig dir: ${path.basename(rigDir)} — ${PATH_HINT}`, { status: 412 });
  if (!gsapPath || !fs.existsSync(gsapPath)) throw new AppError('animated_presenter_config', `gsap.min.js not found: ${path.basename(gsapPath ?? '')} — ${PATH_HINT}`, { status: 412 });
  return rigJsonPath;
}

/**
 * L2: Assert a file is safe to copy into the project.
 * Refuses:
 *   - symbolic links and Windows directory junctions  (lstat.isSymbolicLink())
 *   - hard links with nlink > 1
 *   - files whose fs.realpathSync() resolves outside every supplied allowed root
 *
 * @param {string}   src          Absolute path to the source file.
 * @param {string[]} allowedRoots Absolute directory paths; realpath must resolve inside one.
 *                                Pass [] to skip the realpath-vs-root check.
 * @param {string}   label        Human-readable label used in error messages.
 */
function assertSafeCopy(src, allowedRoots, label) {
  let lstat;
  try {
    lstat = fs.lstatSync(src);
  } catch {
    throw new AppError(
      'animated_presenter_config',
      `${label}: file not found (${path.basename(src)})`,
      { status: 422 },
    );
  }
  if (lstat.isSymbolicLink()) {
    throw new AppError(
      'animated_presenter_config',
      `${label}: ${path.basename(src)} is a symbolic link or junction — only regular files are allowed`,
      { status: 422 },
    );
  }
  if (lstat.nlink > 1) {
    throw new AppError(
      'animated_presenter_config',
      `${label}: ${path.basename(src)} has multiple hard links (nlink=${lstat.nlink}) — only files with a single link are allowed`,
      { status: 422 },
    );
  }
  if (allowedRoots.length > 0) {
    let real;
    try {
      real = fs.realpathSync(src);
    } catch {
      throw new AppError(
        'animated_presenter_config',
        `${label}: cannot resolve realpath of ${path.basename(src)}`,
        { status: 422 },
      );
    }
    // Case-insensitive comparison for Windows filesystems
    const realNorm = real.toLowerCase();
    const inside = allowedRoots.some((root) => {
      const base = path.resolve(root).toLowerCase();
      return realNorm === base
        || realNorm.startsWith(base + path.sep)
        || realNorm.startsWith(base + '/');
    });
    if (!inside) {
      throw new AppError(
        'animated_presenter_config',
        `${label}: ${path.basename(src)} resolves outside the allowed directories`,
        { status: 422 },
      );
    }
  }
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
// HTML and JSON-in-script escaping (immutable, no side effects)
// ---------------------------------------------------------------------------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * M1: Serialize a value to a JSON string safe to embed in a <script> block.
 * Escapes:
 *   < (prevents </script> injection)
 *   U+2028 LINE SEPARATOR (breaks JS string literals)
 *   U+2029 PARAGRAPH SEPARATOR (breaks JS string literals)
 *
 * @param {unknown} value
 * @returns {string}
 */
function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// ---------------------------------------------------------------------------
// Word-level caption chunking — used when wordTimes is provided (P5)
// ---------------------------------------------------------------------------

/**
 * Build kinetic caption chunks from per-scene word time arrays.
 * Each chunk is at most 6 words; also breaks at sentence-ending punctuation after ≥ 2 words.
 *
 * @param {Array<{sceneId:string,words:Array<{text:string,start:number,end:number}>}>} wordTimes
 * @param {number} duration  Total video duration (s) — used as the `to` of the last chunk
 * @returns {Array<{from:number,to:number,words:Array<[string,number,0]>}>}
 */
function buildWordChunks(wordTimes, duration) {
  // Flatten all words across scenes (maintain scene order)
  const allWords = [];
  for (const { words } of wordTimes) {
    if (Array.isArray(words)) {
      for (const w of words) allWords.push(w);
    }
  }
  if (!allWords.length) return [];

  const rawChunks = [];
  let cur = [];
  for (let i = 0; i < allWords.length; i++) {
    cur.push(allWords[i]);
    const last = i === allWords.length - 1;
    // Break at end, at sentence boundary (punctuation + min 2 words), or chunk size limit
    const breakHere = last
      || (cur.length >= 2 && /[.!?।,]$/.test(cur[cur.length - 1].text))
      || cur.length >= 6;
    if (breakHere) {
      rawChunks.push(cur);
      cur = [];
    }
  }
  if (cur.length) rawChunks.push(cur);

  return rawChunks.map((c, i) => ({
    from: Number(Math.max(0, c[0].start - 0.08).toFixed(2)),
    to: i + 1 < rawChunks.length
      ? Number(Math.max(0, rawChunks[i + 1][0].start - 0.08).toFixed(2))
      : Number(duration.toFixed(2)),
    // Each word entry: [htmlEscapedText, startTime, 0]
    words: c.map((w) => [esc(w.text), Number(w.start.toFixed(3)), 0]),
  }));
}

// ---------------------------------------------------------------------------
// HTML generator — pure function of inputs
// ---------------------------------------------------------------------------

/**
 * Generate the HyperFrames composition HTML.
 * When `wordTimes` is provided, generates kinetic word-level captions (said/next reveal).
 * Otherwise falls back to simple per-scene caption divs.
 * When `cards` is provided, adds card host elements and a module driver for scene cards.
 *
 * @param {object} opts
 * @param {Array<{sceneId,moveId,params,start,end}>|null} [opts.cards]
 *   Resolved card data (start/end already pulled from scenes by the caller).
 *   Each entry: { sceneId, moveId, params, start, end }.
 *   When non-null and non-empty, generates card hosts + `<script type="module">` driver.
 */
function generateHtml({ museRig, rigJs, duration, fps, poses, mouthIndices, blinks, scenes, wordTimes, cards, voFileName = 'vo.wav', syntheticVoice = true }) {
  const DURATION = Number(duration.toFixed(2));
  // M1: Use safeJson for all JSON-in-script blocks to prevent </script> injection and U+2028/2029 issues.
  const data = safeJson({ fps, poses, mouth: mouthIndices, blinks, rig: museRig, base: 'assets/muse/' });

  // Muse position from rig canvas metadata
  const left = 540 - Math.round((800 - museRig.canvas.master_origin[0]) * museRig.canvas.scale);
  const top = 1920 - museRig.canvas.h;

  // ── Caption block (kinetic word-reveal or scene-level fallback) ───────────
  let captionCss, capsBodyHtml, captionsInitJs;

  if (wordTimes && wordTimes.length) {
    // P5: kinetic word-level reveal with said / next CSS classes
    const chunks = buildWordChunks(wordTimes, duration);
    const chunkHtml = chunks.map((c, i) =>
      `<div id="ch${i}" class="chunk">${c.words.map(([text], j) => `<span id="w${i}_${j}">${text}</span>`).join('')}</div>`,
    ).join('\n');

    captionCss = `.chunk { position:absolute; left:0; top:0; width:900px; font-weight:900; font-size:64px; line-height:1.12; letter-spacing:-0.01em; display:none; }
  .chunk span { display:inline-block; margin-right:12px; visibility:hidden; }
  .chunk span.said { visibility:visible; color:var(--ink); }
  .chunk span.next { visibility:visible; color:var(--grey); }`;

    capsBodyHtml = `<div id="caps" class="clip" data-start="0" data-duration="${DURATION}" data-track-index="4" data-layout-allow-overlap>${chunkHtml}</div>`;

    captionsInitJs = `
  const CHUNKS = ${safeJson(chunks)};
  const chunkEls = CHUNKS.map(function(_, i) { return document.getElementById('ch' + i); });
  function captions(t) {
    CHUNKS.forEach(function(c, i) {
      var on = t >= c.from && t < c.to;
      chunkEls[i].style.display = on ? 'block' : 'none';
      if (!on) return;
      var nextShown = false;
      c.words.forEach(function(w, j) {
        var span = document.getElementById('w' + i + '_' + j);
        var said = t >= w[1];
        span.classList.toggle('said', said);
        var next = !said && !nextShown;
        span.classList.toggle('next', next);
        if (next) nextShown = true;
      });
    });
  }`;
  } else {
    // Fallback: simple per-scene captions (no word times available)
    const captionChunks = scenes.map((sc, i) => {
      const start = Number((sc.start ?? (i / scenes.length * duration)).toFixed(2));
      const end = Number((sc.end ?? ((i + 1) / scenes.length * duration)).toFixed(2));
      return { start, end, text: esc(sc.narration ?? '') };
    });

    const captionHtml = captionChunks.map((c, i) =>
      `<div id="cap${i}" class="caption clip" data-start="${c.start}" data-duration="${(c.end - c.start).toFixed(2)}" data-track-index="4">${c.text}</div>`,
    ).join('\n');

    captionCss = `.caption { position:absolute; left:0; top:0; width:900px; font-weight:900; font-size:64px; line-height:1.12; letter-spacing:-0.01em; display:none; }`;

    capsBodyHtml = `<div id="caps" class="clip" data-start="0" data-duration="${DURATION}" data-track-index="4" data-layout-allow-overlap>${captionHtml}</div>`;

    captionsInitJs = `
  const capEls = ${safeJson(captionChunks.map((_, i) => i))}.map(function(i) { return document.getElementById('cap' + i); });
  function captions(t) {
    ${safeJson(captionChunks)}.forEach(function(c, i) {
      capEls[i].style.display = (t >= c.start && t < c.end) ? 'block' : 'none';
    });
  }`;
  }

  // ── Scene cards block (P4 scene cards) ───────────────────────────────────
  // When cards are present, inject host elements + a module driver that calls
  // move.frame(t, d, params, style) and swaps the SVG into each host on every frame.
  // Uses window._updateCards so a non-module main script can hook into it safely.
  const hasCards = Array.isArray(cards) && cards.length > 0;

  let cardCss = '';
  let cardHostsHtml = '';
  let updateCardsDecl = '';
  let updateCardsCall = '';
  let cardDriverScript = '';

  if (hasCards) {
    cardCss = `.card-host { position:absolute; left:90px; top:520px; width:900px; pointer-events:none; }`;

    cardHostsHtml = cards.map((c) =>
      `<div id="card_${c.sceneId}" class="card-host" style="display:none;"></div>`,
    ).join('\n');

    // var in a non-module script creates window._updateCards (accessible from module scripts)
    updateCardsDecl = '\n  var _updateCards = null;';
    updateCardsCall = ' if (window._updateCards) window._updateCards(t);';

    // Build the ES module driver:
    //   - one import per unique move ID (file is at assets/moves/<moveId>.js)
    //   - CARDS_DATA JSON embeds sceneId, moveId, params, start, end (no local paths)
    //   - assigns window._updateCards so the non-module onUpdate can call it
    const uniqueMoveIds = [...new Set(cards.map((c) => c.moveId))];
    const importLines = uniqueMoveIds.map((id) => {
      const varName = `move_${id.replace(/[^A-Za-z0-9]/g, '_')}`;
      return `import { move as ${varName} } from './assets/moves/${id}.js';`;
    }).join('\n');

    const cardMovesEntries = uniqueMoveIds.map((id) => {
      const varName = `move_${id.replace(/[^A-Za-z0-9]/g, '_')}`;
      return `"${id}":${varName}`;
    }).join(',');

    // M1: Use safeJson for CARDS_DATA (may contain user-controlled params)
    const cardsJson = safeJson(cards.map((c) => ({
      sceneId: c.sceneId,
      moveId: c.moveId,
      params: c.params,
      start: c.start,
      end: c.end,
    })));
    // M1: Use safeJson for move ID keys in CARD_MOVES object (moveId is already allowlisted)
    const cardMovesEntriesSafe = uniqueMoveIds.map((id) => {
      const varName = `move_${id.replace(/[^A-Za-z0-9]/g, '_')}`;
      return `${safeJson(id)}:${varName}`;
    }).join(',');

    cardDriverScript = `
<script type="module">
${importLines}
var CARD_MOVES = {${cardMovesEntriesSafe}};
var CARDS_DATA = ${cardsJson};
var _cardEls = {};
CARDS_DATA.forEach(function(c) { _cardEls[c.sceneId] = document.getElementById('card_' + c.sceneId); });
var CARD_STYLE = ${safeJson({ primary: '#1C36D6', ink: '#161616', paper: '#F2EFE8' })};
window._updateCards = function(t) {
  CARDS_DATA.forEach(function(c) {
    var el = _cardEls[c.sceneId];
    if (!el) return;
    var on = t >= c.start && t < c.end;
    el.style.display = on ? 'block' : 'none';
    if (!on) return;
    var m = CARD_MOVES[c.moveId];
    if (m) el.innerHTML = m.frame(t - c.start, c.end - c.start, c.params, CARD_STYLE);
  });
};
</script>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=1080, height=1920" />
<!-- Generated by src/presenter/animated/build.js (P4/P5). Edit the content package and rebuild; do not hand-edit. -->
<script src="assets/vendor/gsap.min.js"></script>
<script src="assets/${path.basename(rigJs)}"></script>
<style>
  :root { --paper:#F2EFE8; --ink:#161616; --red:#E63946; --grey:#B9B4AA; }
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { width:1080px; height:1920px; overflow:hidden; background:var(--paper); }
  #root { position:relative; width:1080px; height:1920px; background:var(--paper); font-family:"Inter"; color:var(--ink); overflow:hidden; }
  #caps { position:absolute; left:90px; top:276px; width:900px; height:190px; }
  ${captionCss}${cardCss ? `\n  ${cardCss}` : ''}
  #muse { position:absolute; left:${left}px; top:${top}px; }
  .ailabel { position:absolute; left:90px; top:174px; padding:7px 18px; border-radius:999px; background:var(--ink); color:#fff; font-family:"JetBrains Mono"; font-size:24px; letter-spacing:0.08em; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${DURATION}" data-width="1080" data-height="1920">
<!-- Disclosure label: shown at start and end; text depends on syntheticVoice flag (see build.js) -->
${(() => {
    const label = syntheticVoice ? 'AI VOICE · AI ANIMATION' : 'AI ANIMATION';
    return `<div id="ai-open" class="ailabel clip" data-start="0" data-duration="4.6" data-track-index="10">${label}</div>
<div id="ai-close" class="ailabel clip" data-start="${Math.max(0, DURATION - 3).toFixed(2)}" data-duration="3" data-track-index="10">${label}</div>`;
  })()}
${capsBodyHtml}${cardHostsHtml ? `\n${cardHostsHtml}` : ''}
<div id="presenter-host" class="clip" data-start="0" data-duration="${DURATION}" data-track-index="5"><div id="muse"></div></div>
<audio id="vo" class="clip" src="assets/${voFileName}" data-start="0" data-duration="${DURATION}" data-track-index="20"></audio>
</div>
<script>${updateCardsDecl}
  const DATA = ${data};
  MuseRig.mount(document.getElementById('muse'), DATA);
  const tl = gsap.timeline({ paused: true });${captionsInitJs}
  const clock = { v: 0 };
  tl.to(clock, { v: 1, duration: ${DURATION}, ease: 'none', onUpdate: function() { var t = tl.time(); MuseRig.render(t); captions(t);${updateCardsCall} } }, 0);
  window.__timelines['main'] = tl;
  tl.seek(0);
  MuseRig.render(0); captions(0);
</script>${cardDriverScript}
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
 * @param {object}   opts.db          Database handle (passed through; not directly used here)
 * @param {string}   opts.contentId   Content item ID (used for directory naming)
 * @param {object[]} opts.scenes      Array of { id, narration, gesture, start?, end? }
 * @param {string|null} opts.voiceFile Absolute path to the voice WAV (null = no audio in project)
 * @param {string[]} opts.mouthCues   Array of shape strings per frame ('X','A',…,'H')
 * @param {object}   opts.rigConfig   { rigDir, gsapPath, fps? }
 * @param {number}   opts.duration    Total duration in seconds
 * @param {number[]|null} [opts.blinks] Blink start times; if null, generates seeded blinks
 * @param {string}   [opts.outDir]    Override output directory (default: data/tmp/projects/<id>)
 * @param {Array|null} [opts.wordTimes]
 *   Per-scene word time arrays: [{ sceneId, words: [{text, start, end}] }].
 *   When provided, generates kinetic word-reveal captions (said/next CSS classes).
 *   When absent, falls back to simple per-scene caption divs.
 * @param {Array|null} [opts.poseTriggers]
 *   Word-level pose changes: [{ sceneId, word, pose }].
 *   The presenter switches to `pose` when `word` is spoken in `sceneId`.
 *   Requires `wordTimes` to be provided (triggers are silently skipped without it).
 * @param {Array|null} [opts.cards]
 *   Scene card assignments: [{ sceneId, moveId, params, libFile }].
 *   `libFile` is an absolute path to the move's ES module (copied to assets/moves/<moveId>.js).
 *   When null or empty, no cards are generated (backward-compatible).
 * @returns {Promise<{ projectDir: string, voiceFile: string|null, specFile: string }>}
 */
export async function buildAnimatedProject({
  db: _db,
  contentId,
  versionId = null,   // M2: fresh folder naming includes versionId
  ts = null,          // M2: fresh folder naming includes timestamp
  scenes,
  voiceFile,
  mouthCues,
  rigConfig,
  duration,
  blinks: blinkOverride = null,
  outDir,
  wordTimes = null,
  poseTriggers = null,
  cards = null,
  package: pkg = null,           // H2: written to spec.json so reels-render can validate the package
  disclosureProfile = null,      // M4: written to spec.json for reels-render
  _movesLibDir = null,           // M1: injectable for tests (default: src/moves/lib)
}) {
  // Validate contentId at entry — must be URL-safe and bounded
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(contentId ?? ''))) {
    throw new AppError(
      'animated_presenter_config',
      `contentId must match /^[A-Za-z0-9_-]{1,80}$/, got: ${String(contentId).slice(0, 30)}`,
      { status: 422 },
    );
  }

  // M1: Validate card fields before any I/O
  if (Array.isArray(cards) && cards.length > 0) {
    for (const card of cards) {
      if (!MOVE_ID_RE.test(String(card.moveId ?? ''))) {
        throw new AppError(
          'animated_presenter_config',
          `Invalid moveId '${String(card.moveId).slice(0, 40)}' — must match /^[a-z0-9-]{1,40}$/`,
          { status: 422 },
        );
      }
      if (!SCENE_ID_RE.test(String(card.sceneId ?? ''))) {
        throw new AppError(
          'animated_presenter_config',
          `Invalid sceneId '${String(card.sceneId).slice(0, 40)}' — must match /^[a-z0-9-]{1,12}$/`,
          { status: 422 },
        );
      }
    }
  }

  const { rigDir, gsapPath, fps = 30 } = rigConfig;

  // Validate rig configuration
  const rigJsonPath = assertRigConfig({ rigDir, gsapPath });
  const rigJsPath = path.join(path.dirname(rigDir), 'muse-rig.js');
  if (!fs.existsSync(rigJsPath)) {
    throw new AppError('animated_presenter_config', `muse-rig.js not found at ${path.basename(rigJsPath)}`, { status: 412 });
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

  // P5: Word-level pose triggers — insert a pose change 0.15 s before the matched word
  if (poseTriggers && wordTimes) {
    const normalize = (s) => String(s).replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    for (const trigger of poseTriggers) {
      const wtScene = wordTimes.find((wt) => wt.sceneId === trigger.sceneId);
      if (!wtScene) continue;
      const w = wtScene.words.find((wd) => normalize(wd.text) === normalize(trigger.word));
      if (!w) continue;
      let triggerPose = selectPose(trigger.pose, availablePoses);
      if (cutPoses.has(triggerPose)) triggerPose = selectPose('open_palms', availablePoses);
      posesTimeline.push([Number(Math.max(0, w.start - 0.15).toFixed(3)), triggerPose]);
    }
    // Re-sort by time after inserting mid-scene entries
    posesTimeline.sort(([a], [b]) => a - b);
  }

  // Final wave after last scene
  const lastEnd = scenes.at(-1)?.end ?? duration;
  posesTimeline.push([Number(Math.max(0, lastEnd + 0.3).toFixed(2)), 'wave']);

  const blinks = blinkOverride ?? seededBlinks(duration);

  // Convert shape strings to rig SHAPES indices
  const mouthIndices = mouthCues.map((s) => SHAPE_INDEX[s] ?? 0);

  // M2: Fresh folder per build — <contentId>-<versionId>-<ts> so each invocation
  // lands in a unique directory and old builds can be pruned with an exact prefix match.
  const folderName = (versionId && ts)
    ? `${contentId}-${versionId}-${ts}`
    : `${contentId}-animated`;
  const projectDir = outDir
    ? path.join(outDir, folderName)
    : path.join(paths.tmp, 'projects', folderName);
  fs.mkdirSync(path.join(projectDir, 'assets', 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'assets', 'muse'), { recursive: true });

  // L2: resolve rig parent dir once (muse-rig.js must live there); gsap may live anywhere.
  const rigParentReal = path.resolve(path.dirname(rigDir));
  const rigDirReal    = path.resolve(rigDir);

  // Copy rig assets (no http URLs, all local files) — lstat check before each copy
  // gsap.min.js is allowed to sit in its own vendor directory (may differ from the rig's parent).
  assertSafeCopy(gsapPath, [path.resolve(path.dirname(gsapPath))], 'gsap.min.js');
  fs.copyFileSync(gsapPath, path.join(projectDir, 'assets', 'vendor', 'gsap.min.js'));
  assertSafeCopy(rigJsPath, [rigParentReal], 'muse-rig.js');
  fs.copyFileSync(rigJsPath, path.join(projectDir, 'assets', path.basename(rigJsPath)));
  for (const f of fs.readdirSync(rigDir)) {
    if (f.endsWith('.png')) {
      const src = path.join(rigDir, f);
      assertSafeCopy(src, [rigDirReal], `rig PNG ${f}`);
      fs.copyFileSync(src, path.join(projectDir, 'assets', 'muse', f));
    }
  }

  // Copy voice file if provided.
  // M3: non-WAV narration (mp3/m4a/webm/ogg) is converted to PCM WAV so the project always
  // contains vo.wav and validateReelsPaths / reels.render can use it without an extra decode step.
  let copiedVoicePath = null;
  const voFileName = 'vo.wav'; // always wav after potential conversion
  if (voiceFile && fs.existsSync(voiceFile)) {
    assertSafeCopy(voiceFile, [paths.uploads, paths.media], 'voice file');
    copiedVoicePath = path.join(projectDir, 'assets', voFileName);
    const voExt = (path.extname(voiceFile) || '').toLowerCase();
    if (voExt === '.wav') {
      fs.copyFileSync(voiceFile, copiedVoicePath);
    } else {
      // Convert to PCM WAV (16-bit, 48 kHz, mono) so the project is self-contained
      await ffmpeg(['-y', '-i', voiceFile, '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '1', copiedVoicePath]);
    }
  }

  // M1: Resolve the moves/lib allowed root once (injectable for tests).
  // libFile must resolve inside src/moves/lib so only author-controlled modules are copied.
  const movesLibDir = _movesLibDir ?? DEFAULT_MOVES_LIB_DIR;
  let movesLibReal;
  try {
    movesLibReal = fs.realpathSync(movesLibDir);
  } catch {
    // Directory does not exist yet (fresh clone): use the canonical path without resolving
    movesLibReal = path.resolve(movesLibDir);
  }

  // Copy move lib files and build resolved card data for HTML generation
  const resolvedCards = (Array.isArray(cards) && cards.length > 0) ? cards.map((card) => {
    // Copy the move ES module into assets/moves/<moveId>.js
    if (card.libFile && fs.existsSync(card.libFile)) {
      // M1: Only modules that resolve inside src/moves/lib are allowed.
      // innerHTML = m.frame(...) is safe because frame() comes only from this allowlisted directory
      // and the HyperFrames renderer is a fully offline, sandboxed player with no visitor DOM surface.
      assertSafeCopy(card.libFile, [movesLibReal], `move module ${card.moveId}`);
      const movesDir = path.join(projectDir, 'assets', 'moves');
      fs.mkdirSync(movesDir, { recursive: true });
      fs.copyFileSync(card.libFile, path.join(movesDir, `${card.moveId}.js`));
    }
    // Resolve start/end from the matching scene (fall back to 0/duration)
    const sc = scenes.find((s) => s.id === card.sceneId);
    return {
      sceneId: card.sceneId,
      moveId: card.moveId,
      params: card.params,
      start: Number((sc?.start ?? 0).toFixed(3)),
      end: Number((sc?.end ?? duration).toFixed(3)),
    };
  }) : null;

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
    wordTimes,
    cards: resolvedCards,
    voFileName,
    // M4: label shows "AI VOICE · AI ANIMATION" for TTS/cloned, "AI ANIMATION" for real uploaded voice.
    // Default true (conservative) when no disclosureProfile is supplied.
    syntheticVoice: disclosureProfile?.syntheticVoice ?? true,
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

  // Write spec.json (for reels.render job).
  // L1: no absolute filesystem paths (rigDir is removed).
  // H2: package is included so reels-render can validate the content package.
  // M4: disclosureProfile is included so reels-render applies correct disclosures.
  const specFile = path.join(projectDir, 'spec.json');
  const specObj = {
    contentId,
    duration: Number(duration.toFixed(2)),
    fps,
    poses: posesTimeline,
    blinks,
    mouthFrames: mouthIndices.length,
    sceneCount: scenes.length,
  };
  if (pkg != null) specObj.package = pkg;
  if (disclosureProfile != null) specObj.disclosureProfile = disclosureProfile;
  fs.writeFileSync(specFile, JSON.stringify(specObj, null, 2));

  return { projectDir, voiceFile: copiedVoicePath, specFile };
}
