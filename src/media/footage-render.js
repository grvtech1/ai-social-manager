// The effects render host: the parts of planFootage, drawn frame by frame in the app's private browser, each into a video
// file with exactly part.frames frames. FFmpeg only reads and writes frames. One browser serves all the parts of one call
// (closing it takes seconds). An effect never stops a video: what cannot be drawn comes back as a sentence; only a cancel
// is thrown.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probe } from './ffmpeg.js';
import { memoryFree } from './memory.js';
import { openDrawing, BROWSER_GONE } from './footage-render-browser.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';
import { covers, sourceFrame } from '../footage-fx/frames.js';
import { frameReader, partWriter, stillPicture } from './footage-render-frames.js';
import { partKey } from './footage-render-keep.js';
import { onSharpest } from './footage-still.js';

// Free commit memory before the drawing browser is opened. Measured 26 Dec 2026 on a 14 s sample at 1080 x 1920 (page
// close-up, two marker lines, two zooms, a whip), the browser processes read once a second: at most 788 MB committed.
// About 500 MB more for the two FFmpeg processes that read and write its frames.
const NEED_MB = 1300;
const SOFTWARE_MOMENTS = 12;
const ATTEMPTS = 2;
const NOT_READY = 'A picture this effect needs is not ready.';
const NO_CUT_OUT = 'You could not be cut out of the picture for this effect. Make the video again.';
const NOT_ONE_SIZE = 'The pictures of this effect are not the same size.';
const STILLS = new Set(['page', 'him']); // inputs that are not a video of their own
export const LOW_MEMORY = 'The laptop had too little free memory for the effects. Close other programs and make the video again.';
const STAMP_FONT = fileURLToPath(new URL('../../assets/fonts/Inter_800ExtraBold.ttf', import.meta.url));

const plain = (reason, detail = reason) => Object.assign(new Error(detail), { reason });

/** The sentence for what went wrong, and whether one more try may help. */
function judge(error) {
  if (error.lost) return { retry: true, reason: 'The graphics chip stopped while it drew the effect.' };
  if (BROWSER_GONE.includes(error.code)) return { retry: true, reason: 'The browser that draws the effects closed.' };
  if (error.code === 'missing_requirement') return { retry: false, reason: 'There is no browser on this computer to draw the effects.' };
  return { retry: false, reason: error.reason ?? 'The effect could not be drawn.' };
}

/** The video frames he is cut out of for a part: every one its own picture shows, or the one it stands still on. */
const himFrames = ({ inputs: { a, him } }) => (him.frames === 'part' ? { first: a.first, count: a.count } : { first: him.frames[0], count: 1 });

/** The part without what goes behind him: whatever else it does is still drawn when he cannot be cut out. */
export function withoutHim(part) {
  const { behind, print: _print, ...scene } = part.scene;
  const { him: _him, page, ...inputs } = part.inputs; // a page on the wall is the only page such a part asks for
  const { cardOf: _cardOf, behindId: _behindId, ...rest } = part;
  return { ...rest, inputs: page && behind?.kind !== 'sheet' ? { ...inputs, page } : inputs, scene, sounds: part.sounds.filter((s) => !s.behind) };
}

/**
 * Cuts him out for every part that puts something behind him, before a browser is open: the two never need their memory
 * at the same time. `files.him({ part, first, count, signal })` -> { at(n): his cut-out in frame n, 0 to 255 a pixel, wall:
 * the empty wall as RGBA, width, height } or { failed: a sentence, lowMemory? }. Too little memory is waited for once: the
 * other parts that need him get the same answer, the parts without him are drawn.
 */
async function cutOuts(parts, files, { signal, stopIfAsked, log }) {
  const made = new Map();
  let low = null;
  for (const part of parts.filter((p) => p.inputs.him)) {
    stopIfAsked();
    const him = low ?? await Promise.resolve(files.him?.({ part, ...himFrames(part), signal }) ?? { failed: NOT_READY }).catch((error) => {
      stopIfAsked();
      log(`cut-out for effect ${part.id}: ${error.message}`, null, 'warn');
      return { failed: NO_CUT_OUT };
    });
    if (him.lowMemory) low = him;
    made.set(part, him);
  }
  return made;
}

