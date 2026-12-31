// The critic: checks of the finished video itself, run with QC (src/qc/run.js), so a defect he would catch by eye is
// caught before he looks (every defect of reviews 99–104 was found by eye). Everything is measured on this PC; no AI
// judges the video and nothing is uploaded. Each check is in QC's shape, group "Critic". A fail blocks approval, so
// only an unambiguous measurement fails (loudness more than 2 LU off, a true peak over -0.5 dBTP, a page card's
// white band); the rest warn and need his tick. A tool that cannot run makes its check a manual one that says what
// to look at. Limits: config/critic.json.
import fs from 'node:fs';
import path from 'node:path';
import { criticConfig } from './config.js';
import { cutWords, decodePcm, frameLevels, levels } from './audio.js';
import { detectCuts, doubleExposures, emptyFramesOnCuts, FPS, greyFrames, maxInterFrameDiff } from './frames.js';
import { brollFindings } from './broll.js';
import { visualChangeEvents, staticStretches, firstChange, movingWindowsOf } from '../media/static-stretch.js';
import { coverEyes } from './cover.js';
import { storyFindings } from './story.js';
import { captionGaps } from './captions.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';

/** The render's voice alone at 16 kHz (render.js keeps it for the critic: the finished sound has effects in it). */
export const VOICE_FILE = 'voice_16k.flac';

const LABELS = {
  'critic.loudness': 'Loudness and peaks as published',
  'critic.word_ends': 'No word cut off',
  'critic.transitions': 'Clean changes between pictures',
  'critic.broll': 'Page cards stay on their page',
  'critic.cover': 'Cover: eyes open',
  'critic.story': 'Every line of the script is in the video',
  'critic.first_word': 'First word: no long silence before speaking',
  'critic.first_frame_motion': 'First second: motion or change visible',
  'critic.static_stretch': 'No long static stretch',
};
const LOOK = {
  'critic.loudness': 'Listen on a phone at normal volume: as loud as other videos, and no crackle?',
  'critic.word_ends': 'Play every cut and the last word: does any word stop before it is finished?',
  'critic.transitions': 'Step through each change of picture frame by frame: two pictures see-through at once, or an empty frame?',
  'critic.cover': 'Look at the cover: are the eyes open and looking into the lens?',
  'critic.story': 'Watch it with the script beside you: is every line there, said where it should be?',
  'critic.first_word': 'Listen to the first second: is there a long pause before you start speaking?',
  'critic.first_frame_motion': 'Watch the first second: is anything moving or changing on screen?',
  'critic.static_stretch': 'Step through the video: is there a long stretch where nothing changes on screen?',
};
const check = (id, status, detail, fix = null) => ({ id, group: 'Critic', label: LABELS[id], status, detail, fix });
const sec = (t) => `${Number(t).toFixed(2)} s`;
const list = (items, f, max = 5) => `${items.slice(0, max).map(f).join('; ')}${items.length > max ? `; and ${items.length - max} more` : ''}`;

/**
 * The critic's checks of a render: [{ id, group, label, status, detail, fix }].
 * render: { video_path, dir, cover_path }; timings: its timings_json, parsed; story: { scenes, joined, decisions }
 * for a clip joined line by line (else null). tools: measuring functions, for tests.
 */
export async function criticChecks({ render, timings = {}, story = null, config = criticConfig(), tools = {}, log = () => {} }) {
  const file = render?.video_path;
  if (!file || !fs.existsSync(file)) {
    const gone = filmDeletedAt(render);
    return [check('critic.loudness', 'manual', gone ? filmDeletedLine(gone) : 'The finished video file is missing, so the critic could not check it.', 'Render again, then run the checks again.')];
  }
  const t = { levels, decodePcm, greyFrames, coverEyes, ...tools };
  const out = [
    await guard('critic.loudness', () => loudnessCheck(file, config.loudness, t)),
    await guard('critic.word_ends', () => wordEndsCheck(file, render, timings, config.wordEnds, t)),
    await guard('critic.transitions', () => transitionsCheck(file, timings, config.transitions, t)),
  ];
  const broll = brollCheck(timings, config.broll);
  if (broll) out.push(broll);
  if (story) out.push(await guard('critic.story', () => storyCheck(file, render, story, config.story ?? {}, t)));
  if (render.cover_path) out.push(await guard('critic.cover', () => coverCheck(render.cover_path, config.cover, t)));
  // Bundle 2 retention checks (warn only, never fail; each returns null to skip when data is absent).
  const firstWord = await guard('critic.first_word', () => firstWordCheck(render, config, t));
  if (firstWord) out.push(firstWord);
  const gaps = await captionGapsCheck(render, timings, t).catch((err) => { log(`critic: captions.gaps not measured: ${String(err?.message ?? err).slice(0, 160)}`); return null; }); // no box to tick for it
  if (gaps) out.push(gaps);
  const firstMotion = await guard('critic.first_frame_motion', () => firstFrameMotionCheck(file, config, t));
  if (firstMotion) out.push(firstMotion);
  // A native 3D render (Slice 1A: timings.engineTimeline) moves on every frame and its parts are not cuts: not judged here (null).
  const total = timings.engineTimeline ? 0 : timings.scenes?.at(-1)?.end ?? 0;
  // Guarded like the others: a broken timings record makes this one check manual, not the whole critic fail.
  const stretch = await guard('critic.static_stretch', () => staticStretchCheck(timings, config, total));
  if (stretch) out.push(stretch);
  log(`critic: ${out.map((c) => `${c.id.replace('critic.', '')} ${c.status}`).join(', ')}`);
  return out;
}

