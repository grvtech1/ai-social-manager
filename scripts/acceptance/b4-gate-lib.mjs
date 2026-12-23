// B4 gate fixtures: generated tones and test patterns only, sent through the app's own render code, then measured on
// the decoded result. Used by test/b4-gate.test.js and b4-gate-real.mjs. Import test/env.mjs (or set ASM_DATA_DIR to
// a scratch folder) BEFORE this module: it makes temp databases and renders.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from '../../test/helpers.js';
import { paths } from '../../src/config.js';
import { createContentItem, addVersion } from '../../src/content/store.js';
import { placeCaptions } from '../../src/content/edit-controls.js';
import { defaultSettings } from '../../src/core/settings.js';
import { newId, nowIso, sha256 } from '../../src/core/util.js';
import { buildAss } from '../../src/media/captions.js';
import { withEditSettings } from '../../src/media/edit-settings.js';
import { faceCaptionZone } from '../../src/media/face-caption-zone.js';
import { audioStats, ffmpeg } from '../../src/media/ffmpeg.js';
import { captionHeaderFilter, renderContent } from '../../src/media/render.js';
import { layoutFrame, splitFrame } from '../../src/media/slides.js';
import { getIdea } from '../../src/research/ideas.js';
import { packageFromIdea } from '../../src/scripting/template.js';

const RATE = 48000;
const VOICE_HZ = 1000; // the "voice" tone and the "music" tone are read apart by frequency
const MUSIC_HZ = 1500;
const SECONDS = 8;
const OPENING_S = 12; // longer than the video: all of the bed that is heard
const SPEECH = [[0.3, 2.3], [3.8, 5.8], [6.1, 7.6]];
const PAUSE = [3.0, 3.6];
const LINES = ['this is line one', 'now comes line two', 'then the last line'];
const amp = (dbfs) => (10 ** (dbfs / 20)).toFixed(5);

const gate = SPEECH.map(([a, b]) => `between(t,${a},${b})`).join('+');
// voiceShape: a plain tone, a full-scale square (a clipped take) or quiet speech with sharp 3 ms spikes (peaky).
const carriers = {
  sine: (db) => `${amp(db)}*sin(2*PI*${VOICE_HZ}*t)`,
  square: (db) => `${amp(db)}*(2*gte(sin(2*PI*${VOICE_HZ}*t),0)-1)`,
  peaky: () => `(0.04+0.9*lt(mod(t,0.4),0.003))*sin(2*PI*${VOICE_HZ}*t)`,
};