const partName = (part, software) => `fx-${part.hook}-${part.startFrame}-${software ? 'sw' : 'gpu'}.mp4`;

/** Where the time of one drawn part went, for the render's log: milliseconds a picture. */
function timesOf(part, { totalMs, decodeMs, inMs, drawMs, outMs }) {
  const each = (ms) => Math.round(ms / part.frames);
  return `effect ${part.id}: ${part.frames} pictures drawn in ${(totalMs / 1000).toFixed(1)}s (ms each: ${each(totalMs)} in all, ${each(decodeMs)} waiting for the video, ${each(inMs)} in, ${each(drawMs)} draw, ${each(outMs)} out)`;
}

/** What a part needs beside video: the page picture it names, and the lettering of a stamp or a number tag. */
export async function extrasOf(part, files) {
  const file = part.inputs.page ? files.pages?.[part.inputs.page.ref] : null;
  if (part.inputs.page && !file) throw plain(NOT_READY, 'no page picture');
  const sheet = file ? await stillPicture(file).catch(() => { throw plain(NOT_READY, 'the page picture cannot be read'); }) : null;
  return { sheet, font: part.scene.stamps || part.scene.tags || part.scene.behind?.letters ? fs.readFileSync(STAMP_FONT) : null };
}

/** The video inputs of a part with their files, and the size they share. `files` goes by role: { presenter, joined, pages }. */
async function inputsOf(part, files) {
  const inputs = Object.entries(part.inputs).filter(([key]) => !STILLS.has(key)).map(([key, { role, first, count }]) => ({ key, file: files[role], first, count }));
  if (inputs.some((i) => !i.file)) throw plain(NOT_READY, `no file for ${inputs.filter((i) => !i.file).map((i) => i.key).join(' and ')}`);
  const sizes = [];
  for (const { key, file } of inputs) {
    const stream = await probe(file).then((p) => p.streams.find((s) => s.codec_type === 'video'), () => null);
    if (!stream) throw plain(NOT_READY, `input ${key} cannot be read`);
    sizes.push({ width: stream.width, height: stream.height });
  }
  if (sizes.some((s) => s.width !== sizes[0].width || s.height !== sizes[0].height)) throw plain(NOT_ONE_SIZE);
  return { inputs, size: sizes[0] };
}

/**
 * The video frames part frame k needs, read forwards; of each input the last two are held. A page that covers k needs
 * none, so a reader starts at the first picture that is needed, and again after the page.
 */
async function framesFor({ part, held, size }, k) {
  const wants = {};
  if (covers(part.scene, k)) return wants;
  for (const input of held) {
    const n = sourceFrame(part, input.key, k);
    if (!input.reader || n > input.now.n + 1) {
      await input.reader?.stop();
      input.reader = frameReader(input.file, { first: n, count: input.first + input.count - n, ...size });
      input.now = { n: n - 1 };
    }
    if (n > input.now.n) {
      const frame = await input.reader.next();
      if (!frame) throw plain('The video is shorter than this effect needs.');
      [input.before, input.now] = [input.now, { n, frame }];
    }
    wants[input.key] = n;
  }
  return wants;
}

const inHand = (held, key, n) => {
  const input = held.find((i) => i.key === key);
  return [input?.now, input?.before].find((f) => f?.n === n)?.frame;
};