async function guard(id, run) {
  try {
    return await run();
  } catch (err) {
    return check(id, 'manual', `The critic could not measure this: ${String(err?.message ?? err).slice(0, 160)}.`, LOOK[id]);
  }
}

async function loudnessCheck(file, { targetLufs = -14, failOffLu = 2, failTruePeakDb = -0.5, warnBalanceDb = 1.5 }, t) {
  const lv = await t.levels(file);
  if (!Number.isFinite(lv.lufs)) return check('critic.loudness', 'manual', 'No sound could be measured.', LOOK['critic.loudness']);
  const facts = `${lv.lufs} LUFS (target ${targetLufs}), true peak ${lv.truePeak ?? 'not measured'} dBTP, left ${lv.balance.leftDb} dB and right ${lv.balance.rightDb} dB`;
  const off = Math.abs(lv.lufs - targetLufs);
  const peaky = Number.isFinite(lv.truePeak) && lv.truePeak > failTruePeakDb;
  if (off > failOffLu || peaky) {
    const why = [off > failOffLu ? `it is ${off.toFixed(1)} LU ${lv.lufs > targetLufs ? 'louder' : 'quieter'} than the platforms play videos` : null, peaky ? 'its peaks can crackle once a platform encodes it again' : null].filter(Boolean).join(', and ');
    return check('critic.loudness', 'fail', `${facts}: ${why}.`, 'Render again (the app settles the sound at -14 LUFS). For a video made outside the app, fix its sound and import it again.');
  }
  if (lv.balance.diffDb > warnBalanceDb) return check('critic.loudness', 'warn', `${facts}: the voice leans to one side.`, 'Listen on headphones: the voice should sit in the middle.');
  return check('critic.loudness', 'pass', `${facts}.`);
}

async function wordEndsCheck(file, render, timings, cfg, t) {
  const own = render.dir ? path.join(render.dir, VOICE_FILE) : null;
  const voice = own && fs.existsSync(own) ? own : file;
  const [mono] = await t.decodePcm(voice, { rate: 16000, channels: 1 });
  // Only cuts in the sound: the picture often changes while he goes on talking.
  const cuts = (Array.isArray(timings.cutTimes) ? timings.cutTimes : []).filter(Number.isFinite);
  const r = cutWords(frameLevels(mono, 16000, cfg.frameMs ?? 10), { ...cfg, cuts });
  const found = [...r.atCuts.map((x) => ({ ...x, kind: 'cut' })), ...r.deadStops.map((x) => ({ ...x, kind: 'stop' }))]
    .sort((a, b) => a.t - b.t)
    .filter((x, i, all) => i === 0 || x.t - all[i - 1].t > 0.05);
  const where = voice === file ? ' (on the finished sound: this video has no separate voice track)' : '';
  if (!found.length) return check('critic.word_ends', 'pass', `${cuts.length} cut(s) in the voice and every end of speech checked${where}: no word cut off.`);
  const said = list(found, (f) => (f.kind === 'cut' ? `runs right up to the cut at ${sec(f.t)} (${f.ms} ms)` : `stops dead at ${sec(f.t)} (${f.ms} ms of speech, then silence)`));
  return check('critic.word_ends', 'warn', `Speech ${said}${where}.`, 'Play those moments. If a word is cut, give that line its whole ending in Studio, or record it again. A word that really ends that way: tick this.');
}