async function addAsset(db, { kind, contentId, expr, channels, seconds, meta = {} }) {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.wav`);
  const source = channels === 2 ? `'${expr}|${expr}'` : `'${expr}'`;
  await ffmpeg(['-y', '-f', 'lavfi', '-i', `aevalsrc=${source}:s=${RATE}:d=${seconds}`, '-c:a', 'pcm_s16le', file]);
  db.run(
    "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,?,?,?,?,'user_upload','owned',1,0,1,?,?,?,?)",
    id, kind, file, `${kind}.wav`, sha256(fs.readFileSync(file)), contentId, nowIso(), JSON.stringify(meta), JSON.stringify(['youtube', 'instagram']),
  );
  return id;
}

const transcriptWords = () => LINES.flatMap((line, k) => {
  const [a, b] = SPEECH[k];
  const words = line.split(' ');
  const step = (b - a) / words.length;
  return words.map((text, i) => ({ text, start: a + i * step, end: a + (i + 1) * step }));
});

/** Amplitude (dBFS) of one frequency in the left channel of interleaved stereo float samples, between two times. */
function toneDb(pcm, hz, from, to) {
  let re = 0;
  let im = 0;
  let n = 0;
  for (let i = Math.round(from * RATE); i < Math.round(to * RATE) && i * 2 < pcm.length; i += 1) {
    const a = (2 * Math.PI * hz * i) / RATE;
    re += pcm[i * 2] * Math.cos(a);
    im += pcm[i * 2] * Math.sin(a);
    n += 1;
  }
  return 20 * Math.log10((2 * Math.hypot(re, im)) / n + 1e-12);
}

/** The decoded sound of a finished video: loudness, true peak, clipped samples and the two tones' levels. */
async function measureSound(video, dir) {
  const { integratedLufs: lufs, truePeakDbfs: truePeak } = await audioStats(video);
  const raw = path.join(dir, 'decoded.f32');
  await ffmpeg(['-y', '-i', video, '-vn', '-ac', '2', '-ar', String(RATE), '-f', 'f32le', raw]);
  const bytes = fs.readFileSync(raw);
  const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  let clipped = 0;
  for (const x of pcm) if (Math.abs(x) >= 0.999) clipped += 1;
  // inside each spoken stretch, past the ducker's attack
  const during = (hz) => SPEECH.reduce((sum, [a, b]) => sum + toneDb(pcm, hz, a + 0.5, b - 0.2), 0) / SPEECH.length;
  const voice = during(VOICE_HZ);
  const musicUnder = during(MUSIC_HZ);
  const musicPause = toneDb(pcm, MUSIC_HZ, ...PAUSE);
  const r1 = (x) => Math.round(x * 10) / 10;
  return {
    lufs, truePeak, clipped, voice: r1(voice), musicUnder: r1(musicUnder), musicPause: r1(musicPause),
    duck: r1(musicPause - musicUnder), over: r1(voice - musicUnder), // over: the voice above the music while he speaks
  };
}

/**
 * Render a video from a generated "recording" and music bed through renderContent (preview quality) and measure it.
 * Levels are dBFS of the generated tones; `mix` is editSettings.mix (the editor's Quieter / Louder buttons).
 * `musicRestDbfs`: the bed is `musicDbfs` only for its opening (more than the video lasts), then this level.
 */
export async function renderSound({ voiceDbfs = -16, voiceShape = 'sine', musicDbfs = -10, musicRestDbfs = null, musicOn = true, volumeDb = -22, mix = null, cleanup = true, sfx = false } = {}) {
  const db = freshDb();
  try {
    const base = settingsFor(db, { review: { humanOnly: false } });
    const item = createContentItem(db, { title: 'Sound gate', series: 'ai-in-30', pillar: 'tutorial' });
    const idea = packageFromIdea(getIdea('agents-explained'), base);
    const scenes = idea.scenes.slice(0, LINES.length).map((s, i) => ({ ...s, narration: `${LINES[i]}.` }));
    addVersion(db, item.id, { ...idea, scenes, presenter: { mode: 'none' }, ...(mix ? { editSettings: { mix } } : {}) }, { createdBy: 'test' });
    const transcript = { source: 'test', method: 'manual', words: transcriptWords() };
    await addAsset(db, { kind: 'audio_narration', contentId: item.id, expr: `${carriers[voiceShape](voiceDbfs)}*(${gate})`, channels: 1, seconds: SECONDS, meta: { transcript } });
    const level = musicRestDbfs === null ? amp(musicDbfs) : `if(lt(t,${OPENING_S}),${amp(musicDbfs)},${amp(musicRestDbfs)})`;
    const musicId = await addAsset(db, { kind: 'music', contentId: null, expr: `${level}*sin(2*PI*${MUSIC_HZ}*t)`, channels: 2, seconds: musicRestDbfs === null ? 4 : 40 });
    const settings = settingsFor(db);
    settings.production.music = { enabled: musicOn, assetId: musicId, volumeDb };
    settings.production.sfx.enabled = sfx;
    settings.production.cleanup.enabled = cleanup;
    settings.production.tighten.enabled = false;
    settings.hardware.x264Preset = 'ultrafast';
    const logs = [];
    const render = await renderContent({ db, contentId: item.id, settings, secrets: { get: async () => null }, preview: true, force: true, log: (message) => logs.push(String(message)) });
    const row = db.get('SELECT video_path FROM renders WHERE id = ?', render.renderId);
    const dir = fs.mkdtempSync(path.join(paths.tmp, 'b4-'));
    try {
      return { ...(await measureSound(row.video_path, dir)), logs };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(path.dirname(row.video_path), { recursive: true, force: true });
    }
  } finally {
    db.close();
  }
}

// ---- captions ---------------------------------------------------------------------------------------------------

const W = 1080;
const H = 1920;
export const PLACES = Object.freeze(['auto', 'top', 'middle', 'bottom']);
const CUE = { start: 0, end: 2, text: 'yeh setting band karo abhi' };

function picture() {
  const data = Buffer.alloc(W * H * 3);
  const rect = (x0, y0, w, h, [r, g, b]) => {
    for (let y = Math.max(0, y0); y < Math.min(H, y0 + h); y += 1) {
      for (let x = Math.max(0, x0); x < Math.min(W, x0 + w); x += 1) data.set([r, g, b], (y * W + x) * 3);
    }
  };
  const oval = (cx, cy, rx, ry, rgb) => {
    for (let y = -ry; y <= ry; y += 1) {
      const half = Math.round(rx * Math.sqrt(1 - (y / ry) ** 2));
      rect(cx - half, cy + y, half * 2, 1, rgb);
    }
  };
  return { data, rect, oval };
}

/** A face-like shape from `top` to `bottom`: skin oval, eyes and mouth. */
function drawFace(p, { top, bottom }) {
  const ry = Math.round((bottom - top) / 2);
  const cy = top + ry;
  const rx = Math.min(430, Math.round(ry * 0.75));
  p.oval(540, cy, rx, ry, [198, 140, 110]);
  for (const side of [-1, 1]) p.oval(540 + side * Math.round(rx * 0.4), cy - Math.round(ry * 0.2), Math.round(rx * 0.16), Math.round(ry * 0.07), [40, 30, 30]);
  p.oval(540, cy + Math.round(ry * 0.45), Math.round(rx * 0.35), Math.round(ry * 0.07), [120, 50, 60]);
}

/** A busy screen: white and coloured blocks with rows of "text", the same every time. */
function drawBusy(p, { top, bottom }) {
  p.rect(0, top, W, bottom - top, [245, 245, 245]);
  let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let y = top; y < bottom; y += 34) {
    for (let x = 16; x < W - 60;) {
      const w = 24 + next(150);
      const tone = [[30, 30, 30], [40, 90, 200], [255, 210, 63], [255, 255, 255], [20, 160, 90]][next(5)];
      p.rect(x, y + 8, w, 18, tone);
      x += w + 10 + next(30);
    }
  }
}

const faceFirst = (face) => (settings) => {
  const zone = faceCaptionZone(settings, { face: true, faceMeasured: true }).settings;
  return { settings: zone, frame: layoutFrame(zone), cue: { ...CUE, faceTop: face.top, faceBottom: face.bottom }, face, draw: (p) => drawFace(p, face) };
};

// A split video: you in one part, the screen in the other, the caption on the seam (render.js passes no face box here).
const split = (order) => (settings) => {
  const frame = splitFrame(settings, order);
  const centre = frame.presY + Math.round(frame.faceAt * frame.presH);
  // chin 120 px under the face centre, as splitFrame assumes (slides.js); hair about 150 px above it
  const face = { top: centre - 150, bottom: centre + 120 };
  const screen = { top: frame.clipY + frame.top, bottom: frame.clipY + frame.bottom };
  const captions = { ...settings.production.captions, maxLines: frame.captionMaxLines };
  return {
    settings: { ...settings, production: { ...settings.production, captions } }, frame, cue: CUE, face, screen,
    draw: (p) => { drawBusy(p, { top: frame.clipY, bottom: frame.clipY + frame.clipH }); drawFace(p, face); },
  };
};

export const LAYOUTS = Object.freeze({
  'close-up': faceFirst({ top: 360, bottom: 1150 }),
  'very-close-up': faceFirst({ top: 300, bottom: 1780 }),
  'busy-screen': (settings) => ({ settings, frame: layoutFrame(settings), cue: CUE, draw: (p) => drawBusy(p, { top: 0, bottom: H }) }),
  'split-face-top': split('faceTop'),
  'split-screen-top': split('clipTop'),
});

/**
 * One frame of a caption at `place` (the editor's Auto / Top / Middle / Bottom) over a layout, burned by the app's own
 * builder and fonts. Returns the RGB pixels, the box of every pixel the caption changed, and the areas to stay off.
 * `dir` is a scratch folder.
 */
export async function captionFrame(dir, { layout, place, build = buildAss }) {
  const pkg = placeCaptions({}, { place });
  const settings = withEditSettings(defaultSettings(), pkg);
  const { settings: capSettings, frame, cue, face = null, screen: content = null, draw } = LAYOUTS[layout](settings);
  const screen = place === 'auto' ? content : null; // Top / Middle / Bottom over the screen half is his choice
  const built = build([cue], { settings: capSettings, frame });
  const p = picture();
  draw(p);
  fs.writeFileSync(path.join(dir, 'bg.rgb'), p.data);
  fs.writeFileSync(path.join(dir, 'captions.ass'), built.ass, 'utf8');
  fs.cpSync(paths.fonts, path.join(dir, 'fonts'), { recursive: true });
  const header = captionHeaderFilter(built.headerHeight);
  const shoot = async (name, filters) => {
    await ffmpeg(['-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', '10', '-i', 'bg.rgb', '-vf', [...filters, 'format=rgb24'].join(','), '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', name], { cwd: dir });
    return fs.readFileSync(path.join(dir, name));
  };
  const under = header ? [header] : [];
  const plain = await shoot('plain.rgb', under);
  const pixels = await shoot('caption.rgb', [...under, 'subtitles=filename=captions.ass:fontsdir=fonts']);
  const box = { left: W, top: H, right: 0, bottom: 0, count: 0, onFace: 0, onScreen: 0 };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const at = (y * W + x) * 3;
      if (Math.abs(pixels[at] - plain[at]) < 40 && Math.abs(pixels[at + 1] - plain[at + 1]) < 40 && Math.abs(pixels[at + 2] - plain[at + 2]) < 40) continue;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
      box.count += 1;
      if (face && !header && y >= face.top && y <= face.bottom) box.onFace += 1;
      if (screen && y >= screen.top && y <= screen.bottom) box.onScreen += 1;
    }
  }
  return { pixels, box, headerHeight: built.headerHeight, issues: built.issues, safeArea: capSettings.production.safeArea, face, screen };
}

/** Why a caption frame fails the gate: an empty list is a pass. */
export function captionFaults({ box, headerHeight, safeArea }) {
  const edge = 8; // outline and shadow drawn around the placed block
  return [
    box.count < 500 && 'no caption was drawn',
    box.left < safeArea.left - edge && `left edge ${box.left} px is outside the safe area (${safeArea.left})`,
    box.right > W - safeArea.right + edge && `right edge ${box.right} px is outside the safe area (${W - safeArea.right})`,
    box.top < safeArea.top - edge && `top ${box.top} px is above the safe area (${safeArea.top})`,
    box.bottom > H - safeArea.bottom + edge && `bottom ${box.bottom} px is below the safe area (${H - safeArea.bottom})`,
    headerHeight > 0 && box.bottom >= headerHeight && `the caption reaches the picture under its header (${box.bottom} >= ${headerHeight})`,
    box.onFace > 0 && `${box.onFace} px on the face`,
    box.onScreen > 0 && `${box.onScreen} px on the screen content`,
  ].filter(Boolean);
}
