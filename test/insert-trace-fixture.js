// B1 / S0: the fixture of the insert trace (test/editor-insert-trace.test.js). Two made-up takes, each frame carrying its
// own number as black / white bands, each insert's words marked by a colour band, a script of eight lines (one case per
// line), and the readers that turn a decoded video back into frame numbers, marker runs and card runs.
// Nothing here runs a server, the network or the live data folder; the test imports ./helpers.js before this file.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, defaultSettings } from './helpers.js';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, locateFfmpeg, runBinary } from '../src/media/ffmpeg.js';
import { savedTranscript } from '../src/media/transcript.js';
import { transcriptShift } from '../src/edit/levels.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { takesOf } from '../src/content/takes-job.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { newId, nowIso } from '../src/core/util.js';

// ---- the missing-ffmpeg rule: a skip for `npm test`, a failure under the release gate ----
export function skipUnlessFfmpeg() {
  if (ffmpegVersion()) return false;
  if (process.env.ASM_RELEASE_GATE === '1') throw new Error('ASM_RELEASE_GATE=1 and FFmpeg is not installed: the insert trace cannot run, and a missing FFmpeg is not a pass');
  return 'FFmpeg not installed';
}

// ---- geometry of the picture (take size; the render is decoded back down to this size) ----
export const W = 180;
export const H = 320;
export const FPS = 30;
export const SLOT = 8; // px of one band
export const SLOTS = 14; // white reference, black reference, 11 code bits, 1 parity
export const BITS = 11; // 2048 frames = 68 s: no wrap on a clip of this length
export const CODE_X0 = (W - SLOT * SLOTS) / 2;
export const TAKE_B_CODE_OFFSET = 1024; // take B's frames are numbered 1024 and up, so a code names its take
// Regions, fractions of the height: the code bands and reference bars, the source marker band, and the card (below).
export const REGION = Object.freeze({ code: [0.42, 0.7], marker: [0.75, 0.85] });
const CODE_READ = [0.48, 0.64]; // rows read inside the code region (clear of its edges)
const MARKER_READ = [0.77, 0.83];
export const FRAME_BYTES = W * H * 3;

// ---- the card: a flat light-paper colour in the app's pop-up zone (render.js:1592, :1630-1631; slides.js:101) ----
export const CARD_COLOR = Object.freeze([245, 239, 224]); // a constant shared with src/media/insert-overlay.js (S3 checks they match)
const FACE_FULL_AT = 0.56; // slides.js:101; with no face headTopY = FACE_FULL_AT * 1920 - 330
/** The pop-up zone of the 1080x1920 frame, no face: { x0, x1, y0, y1 } as fractions of the frame. */
export function cardBox(settings) {
  const top = settings.production.safeArea.top + 40;
  const bottom = Math.round(FACE_FULL_AT * 1920 - 330) - 30;
  return { x0: 72 / 1080, x1: (1080 - 72) / 1080, y0: top / 1920, y1: bottom / 1920 };
}
const CARD_READ = { x: [0.3, 0.7], y: [0.2, 0.8] }; // the middle of the box (fractions of the box), clear of its edges and corners

const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
/** The three regions never share a row and a column: asserted before any ffmpeg runs. */
export function assertRegionsApart(settings) {
  const code = { x0: CODE_X0 / W, x1: (CODE_X0 + SLOT * SLOTS) / W, y0: REGION.code[0], y1: REGION.code[1] };
  const marker = { x0: code.x0, x1: code.x1, y0: REGION.marker[0], y1: REGION.marker[1] };
  const card = cardBox(settings);
  if (overlap(code, marker) || overlap(code, card) || overlap(marker, card)) throw new Error('The code, marker and card regions overlap');
  if (card.y1 >= REGION.code[0]) throw new Error(`The card box must end above ${REGION.code[0] * 100}% of the height (it ends at ${(card.y1 * 100).toFixed(1)}%)`);
  if (CODE_READ[0] < REGION.code[0] || CODE_READ[1] > REGION.code[1] || MARKER_READ[0] < REGION.marker[0] || MARKER_READ[1] > REGION.marker[1]) throw new Error('A read area leaves its region');
}

