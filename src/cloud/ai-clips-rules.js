// What an AI clip may be and how its shot is written (src/cloud/ai-clips.js). Real footage first: an AI clip
// illustrates a point while he talks. It never opens a video, never stands in for a demo, never covers his own media
// or a clip he chose. The open models get a positive, concrete description: they draw what a prompt names, so
// "no text" can draw text. The prompt is his shot, then the frame, the look and what keeps it safe, all said as what
// is seen.
import { clipShape, clipSeconds } from '../content/veo-prompt.js';
import { privateDetailStrict } from '../core/pii.js';
import { invalid } from '../core/errors.js';

/** The open models (WanGP names) and what is known of them on Kaggle's free T4 (spike 20 Oct 2026, review 125). */
export const ENGINES = Object.freeze({
  wan: Object.freeze({
    key: 'wan',
    model: 'ti2v_2_2',
    label: 'Wan2.2 5B (Apache-2.0, experimental, 480p)',
    generator: 'Wan2.2 5B (AI-generated on Kaggle)',
    license: 'Apache-2.0',
    trial: true,
    // Existing 20 Oct WanGP profile-4 T4 spike: 81 frames, 480x832, 909 s including model load.
    // 81 / 24 = 3.375 seconds (the old filename said 5s). Round UP; not a new quality benchmark.
    note: 'Experimental: a previous free-T4 test made 3.375 s at 480p in about 15 min with WanGP offloading. Plan about 25 min per 5-second clip plus setup. Motion, hands and realism need a new shot review; 720p is not offered.',
    secsPerFrame: Object.freeze({ 480: 12 }),
    maxClass: 480,
  }),
  ltx: Object.freeze({
    key: 'ltx',
    model: 'ltx2_25_22B_distilled',
    label: 'LTX-2.5 (open weights)',
    generator: 'LTX-2.5 (open weights, made on Kaggle)',
    license: 'LTX-2 Community License (free for companies under $10M yearly revenue)',
    trial: false,
    note: '',
    // GPU seconds per frame on a T4 once the model is downloaded (5-second clips: 720p 606 s, 480p 382 s).
    secsPerFrame: Object.freeze({ 720: 5, 480: 3.2 }),
    maxClass: 720,
  }),
  h3: Object.freeze({
    key: 'h3',
    model: 'minimax_h3_fl2va_pruned',
    label: 'MiniMax H3 (open weights, 480p, about 30 min a clip)',
    generator: 'MiniMax H3 (open weights, made on Kaggle)',
    license: 'MiniMax H3 Community License',
    trial: false,
    // Timed on the free T4 (20 Oct 2026, same shot and seed as LTX): richer, steadier pictures, but a 5-second 480p clip
    // took 1769 s once downloaded (2079 s with the download) and 720p did not finish in 90 minutes: 480p only.
    note: 'Tested on the free T4: a 5-second clip takes about 30 minutes, at 480p only (720p takes longer than 90 minutes). Use it for one special shot; LTX-2.5 makes the rest.',
    secsPerFrame: Object.freeze({ 480: 15 }),
    maxClass: 480,
  }),
  h3fast: Object.freeze({
    key: 'h3fast',
    model: 'minimax_h3_fl2va_hyperflow',
    label: 'MiniMax H3 Flash (HyperFlow, open weights, 480p, about 15 min a clip)',
    generator: 'MiniMax H3 Flash (HyperFlow, open weights, made on Kaggle)',
    // The checkpoint's page (DeepBeepMeep/MiniMax-H3 on Hugging Face, 9 Dec 2026) names no licence of its own: say only what is known.
    license: 'Based on MiniMax H3 (MiniMax H3 Community License); HyperFlow distillation by Video Rebirth, its own terms not confirmed',
    trial: false,
    // Timed on the free T4 (9 Dec 2026, this WANGP_COMMIT, the app's own notebook): 5-second 480p clips took 994 s and
    // 696 s, against 1769 s on H3; install 246 s. The first clip likely includes the model download (SETUP_MINUTES also
    // counts it), so 7 s a frame leans slow. 6 steps from a 15 GB checkpoint, so fine detail can be a little softer.
    note: 'Tested on the free T4: a 5-second clip takes about 12 to 17 minutes, about twice as fast as MiniMax H3, at 480p only. Fine detail can be a little softer than H3.',
    secsPerFrame: Object.freeze({ 480: 7 }),
    maxClass: 480,
  }),
});

/**
 * The WanGP version the spike measured (38758d3, 12 Nov 2026; it lists both models): the notebook fetches exactly this commit and checks it.
 * 14 Nov spike on the free T4: a 5 s LTX-2.5 clip at 480p took 301 s (382 s at the October commit fdc63bd), peak VRAM 4.3 GB (5.4), install 262 s (410 s).
 * The INT8 checkpoint is WanGP's own default. `--attention sage` fails to compile on the T4 with this Triton, so the flag stays sdpa.
 */