/** Draws every frame of one part on the open browser. Its readers and writer are gone when it returns. */
async function drawFrames({ bench, part, inputs, sheet, font, him, dir, attempt, signal, stopIfAsked, onProgress, beforeFrame }) {
  const began = performance.now();
  const { page, size } = bench;
  const timing = { decodeMs: 0, inMs: 0, drawMs: 0, outMs: 0, moments: 0 };
  const held = inputs.map((input) => ({ ...input, reader: null, now: null, before: null }));
  const file = path.join(dir, partName(part, page.software));
  const job = { awaited: 0, handed: 0, problem: null, writer: null };
  let ahead = null; // the pictures of the next part frame, read while this one is drawn
  let done = false;
  const halt = () => { page.browser.close(); held.forEach((i) => i.reader?.stop()); job.writer?.stop(); };
  signal?.addEventListener('abort', halt, { once: true });
  try {
    job.writer = partWriter(file, size);
    const write = async (k, body) => {
      if (k !== job.handed) throw new Error(`picture ${k} came when ${job.handed} was due`);
      job.handed += 1;
      await job.writer.write(body);
    };
    bench.job = {
      input: (key, n) => (key === 'him' ? him?.at(n) : { page: sheet?.data, font, wall: him?.wall }[key] ?? inHand(held, key, n)) ?? null,
      output: (k, body) => write(k, body).catch((error) => { job.problem = error; throw error; }),
      expected: () => job.awaited,
    };
    const check = (said) => { if (said.error) throw job.problem ?? Object.assign(new Error(said.error), { lost: said.lost }); };
    // a read that fails is told when its picture is due, not while the one before is drawn
    const read = (k) => framesFor({ part, held, size }, k).then((wants) => ({ wants }), (error) => ({ error }));
    const extras = { ...(sheet ? { page: { width: sheet.width, height: sheet.height } } : {}), ...(font ? { font: true } : {}), ...(him ? { wall: true } : {}) };
    await page.js(`host.load(${JSON.stringify(part)}, ${JSON.stringify(extras)})`);
    const moments = page.software ? Math.min(part.moments, SOFTWARE_MOMENTS) : part.moments;

    ahead = read(0);
    for (let k = 0; k < part.frames; k += 1) {
      stopIfAsked();
      const t = performance.now();
      const { wants, error } = await ahead;
      if (error) throw error;
      if (him && !covers(part.scene, k)) wants.him = part.inputs.him.frames === 'part' ? wants.a : part.inputs.him.frames[0];
      timing.decodeMs += performance.now() - t; // only what was waited for
      await beforeFrame?.({ part, k, attempt, wants, js: page.js, browser: page.browser });
      stopIfAsked();
      job.awaited = k;
      const drawing = page.js(`host.frame(${k}, ${JSON.stringify(wants)}, ${moments})`);
      if (k + 1 < part.frames) ahead = read(k + 1);
      const made = await drawing;
      check(made);
      for (const name of ['inMs', 'drawMs', 'outMs']) timing[name] += made[name];
      timing.moments = Math.max(timing.moments, made.moments);
      onProgress({ part, frame: k + 1, frames: part.frames });
    }
    check(await page.js('host.flush()')); // the last picture is there before the writer is closed
    await job.writer.end();
    const written = Number((await probe(file)).streams[0].nb_frames);
    if (written !== part.frames) throw new Error(`the part has ${written} frames, not ${part.frames}`);
    done = true;
    return { file, software: page.software, frames: written, timing: { ...timing, totalMs: performance.now() - began } };
  } finally {
    bench.job = null;
    signal?.removeEventListener('abort', halt);
    await ahead; // a read on its way ends first, so no reader starts after they are stopped
    await Promise.all([...held.map((i) => i.reader?.stop()), job.writer?.stop()]);
    if (!done) fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function renderNow({ parts, files, dir, signal = jobSignal(), onProgress = () => {}, log = () => {}, forceSoftware = false,
  beforeFrame = null, launch, freeMb, memoryWaitMs, memoryPollMs, stage = null }) {
  const stopIfAsked = () => { signal?.throwIfAborted(); assertJobActive(); };
  let bench = null;
  const drop = async () => { const open = bench; bench = null; await open?.close(); };

  let lowMemory = false; // waited for once: the parts after it are not tried
  let hims = new Map();
  const renderOne = async (part) => {
    const fail = (reason, detail, attempts) => {
      log(`effect ${part.id} is not drawn: ${detail}`, null, 'warn');
      return { failed: reason, attempts };
    };
    if (lowMemory) return { failed: LOW_MEMORY, attempts: 0, lowMemory };
    const him = hims.get(part) ?? null;
    if (him?.failed) {
      const of = part.behindId;
      if (!of || part.id === of) return fail(him.failed, 'he is not cut out', 0); // there is nothing else to draw
      log(`effect ${of} is not drawn: he is not cut out`, null, 'warn');
      const bare = withoutHim(part);
      const made = await renderOne(bare);
      return made.failed ? made : { ...made, without: { id: of, message: him.failed }, sounds: bare.sounds };
    }
    for (let attempt = 1; ; attempt += 1) {
      stopIfAsked();
      try {
        if (!bench && !(await memoryFree(NEED_MB, { freeMb, waitMs: memoryWaitMs, pollMs: memoryPollMs, signal }))) {
          lowMemory = true;
          return { ...fail(LOW_MEMORY, 'memory stayed low', attempt - 1), lowMemory };
        }
        const { inputs, size } = await inputsOf(part, files);
        const extras = await extrasOf(part, files);
        if (him && (him.width !== size.width || him.height !== size.height)) throw plain(NOT_ONE_SIZE);
        if (bench && (bench.size.width !== size.width || bench.size.height !== size.height)) await drop();
        if (!bench) {
          bench = await openDrawing({ size, forceSoftware, launch });
        }
        const drawn = await drawFrames({ bench, part, inputs, ...extras, him, dir, attempt, signal, stopIfAsked, onProgress, beforeFrame });
        log(timesOf(part, drawn.timing));
        return { ...drawn, attempts: attempt };
      } catch (error) {
        await drop(); // whatever state the browser is in, the next try or part starts a new one
        stopIfAsked();
        const { retry, reason } = judge(error);
        if (!retry || attempt >= ATTEMPTS) return fail(reason, error.message, attempt);
        log(`effect ${part.id}: ${reason} Trying once more.`, null, 'warn');
      }
    }
  };

  // A part drawn before comes from the store of the render stages. The store keeps only a file at the name it was asked
  // for: a failure, a part without him, and a part the processor drew though the chip was asked for all stay out.
  const software = Boolean(forceSoftware);
  const keptOrDrawn = async (part) => {
    const him = hims.get(part) ?? null;
    if (!stage || him?.failed) return renderOne(part);
    stopIfAsked();
    let key;
    try {
      key = await partKey({ part, ...(await inputsOf(part, files)), files, him, software, font: STAMP_FONT });
    } catch (error) {
      stopIfAsked();
      log(`effect ${part.id}: it cannot be looked up among the parts drawn before (${String(error.message).slice(0, 120)})`, null, 'warn');
      return renderOne(part);
    }
    let made = null;
    const file = await stage('effect pictures', key, async () => {
      made = await renderOne(part);
      return made.file ?? '';
    }, partName(part, software));
    if (made) return made;
    const frames = await probe(file).then((p) => Number(p.streams[0].nb_frames), () => 0);
    return frames === part.frames ? { file, software, frames, attempts: 0, kept: true } : renderOne(part);
  };

  const results = [];
  try {
    const chosen = []; // a print stops on the sharpest frame near its word: chosen before he is cut out of it
    for (const part of parts) chosen.push(await onSharpest(part, files.presenter, { stopIfAsked, log }));
    hims = await cutOuts(chosen, files, { signal, stopIfAsked, log });
    for (const part of chosen) results.push(await keptOrDrawn(part));
    return results;
  } catch (error) {
    for (const made of results) if (made.file) fs.rmSync(made.file, { force: true });
    throw error;
  } finally {
    await drop();
  }
}

let queue = Promise.resolve(); // one effects render at a time

/**
 * parts: parts of planFootage. files: the video of each role, { presenter, joined }, frame 0 of a file being frame 0 of
 * the video; pages: the page pictures by name; him: who cuts him out (see cutOuts). dir: where the part files go.
 * onProgress({ part, frame, frames }). forceSoftware: no graphics chip.
 * stage(name, inputs, make, fileName): the store of the render stages (render.js), which keeps a drawn part by inputs.
 * -> per part { file, software, frames, attempts, timing } | { file, software, frames, attempts: 0, kept: true } |
 * { failed: 'one sentence', attempts }. Throws only when cancelled. The rest of the options (beforeFrame, launch, freeMb, memoryWaitMs, memoryPollMs) are for tests.
 */
export function renderFootageParts(job) {
  const run = queue.then(() => renderNow(job));
  queue = run.catch(() => {});
  return run;
}

/** One part: see renderFootageParts. */
export const renderFootagePart = async ({ part, ...job }) => (await renderFootageParts({ parts: [part], ...job }))[0];