// ---- the script: eight lines, one case each; take A tells seven (cta:1 repeats ctx:4's words), take B tells the last ----
export const GAP_S = 0.9; // quiet between two lines of a take
const PITCH = 0.42; // words are 0.3 s long, 0.12 s apart
const WORD_S = 0.3;
export const TAKE_B_OFFSET = 0.12; // take B's transcript runs this early (no clock tag; takeLook.offset)
export const LINES = Object.freeze([
  { id: 'hook:1', scene: 'hook', take: 'A', text: 'Claude ne police ko bheji.' },
  { id: 'hook:2', scene: 'hook', take: 'A', text: 'Phir sabne kaha ye galat hai.' },
  { id: 'ctx:1', scene: 'ctx', take: 'A', text: 'Ab ek bada example dekho jisme har cheez dhire badalti.' },
  { id: 'ctx:2', scene: 'ctx', take: 'A', text: 'Yahan speed beech mein badalti hai.' },
  { id: 'ctx:3', scene: 'ctx', take: 'A', text: 'Isme ek weird word beech hai.' },
  { id: 'ctx:4', scene: 'ctx', take: 'A', text: 'Bas yahi baat yaad rakhna.' },
  { id: 'cta:1', scene: 'cta', take: 'A', text: 'Bas yahi baat yaad rakhna.' },
  { id: 'cta:2', scene: 'cta', take: 'B', text: 'Dusre take ki clock alag hai.' },
]);
export const SCENES = Object.freeze(['hook', 'ctx', 'cta']);
const wordsOf = (text) => text.replace(/[.,]/g, '').split(' ');

/** Marker colours (RGB): the case id on screen. 'decoy' marks a place that must never get a card. */
export const MARKERS = Object.freeze({
  C1: [255, 0, 255], C2: [0, 255, 255], C3: [255, 255, 0], C4b: [255, 0, 0], C4a: [0, 255, 0], C5: [0, 0, 255], C1b: [255, 128, 0], decoy: [128, 0, 255],
});
/**
 * The cases. Each has a real insert (`insert`: line, first and last word of the line, 0-based) except `decoy`, a marker
 * only. `edits` names the structure commands that act on its line (see `structureCommands`).
 */
export const CASES = Object.freeze([
  { id: 'C1', line: 'hook:1', first: 0, last: 2, what: 'plain; the clip\'s first frame (C8)' },
  { id: 'C2', line: 'hook:2', first: 3, last: 5, what: 'trim: the words before it are cut' },
  { id: 'C3', line: 'ctx:1', first: 1, last: 8, what: 'rate: the whole line at 1.25x, the pace 1.05' },
  { id: 'C4b', line: 'ctx:2', first: 1, last: 5, what: 'seam: a 1.15x range starts inside it' },
  { id: 'C4a', line: 'ctx:3', first: 1, last: 5, what: 'split: one interior word is cut' },
  { id: 'C5', line: 'cta:1', first: 0, last: 4, what: 'duplicate: only the second telling' },
  { id: 'C1b', line: 'cta:2', first: 3, last: 5, what: 'clock: take B is 0.12 s early; the clip\'s last frame (C8)' },
  { id: 'decoy', line: 'ctx:4', first: 0, last: 4, what: 'the first telling: never covered', noInsert: true },
]);

/** Lay lines one after another in a take: { words (file clock), index: { lineId: { first, last } (global word indexes) }, seconds }. */
function layTake(lines, { start, tail }) {
  const words = [];
  const index = {};
  let t = start;
  for (const line of lines) {
    const first = words.length;
    wordsOf(line.text).forEach((text, i) => words.push({ text, start: Math.round((t + i * PITCH) * 1000) / 1000, end: Math.round((t + i * PITCH + WORD_S) * 1000) / 1000 }));
    index[line.id] = { first, last: words.length - 1 };
    t = words.at(-1).end + GAP_S;
  }
  return { words, index, seconds: Math.round((words.at(-1).end + tail) * 1000) / 1000 };
}