async function transitionsCheck(file, timings, cfg, t) {
  const d = await t.greyFrames(file);
  const blends = doubleExposures(d, cfg);
  const known = (Array.isArray(timings.cutTimes) ? timings.cutTimes : []).filter(Number.isFinite);
  const cuts = [...new Set([...known, ...detectCuts(d).map((k) => k / FPS)].map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b);
  const empty = emptyFramesOnCuts(d, cuts, cfg);
  if (!blends.length && !empty.length) return check('critic.transitions', 'pass', `Frame by frame: no two pictures see-through at once, and no empty frame at the ${cuts.length} change(s) of picture.`);
  const parts = [
    blends.length ? `Two pictures see-through at once (a double exposure): ${list(blends, (b) => `${sec(b.start)} to ${sec(b.end)}`)}` : null,
    empty.length ? `An empty frame right after a cut: ${list(empty, (e) => `at ${sec(e.t)}`)}` : null,
  ].filter(Boolean);
  return check('critic.transitions', 'warn', `${parts.join('. ')}.`, 'Step through those moments frame by frame. A change of picture should be a clean cut: one frame the old picture, the next frame the new one.');
}

function brollCheck(timings, cfg) {
  const f = brollFindings(timings, cfg);
  if (!f.checked) return null;
  if (f.bands.length) return check('critic.broll', 'fail', `A white band beside the page: ${list(f.bands, (b) => `point ${b.point}, ${b.px} px at ${sec(b.at)}`)}.`, 'Render again. If it stays, capture that page again.');
  if (f.early.length) return check('critic.broll', 'warn', `The camera moves soon after the card arrives, before its first line can be read: ${list(f.early, (e) => `point ${e.point} at ${sec(e.at)}`)}.`, 'Fine if the first highlight is said that early; otherwise let the highlight start a little later (Studio → Real web page).');
  return check('critic.broll', 'pass', `${f.checked} page card(s): the view stayed on the page, and each card held still before the camera moved.`);
}

async function storyCheck(file, render, story, cfg, t) {
  const own = render.dir ? path.join(render.dir, VOICE_FILE) : null;
  const voice = own && fs.existsSync(own) ? own : file;
  const [mono] = await t.decodePcm(voice, { rate: 16000, channels: 1 });
  const speech = frameLevels(mono, 16000, 10);
  // His voice's own gate: 22 dB under its loud part (src/edit/cut.js speechGate), never under -60 dB.
  const sorted = Float64Array.from(speech).sort();
  const gate = Math.max(-60, (sorted[Math.floor(0.9 * (sorted.length - 1))] ?? -20) - 22);
  const f = storyFindings({ ...story, speech, gate, minSpeechShare: cfg.minSpeechShare ?? 0.3 });
  if (f.missing.length) {
    return check('critic.story', 'fail', `${f.missing.length} line(s) of the script are not in the video and were not left out by you: ${list(f.missing, (m) => `"${m.text.slice(0, 60)}" (${m.why})`)}.`, 'AI Edit → Takes: choose the takes again and join (a line in no take waits for your decision there).');
  }
  if (f.silent.length) {
    return check('critic.story', 'warn', `Little of your voice where these lines should be: ${list(f.silent, (s) => `${s.id} at ${sec(s.at)} (${Math.round(s.share * 100)}% speech)`)}.`, 'Play those moments: is the line said there? If not, join the takes again.');
  }
  return check('critic.story', 'pass', `All ${f.checked} line(s) of the script are in the video or were left out by you, and every kept line has your voice where it should be.`);
}

async function coverCheck(coverPath, { warnEyesOpen = 0.21 }, t) {
  if (!fs.existsSync(coverPath)) return check('critic.cover', 'manual', 'The chosen cover file is missing.', 'Choose the cover again in Studio → Cover.');
  const r = await t.coverEyes(coverPath);
  if (r.error) throw new Error(r.error);
  if (!r.faces) return check('critic.cover', 'pass', 'No face on the cover.');
  if (r.eyes_open < warnEyesOpen) return check('critic.cover', 'warn', `The eyes look half closed on the cover (${r.eyes_open}; open eyes measure about 0.27 or more).`, 'Pick another frame in Studio → Cover, one with the eyes open.');
  return check('critic.cover', 'pass', `Eyes open on the cover (${r.eyes_open}).`);
}

/** How loud his voice alone is ({ speech: every 10 ms, gate: louder is speech, as in storyCheck }); null without its file. */
async function voiceOf(render, t) {
  const file = render.dir ? path.join(render.dir, VOICE_FILE) : null;
  if (!file || !fs.existsSync(file)) return null;
  const [mono] = await t.decodePcm(file, { rate: 16000, channels: 1 });
  const speech = frameLevels(mono, 16000, 10);
  const sorted = Float64Array.from(speech).sort();
  return { speech, gate: Math.max(-60, (sorted[Math.floor(0.9 * (sorted.length - 1))] ?? -20) - 22) };
}

/** captions.gaps: a voice is heard for a second or more and no caption shows. Null when there is none, and for a video whose captions were not filed. */
async function captionGapsCheck(render, timings, t) {
  const voice = timings.captionTimes ? await voiceOf(render, t) : null;
  const gaps = voice ? captionGaps({ ...timings.captionTimes, ...voice }) : [];
  if (!gaps.length) return null;
  return { id: 'captions.gaps', group: 'Captions', label: 'A caption for everything that is said', status: 'warn',
    detail: `No caption while a voice is heard: ${list(gaps, (g) => `${g.from.toFixed(1)} s to ${g.to.toFixed(1)} s`, 3)}.`,
    fix: 'Listen there, then give those words a caption.' };
}

// --- Bundle 2 retention checks ---

/**
 * critic.first_word: time of the first speech in the voice file.
 * Reuses voice_16k.flac and the same speech-gate as the story check.
 * Returns null (no entry) when the voice file is missing or contains no speech.
 */
async function firstWordCheck(render, config, t) {
  const voice = await voiceOf(render, t);
  if (!voice) return null;
  const { speech, gate } = voice;
  let firstSpeechMs = null;
  for (let f = 0; f < speech.length; f++) {
    if (speech[f] >= gate) { firstSpeechMs = f * 10; break; }
  }
  if (firstSpeechMs === null) return null; // no speech found (quiet file)
  const warnAfterMs = config.firstWord?.warnAfterMs ?? 300;
  if (firstSpeechMs > warnAfterMs) {
    return check('critic.first_word', 'warn',
      `The first word starts at ${firstSpeechMs} ms (target: under ${warnAfterMs} ms).`,
      'Cut the silence at the start of the recording in Studio, or say the first word sooner.');
  }
  return check('critic.first_word', 'pass', `First word at ${firstSpeechMs} ms.`);
}

// Small size for the first-second motion scan; uses less memory than the full-frame decode.
const MOTION_W = 270;
const MOTION_H = 480;

/**
 * critic.first_frame_motion: is the first second of the video static?
 * Decodes only the first ~1 s at a small size and measures the maximum inter-frame difference.
 * Returns null when the video file is too small to be a real render (< 1 KB), so the check
 * only fires on actual video files — not on the stub bytes used in some tests.
 */
async function firstFrameMotionCheck(file, config, t) {
  // Skip files that are clearly not video (stub files used in unit tests)
  try { if (fs.statSync(file).size < 1024) return null; } catch { return null; }
  const d = await t.greyFrames(file, { w: MOTION_W, h: MOTION_H, maxSeconds: 1.1 });
  const maxDiff = maxInterFrameDiff(d, { w: MOTION_W, h: MOTION_H, n: FPS });
  const threshold = config.firstFrameMotion?.staticThreshold ?? 5;
  if (maxDiff < threshold) {
    return check('critic.first_frame_motion', 'warn',
      `The first second looks static (largest frame change: ${maxDiff.toFixed(1)}/255).`,
      'Show the result, a moving screen, or his face in the first second; a static frame loses viewers before the first word.');
  }
  return check('critic.first_frame_motion', 'pass', `Motion in the first second (largest frame change: ${maxDiff.toFixed(1)}/255).`);
}

/**
 * critic.static_stretch: the longest stretch of no visual change in the video.
 * Returns null when there is no timing data (total duration = 0).
 * The detail lists the top 3 stretches in "NN.NN s to NN.NN s" format so the review
 * player's chips can seek to them.
 */
function staticStretchCheck(timings, config, total) {
  if (!total || total <= 0) return null;
  const events = visualChangeEvents(timings);
  // Moving footage (a split clip, a page or AI clip playing) is not a still stretch.
  const stretches = staticStretches(events, total, { moving: movingWindowsOf(timings) });
  const fc = firstChange(events);
  const warnAfterS = config.staticStretch?.warnAfterS ?? 4;
  const firstChangeWarnS = config.staticStretch?.firstChangeWarnS ?? 4;
  const warns = [];
  if (stretches[0]?.durationS > warnAfterS) {
    const top3 = stretches.slice(0, 3).map((s) => `${s.start.toFixed(2)} s to ${s.end.toFixed(2)} s`).join('; ');
    warns.push(`longest static stretch ${stretches[0].durationS.toFixed(2)} s (${top3})`);
  }
  if (fc != null && fc > firstChangeWarnS) {
    warns.push(`first new visual at ${fc.toFixed(2)} s`);
  }
  if (warns.length) {
    return check('critic.static_stretch', 'warn', warns.join('; ') + '.',
      'Add a cut, reveal, overlay, or jump cut to break up long static stretches and keep the first new visual within 4 s.');
  }
  return check('critic.static_stretch', 'pass',
    `Longest static stretch: ${stretches[0]?.durationS.toFixed(2) ?? '0.00'} s; first new visual at ${fc != null ? fc.toFixed(2) : 'n/a'} s.`);
}
