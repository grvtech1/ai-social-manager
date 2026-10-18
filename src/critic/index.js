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
import { detectCuts, doubleExposures, emptyFramesOnCuts, FPS, greyFrames } from './frames.js';
import { brollFindings } from './broll.js';
import { coverEyes } from './cover.js';
import { storyFindings } from './story.js';

/** The render's voice alone at 16 kHz (render.js keeps it for the critic: the finished sound has effects in it). */
export const VOICE_FILE = 'voice_16k.flac';

const LABELS = {
  'critic.loudness': 'Loudness and peaks as published',
  'critic.word_ends': 'No word cut off',
  'critic.transitions': 'Clean changes between pictures',
  'critic.broll': 'Page cards stay on their page',
  'critic.cover': 'Cover: eyes open',
  'critic.story': 'Every line of the script is in the video',
};
const LOOK = {
  'critic.loudness': 'Listen on a phone at normal volume: as loud as other videos, and no crackle?',
  'critic.word_ends': 'Play every cut and the last word: does any word stop before it is finished?',
  'critic.transitions': 'Step through each change of picture frame by frame: two pictures see-through at once, or an empty frame?',
  'critic.cover': 'Look at the cover: are the eyes open and looking into the lens?',
  'critic.story': 'Watch it with the script beside you: is every line there, said where it should be?',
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
  if (!file || !fs.existsSync(file)) return [check('critic.loudness', 'manual', 'The finished video file is missing, so the critic could not check it.', 'Render again, then run the checks again.')];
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
    empty.length ? `An empty frame right after a cut: ${list(empty, (e) => sec(e.t))}` : null,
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