/** The two takes' words and where each case's words are on the take FILE clock (the marker's time). */
export function layout() {
  const a = layTake(LINES.filter((l) => l.take === 'A'), { start: 0, tail: 0.9 });
  const b = layTake(LINES.filter((l) => l.take === 'B'), { start: 0.5, tail: 0.05 });
  const lay = { A: a, B: b };
  const windows = Object.fromEntries(CASES.map((c) => {
    const take = LINES.find((l) => l.id === c.line).take;
    const at = lay[take].index[c.line];
    const ws = lay[take].words;
    return [c.id, { take, from: ws[at.first + c.first].start, to: ws[at.first + c.last].end, firstWord: at.first + c.first, lastWord: at.first + c.last }];
  }));
  return { ...lay, windows };
}

// ---- writing: every artefact is written as `<name>.part` and renamed only after its check; an I/O error fails the run ----
export async function writeChecked(file, produce, check) {
  const part = `${file}.part`;
  await produce(part);
  const size = fs.statSync(part).size;
  if (!size) throw new Error(`${part} was written empty (kept for the lead)`);
  await check(part, size);
  fs.renameSync(part, file);
  return file;
}
export async function frameCount(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', '-f', 'mp4', file], { timeoutMs: 120_000 });
  return Number(stdout.trim());
}

// ---- the take picture ----
const bitOf = (k, offset) => `mod(floor((n+${offset})/${2 ** k}),2)`;
/** The filters that draw a frame's number (11 bits + parity) and the two reference bars, every band black or white. */
function codeFilters(offset) {
  const y0 = Math.round(H * REGION.code[0]);
  const h = Math.round(H * REGION.code[1]) - y0;
  const box = (s, color, enable) => `drawbox=x=${CODE_X0 + s * SLOT}:y=${y0}:w=${SLOT}:h=${h}:color=${color}:t=fill${enable ? `:enable='${enable}'` : ''}`;
  const bits = Array.from({ length: BITS }, (_, k) => k);
  const parity = `mod(${bits.map((k) => bitOf(k, offset)).join('+')},2)`;
  return [
    box(0, 'white'), box(1, 'black'),
    ...bits.flatMap((k) => [box(2 + k, 'black'), box(2 + k, 'white', bitOf(k, offset))]),
    box(2 + BITS, 'black'), box(2 + BITS, 'white', parity),
  ];
}
const hex = ([r, g, b]) => `0x${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
/** The marker band: black, and a case's colour on the frames [floor(from*FPS), ceil(to*FPS)): the frame during which the first word starts, a half-open end (the mapper's rule). */
function markerFilters(windows) {
  const y0 = Math.round(H * REGION.marker[0]);
  const h = Math.round(H * REGION.marker[1]) - y0;
  const box = (color, enable) => `drawbox=x=${CODE_X0}:y=${y0}:w=${SLOT * SLOTS}:h=${h}:color=${color}:t=fill${enable ? `:enable='${enable}'` : ''}`;
  return [box('black'), ...windows.map((w) => box(hex(MARKERS[w.id]), `between(n,${Math.floor(w.from * FPS + 1e-6)},${Math.ceil(w.to * FPS - 1e-6) - 1})`))];
}

/** A take file: the test picture, the number bands, the marker band, a 330 Hz tone exactly where each word is said. */
export async function takeFile(dir, name, { words, seconds, offset, windows }) {
  const file = path.join(dir, `${name}.mp4`);
  const on = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  const vf = [...codeFilters(offset), ...markerFilters(windows), 'format=yuv420p'].join(',');
  return writeChecked(file, (part) => ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${W}x${H}:rate=${FPS}:duration=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*330*t)*(${on})':s=48000:d=${seconds}`, '-vf', vf, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', '-f', 'mp4', part], { timeoutMs: 120_000 }),
    async (part) => {
      const n = await frameCount(part);
      if (Math.abs(n - Math.round(seconds * FPS)) > 1) throw new Error(`${name}: ${n} frames, expected about ${Math.round(seconds * FPS)}`);
    });
}