export const WANGP_COMMIT = '38758d3c73366422efcf609abb63cab8385f3552';

/** What the notebook may report about a clip it did not make (a code), in the app's own words: its own text is never shown. */
export const NOTEBOOK_SAYS = Object.freeze({
  unsafe_id: 'the point has a name the notebook cannot use',
  invalid_task: 'the request for it was not valid',
  time_limit: 'not made: the run reached its time limit',
  oom: 'the GPU ran out of memory',
  timeout: 'it ran out of time',
  wangp_failed: 'the video model stopped with an error (see run.log)',
  setup_job: 'the job file was not found on Kaggle',
  setup_version: 'the job file named a model or WanGP version the notebook does not take',
  setup_wangp: 'WanGP could not be fetched at the tested version',
  setup_torch: 'PyTorch could not be installed',
  setup_requirements: 'the WanGP requirements could not be installed',
  setup_model: 'this WanGP version does not know the model',
});
// 'landscape' stays for runs saved before square clips (20 Oct 2026); new half-screen clips are square.
const SIZES = Object.freeze({ portrait: new Set(['480x832', '720x1280']), landscape: new Set(['832x480', '1280x720']), square: new Set(['640x640', '960x960']) });
/** Every clip size this app may ask for (the notebook takes exactly these: src/cloud/aiclips-kernel.py SIZES). */
export const clipSizes = () => Object.values(SIZES).flatMap((set) => [...set]);
// A half-screen window is about square (1080 × 1100 with the usual presenter height), so its clip is made square: it
// fills the window instead of a 16:9 strip over a blurred fill. The same pixels as the 16:9 size of that class, so the
// same GPU time; sides in 64s (LTX keeps sizes in 64s).
const SQUARE_OF = Object.freeze({ '832x480': '640x640', '1280x720': '960x960' });
const SCENE_ID = /^[a-z0-9-]{1,12}$/;
/** Installing WanGP (~7 min) and the first clip's model download (~6 min), before any clip is made. */
export const SETUP_MINUTES = 14;
export const SHOT_MAX = 600;
const SHOT_MIN = 15;
const FPS = 24;
const SECONDS = Object.freeze({ min: 3, max: 8, fallback: 5 });
// The starter Veo writes for a point with no shot of its own (src/content/veo-prompt.js): a note to edit, not a shot.
const TEMPLATE_MARK = /Describe one subject doing one action in one place/i;
const CLIP_LABEL = Object.freeze({ stock: 'stock', recording: 'screen recording', page: 'web page', motion: 'motion card' });

const FRAMING = Object.freeze({
  portrait: 'Vertical 9:16 frame with the subject large and centred.',
  landscape: 'Wide 16:9 frame with the main subject large and centred, as it plays in a smaller window.',
  square: 'Square 1:1 frame with the main subject large and centred, filling the frame, as it plays in half of a vertical screen.',
});
const LOOK = 'One continuous shot at eye level, 50 mm lens look, shallow depth of field, one slow push-in. Photorealistic, soft natural light, true-to-life colours, real skin and material textures. Every object keeps its shape and count, and motion is unhurried and physically correct.';
const SAFE = 'Screens face away from the camera or stay softly out of focus, and anyone in the shot is an ordinary person seen from behind or only as hands.';

export const engineOf = (key) => ENGINES[key] ?? ENGINES.ltx;

/** Frames for a clip of `seconds` (3–8 s) at 24 fps, in the 8n+1 counts the models take (LTX 8n+1, Wan-type 4n+1). */
export function framesFor(seconds) {
  const s = Math.min(SECONDS.max, Math.max(SECONDS.min, Number(seconds) || SECONDS.fallback));
  return 8 * Math.round((s * FPS) / 8) + 1;
}

/**
 * Why a point may not take an AI clip, or null. `index` is its place in the video (0 = the opening). A `preview` clip is only
 * a try for the Make screen and replaces nothing, so a clip the point shows now does not stop it.
 */
export function blockedReason(scene, index, { preview = false } = {}) {
  if (index === 0) return 'The opening stays with your face or the hook card: an AI clip never opens a video';
  if (scene.role === 'demo') return 'A demo point must show the real thing (a screen recording or the real page), never an AI clip';
  if (scene.visual?.type === 'media') return 'This point already shows your own media';
  if (preview) return null;
  const kind = scene.broll?.kind;
  if (kind && kind !== 'visual' && kind !== 'ai') return `This point already has a ${CLIP_LABEL[kind] ?? kind} clip: remove it first (Studio → Layout & media) if an AI clip should take its place`;
  return null;
}

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** A shot written with the script (scene.aiPrompt), when it is a real shot and not Veo's starter note. */
export function starterShot(scene) {
  const shot = tidy(scene.aiPrompt).replace(/["“”„«»]/g, '');
  return shot.length >= SHOT_MIN && !TEMPLATE_MARK.test(shot) ? shot.slice(0, SHOT_MAX) : '';
}

/**
 * His shot for point `n`, cleaned: one line, and no quotation marks (LTX speaks quoted words). Throws what is wrong
 * when it cannot go: missing, too short or long, a web address, or a private detail (it goes to Kaggle).
 */
export function cleanShot(text, n) {
  const shot = tidy(text).replace(/["“”„«»]/g, '');
  if (!shot || TEMPLATE_MARK.test(shot)) throw invalid(`Write what point ${n} shows first (who or what, doing what, where)`);
  if (shot.length < SHOT_MIN) throw invalid(`The shot for point ${n} is too short: say who or what is seen, doing what, where`);
  if (shot.length > SHOT_MAX) throw invalid(`The shot for point ${n} is longer than ${SHOT_MAX} characters`);
  if (/https?:\/\/|www\./i.test(shot)) throw invalid(`The shot for point ${n} describes what is seen: leave the web address out`);
  const pii = privateDetailStrict(shot);
  if (pii) throw invalid(`The shot for point ${n} names a ${pii}: leave it out (the shot goes to Kaggle)`);
  return /[.!?]$/.test(shot) ? shot : `${shot}.`;
}

/**
 * A saved task as it may go to Kaggle, checked again from its parts (a restored database is not trusted): the point's
 * name, the shot (with its private-detail check), the shape and a size of that shape, the length, the seed. The prompt
 * and the frames are made again here, never taken as saved. Throws what is wrong.
 */
export function checkedTask(t) {
  const n = Number(t?.n);
  if (!t || typeof t !== 'object' || !SCENE_ID.test(String(t.sceneId)) || !Number.isInteger(n) || n < 2 || n > 10) throw invalid('A saved AI clip request names a point this app would not make');
  const shot = cleanShot(t.shot, n);
  if (!SIZES[t.shape]?.has(t.resolution)) throw invalid(`The saved size of point ${n}'s clip is not one this app makes`);
  const seconds = Number(t.seconds);
  if (!Number.isInteger(seconds) || seconds < SECONDS.min || seconds > SECONDS.max) throw invalid(`The saved length of point ${n}'s clip is not one this app makes`);
  if (!Number.isInteger(t.seed) || t.seed < 1 || t.seed >= 2 ** 31) throw invalid(`The saved seed of point ${n}'s clip is not valid`);
  return { sceneId: t.sceneId, n, shot, prompt: clipPrompt(shot, t.shape), shape: t.shape, resolution: t.resolution, seconds, frames: framesFor(seconds), seed: t.seed };
}

/** The prompt the open model gets: his shot, then the frame, the look and what keeps it safe. */
export const clipPrompt = (shot, shape) => `${shot} ${FRAMING[shape] ?? FRAMING.portrait} ${LOOK} ${SAFE}`;

// The 480p size of each shape: what a model that cannot make 720p on the T4 makes instead.
const SMALL_OF = Object.freeze({ portrait: '480x832', landscape: '832x480', square: '640x640' });

/** The size a model makes for a shape: Setup's, or its 480p one when the model stops at 480p (engine.maxClass). */
export const sizeFor = (engine, shape, resolution) => (engine?.maxClass === 480 && heightClass(resolution) > 480 ? SMALL_OF[shape] ?? resolution : resolution);

/** A point's clip: its shape (where it plays: full screen, or the half-screen window, square), size, length and frames. */
export function clipPlan({ scene, pkg, settings, engine = null }) {
  const shape = clipShape(scene, pkg) === 'portrait' ? 'portrait' : 'square';
  const seconds = clipSeconds(scene);
  const wanted = shape === 'portrait' ? settings.aiClips.portraitSize : SQUARE_OF[settings.aiClips.landscapeSize] ?? '960x960';
  return { shape, resolution: sizeFor(engine, shape, wanted), seconds, frames: framesFor(seconds) };
}

/** One clip to make: the point, his shot, the prompt and the plan. */
export function clipTask({ scene, index, pkg, shot, settings, engine = null }) {
  const plan = clipPlan({ scene, pkg, settings, engine });
  return { sceneId: scene.id, n: index + 1, shot, prompt: clipPrompt(shot, plan.shape), ...plan };
}

const heightClass = (resolution) => (Math.min(...String(resolution).split('x').map(Number)) >= 700 ? 720 : 480);

/** About how long one clip takes on the GPU, in minutes. */
export const clipMinutes = (engine, task) => {
  const cls = heightClass(sizeFor(engine, task.shape, task.resolution));
  // A class the model was never timed at counts as three times its slowest known one (never a missing estimate).
  return (task.frames * (engine.secsPerFrame[cls] ?? Math.max(...Object.values(engine.secsPerFrame)) * 3)) / 60;
};

/** Rough GPU minutes of a run: the setup, then every clip. */
export const estimateMinutes = (engine, tasks) => Math.ceil(SETUP_MINUTES + tasks.reduce((sum, t) => sum + clipMinutes(engine, t), 0));