// ---- reading a video back ----
/** Decode a video to raw 180x320 RGB frames (written as .part, renamed after its size matches the frame count). */
export async function decode(file, dir, name) {
  const raw = path.join(dir, `${name}.raw`);
  const expected = await frameCount(file);
  await writeChecked(raw, (part) => ffmpeg(['-v', 'error', '-i', file, '-vf', `scale=${W}:${H}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', part], { timeoutMs: 300_000 }),
    (_part, size) => {
      if (size % FRAME_BYTES !== 0 || size / FRAME_BYTES !== expected) throw new Error(`${name}: ${size} bytes is ${size / FRAME_BYTES} frames, ffprobe says ${expected}`);
    });
  const buf = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  return { buf, count: buf.length / FRAME_BYTES };
}

const mean = (buf, k, [x0, x1], [y0, y1]) => {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.floor(y0 * H); y < Math.ceil(y1 * H); y += 1) {
    for (let x = Math.floor(x0 * W); x < Math.ceil(x1 * W); x += 1) {
      const o = k * FRAME_BYTES + (y * W + x) * 3;
      sum[0] += buf[o]; sum[1] += buf[o + 1]; sum[2] += buf[o + 2];
      n += 1;
    }
  }
  return sum.map((v) => v / n);
};
const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** One frame: { code (-1 when the bands cannot be read), ok (parity and contrast hold), marker (case id or null) }. */
export function readFrame(buf, k) {
  const slot = (s) => lum(mean(buf, k, [(CODE_X0 + s * SLOT + 2) / W, (CODE_X0 + s * SLOT + SLOT - 2) / W], CODE_READ));
  const white = slot(0);
  const black = slot(1);
  if (white - black < 100) return { code: -1, ok: false, marker: null };
  const threshold = (white + black) / 2;
  const bits = Array.from({ length: BITS + 1 }, (_, i) => (slot(2 + i) > threshold ? 1 : 0));
  const code = bits.slice(0, BITS).reduce((c, bit, i) => c + bit * 2 ** i, 0);
  const ok = bits.slice(0, BITS).reduce((a, b) => a + b, 0) % 2 === bits[BITS];
  const colour = mean(buf, k, [(CODE_X0 + SLOT) / W, (CODE_X0 + SLOT * (SLOTS - 1)) / W], MARKER_READ);
  const [id, d] = Object.entries(MARKERS).map(([key, c]) => [key, dist(colour, c)]).sort((a, b) => a[1] - b[1])[0];
  return { code, ok, marker: d < 90 ? id : null };
}
/** How much of the middle of the card box is the card colour (0-1) in frame k of a video as tall as the render. */
export function cardShare(buf, k, box) {
  const { x, y } = CARD_READ;
  const region = [[box.x0 + (box.x1 - box.x0) * x[0], box.x0 + (box.x1 - box.x0) * x[1]], [box.y0 + (box.y1 - box.y0) * y[0], box.y0 + (box.y1 - box.y0) * y[1]]];
  let hits = 0;
  let n = 0;
  for (let yy = Math.floor(region[1][0] * H); yy < Math.ceil(region[1][1] * H); yy += 1) {
    for (let xx = Math.floor(region[0][0] * W); xx < Math.ceil(region[0][1] * W); xx += 1) {
      const o = k * FRAME_BYTES + (yy * W + xx) * 3;
      if (dist([buf[o], buf[o + 1], buf[o + 2]], CARD_COLOR) < 40) hits += 1;
      n += 1;
    }
  }
  return hits / n;
}
/** Every frame of a decoded video: { code, ok, marker, card }. `box` (cardBox) is null for a clip that holds no card. */
export function readAll({ buf, count }, box = null) {
  return Array.from({ length: count }, (_, k) => ({ ...readFrame(buf, k), card: box ? cardShare(buf, k, box) : 0 }));
}
/** Runs [start, end) of the frames where `on(frame)`; one entry per unbroken run. */
export function runsWhere(frames, on) {
  return frames.reduce((runs, f, k) => {
    if (!on(f)) return runs;
    const last = runs.at(-1);
    return last && last[1] === k ? [...runs.slice(0, -1), [last[0], k + 1]] : [...runs, [k, k + 1]];
  }, []);
}
export const CARD_ON = 0.9; // a card is drawn in a frame when this share of the box middle has its colour

// ---- the video: two takes, a script, a plan with lines, a camera clip placeholder (the join makes the real one) ----
const addAsset = (db, contentId, { kind, file, name, sha, meta }) => {
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, kind, file, name, sha, contentId, nowIso(), JSON.stringify(meta));
  return id;
};
/** Settings of every trace render: the things that move the bands or paint over them are off (plan section 3). */
export function traceSettings({ cards = true } = {}) {
  const known = Object.hasOwn(defaultSettings().production, 'editorCards'); // false until S3 adds the switch
  return {
    production: { voice: { provider: 'upload' }, motion: 'none', autoZoom: false, autoPunchIn: false, coldOpen: 'off', finalQuality: 'fast', ...(known ? { editorCards: cards } : {}) },
    presenter: { jumpZoom: false },
    aiEdit: { engine: 'lines' },
    hardware: { x264Preset: 'ultrafast' },
  };
}
const packageOf = (settings, joinedId) => {
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = SCENES.map((id, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id, role: ['hook', 'context', 'cta'][i], narration: LINES.filter((l) => l.scene === id).map((l) => l.text).join(' '), claimIds: [] };
  });
  // Captions off: an explicit empty list of custom cues (the editor's own way to have none). Pop-ups: the scenes carry no beats.
  const pkg = { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0].text })), editSettings: { captions: { cues: [] } } };
  const withPlan = { ...pkg, takePlan: { madeAt: nowIso(), by: 'test', engine: 'lines', points: [] } };
  // focusY 0.6 keeps the face layout from shifting the picture, so the frame-code bands stay readable.
  return applyPresenter(withPlan, { mode: 'camera', assetId: joinedId, layout: 'face', background: 'original', focusY: 0.6 });
};

/** { db, settings, item, takes: { A, B } (asset ids), lay, rev }: the video with its plan lines written (the draft is at `rev`). */
export async function buildScenario({ dir, settingsPatch = traceSettings() }) {
  const lay = layout();
  const db = freshDb('insert-trace');
  const settings = settingsFor(db, settingsPatch);
  const item = createContentItem(db, { title: 'Insert trace', series: 'ai-in-30', pillar: 'news' });
  const windowsOf = (take) => Object.entries(lay.windows).filter(([, w]) => w.take === take).map(([id, w]) => ({ id, from: w.from, to: w.to }));
  const files = {
    A: await takeFile(dir, 'take-a', { words: lay.A.words, seconds: lay.A.seconds, offset: 0, windows: windowsOf('A') }),
    B: await takeFile(dir, 'take-b', { words: lay.B.words, seconds: lay.B.seconds, offset: TAKE_B_CODE_OFFSET, windows: windowsOf('B') }),
  };
  // Take A's transcript is on the file clock; take B's has no clock tag and runs TAKE_B_OFFSET early (the shift is takeLook.offset).
  const early = lay.B.words.map((w) => ({ ...w, start: Math.round((w.start - TAKE_B_OFFSET) * 1000) / 1000, end: Math.round((w.end - TAKE_B_OFFSET) * 1000) / 1000 }));
  const takes = {
    A: addAsset(db, item.id, { kind: 'take_video', file: files.A, name: 'take-A.mp4', sha: 'sha-trace-a', meta: { transcript: { source: 'test', method: 'asr', clock: 'file', words: lay.A.words }, takeLook: { seconds: lay.A.seconds, offset: 0, lufs: -20 } } }),
    B: addAsset(db, item.id, { kind: 'take_video', file: files.B, name: 'take-B.mp4', sha: 'sha-trace-b', meta: { transcript: { source: 'test', method: 'asr', words: early }, takeLook: { seconds: lay.B.seconds, offset: TAKE_B_OFFSET, lufs: -20 } } }),
  };
  const stand = path.join(dir, 'joined-stand-in.mp4');
  fs.writeFileSync(stand, 'joined');
  const joined = addAsset(db, item.id, { kind: 'presenter_video', file: stand, name: 'takes joined.mp4', sha: 'sha-trace-joined', meta: { joinedFrom: { engine: 'lines', tight: true } } });
  const plain = packageOf(settings, joined);
  addVersion(db, item.id, plain, { createdBy: 'test' });
  // The plan's lines come from the planner, as the app writes them (an insert needs kept lines, test/editor-window-fixture.js has none).
  const takeRows = Object.fromEntries(takesOf(db, item.id).map((t) => [t.id, t]));
  const { story } = await planStoryJoin({ db, settings, pkg: plain, takeRows, transcriptOf: savedTranscript });
  addVersion(db, item.id, { ...plain, takePlan: { ...plain.takePlan, lines: story.lines } }, { createdBy: 'test' });
  return { db, settings, item, takes, lay, files, rev: getEditorDraft(db, item.id).rev };
}

/** The `insert.set` command of a case: its words as the take's saved word indexes (see `layout().windows`). */
export const insertCommand = (s, c) => ({ type: 'insert.set', takeId: s.takes[s.lay.windows[c.id].take], fromWord: s.lay.windows[c.id].firstWord, toWord: s.lay.windows[c.id].lastWord, look: 'text', text: 'Card' });

/** The structure edits (before the join), each on its case's line; `pace.set` first. */
export function structureCommands(s) {
  const A = s.takes.A;
  const at = (lineId) => s.lay.A.index[lineId];
  const word = (lineId, i) => at(lineId).first + i;
  return [
    { type: 'pace.set', speed: 1.05 },
    { type: 'words.cut', takeId: A, ranges: [{ firstWord: word('hook:2', 0), lastWord: word('hook:2', 1) }], cut: true },
    { type: 'speed.range', takeId: A, firstWord: word('ctx:1', 0), lastWord: word('ctx:1', 9), speed: 1.25 },
    { type: 'speed.range', takeId: A, firstWord: word('ctx:2', 3), lastWord: word('ctx:2', 5), speed: 1.15 },
    { type: 'words.cut', takeId: A, ranges: [{ firstWord: word('ctx:3', 3), lastWord: word('ctx:3', 3) }], cut: true },
  ];
}

/** The geometry the mapper reads, from the planner (until S2 stores each part's kept-word core, a part counts whole: the padding rule is unit-tested in insert-spans.test.js): { edit, geometry: { segments, speed, shifts } } for the draft's package. */
export async function geometryOf(s, pkg) {
  const takeRows = Object.fromEntries(takesOf(s.db, s.item.id).map((t) => [t.id, t]));
  const { edit } = await planStoryJoin({ db: s.db, settings: s.settings, pkg, takeRows, transcriptOf: savedTranscript });
  const shifts = Object.fromEntries(await Promise.all(Object.values(takeRows).map(async (t) => [t.id, await transcriptShift(t, savedTranscript(t))])));
  return { edit, takeRows, geometry: { segments: edit.segments.map((g) => ({ wordsIn: g.in, wordsOut: g.out, ...g })), speed: edit.speed, shifts } };
}
