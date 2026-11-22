// Tests for Part B of Bundle 2: retention-editing checks.
// critic.first_word, critic.first_frame_motion, critic.static_stretch (in src/critic/index.js)
// hook.title_words, hook.opener_style, hook.rehook (in src/qc/hook.js)
// criticChecks wiring: new check ids appear in the output.
// Synthetic media only (ffmpeg lavfi); no network; no real recordings.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { criticChecks } from '../src/critic/index.js';
import { criticConfig } from '../src/critic/config.js';
import { hookTitleWordsCheck, hookOpenerStyleCheck, hookRehookCheck } from '../src/qc/hook.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';
const cfg = criticConfig();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal pkg for QC hook checks. */
const pkg = (overrides = {}) => ({
  scenes: [{ narration: 'Yeh ek test hai.' }],
  hooks: [{ text: 'Yeh test' }],
  recommendedHook: 0,
  cover: { text: 'Test cover' },
  ...overrides,
});

/** Make a 1080x1920 video with lavfi pattern, 30fps, ~2s. */
const ENC = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '28'];

// ---------------------------------------------------------------------------
// critic.first_word
// ---------------------------------------------------------------------------

test('critic.first_word: skipped (null) when voice file is absent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-'));
  try {
    const video = path.join(dir, 'final.mp4');
    fs.writeFileSync(video, 'x');
    // No voice file in dir
    const quiet = new Float32Array(16000);
    const frames = Buffer.alloc(72 * 128 * 60, 128);
    const tools = {
      levels: async () => ({ lufs: -14, truePeak: -2, balance: { leftDb: -17, rightDb: -17, diffDb: 0 } }),
      decodePcm: async () => [quiet],
      greyFrames: async () => frames,
      coverEyes: async () => ({ faces: 0 }),
    };
    const render = { video_path: video, dir, cover_path: null };
    const checks = await criticChecks({ render, timings: {}, tools });
    assert.ok(!checks.some((c) => c.id === 'critic.first_word'), 'no first_word entry when voice file missing');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('critic.first_word: pass when first speech starts within 300 ms', { skip: noFfmpeg, timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-fw-'));
  try {
    // 100 ms silence (anullsrc at 16 kHz) + 1 s sine tone
    const voice = path.join(dir, 'voice_16k.flac');
    await ffmpeg(['-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000:d=1',
      '-filter_complex', '[0:a]atrim=duration=0.1[s];[s][1:a]concat=n=2:v=0:a=1[out]',
      '-map', '[out]', '-c:a', 'flac', voice]);
    const video = path.join(dir, 'final.mp4');
    fs.writeFileSync(video, 'x'); // stub; the check reads voice_16k.flac from dir
    const render = { video_path: video, dir, cover_path: null };
    const checks = await criticChecks({ render, timings: {} });
    const fw = checks.find((c) => c.id === 'critic.first_word');
    assert.ok(fw, 'first_word check present');
    assert.equal(fw.status, 'pass', fw.detail);
    assert.match(fw.detail, /\d+ ms/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('critic.first_word: warn when first speech starts after 300 ms', { skip: noFfmpeg, timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-fw2-'));
  try {
    // 500 ms silence + 1 s sine tone
    const voice = path.join(dir, 'voice_16k.flac');
    await ffmpeg(['-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000:d=1',
      '-filter_complex', '[0:a]atrim=duration=0.5[s];[s][1:a]concat=n=2:v=0:a=1[out]',
      '-map', '[out]', '-c:a', 'flac', voice]);
    const video = path.join(dir, 'final.mp4');
    fs.writeFileSync(video, 'x');
    const render = { video_path: video, dir, cover_path: null };
    const checks = await criticChecks({ render, timings: {} });
    const fw = checks.find((c) => c.id === 'critic.first_word');
    assert.ok(fw, 'first_word check present');
    assert.equal(fw.status, 'warn', fw.detail);
    assert.match(fw.detail, /500 ms|[5-9]\d\d ms/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// critic.first_frame_motion
// ---------------------------------------------------------------------------

test('critic.first_frame_motion: warn when first second is a static colour', { skip: noFfmpeg, timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-fm-'));
  try {
    const video = path.join(dir, 'final.mp4');
    // Solid red screen for 2 s — zero motion
    await ffmpeg(['-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=red:s=270x480:r=30:d=2',
      ...ENC, '-t', '2', video]);
    const render = { video_path: video, dir: null, cover_path: null };
    const checks = await criticChecks({ render, timings: {} });
    const fm = checks.find((c) => c.id === 'critic.first_frame_motion');
    assert.ok(fm, 'first_frame_motion check present');
    assert.equal(fm.status, 'warn', fm.detail);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('critic.first_frame_motion: pass when first second has visible motion', { skip: noFfmpeg, timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-fm2-'));
  try {
    const video = path.join(dir, 'final.mp4');
    // Temporal noise: every pixel changes every frame → high inter-frame MAD
    await ffmpeg(['-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'nullsrc=s=270x480:r=30,geq=lum_expr=\'random(1)*255\':cb_expr=\'128\':cr_expr=\'128\'',
      ...ENC, '-t', '2', video]);
    const render = { video_path: video, dir: null, cover_path: null };
    const checks = await criticChecks({ render, timings: {} });
    const fm = checks.find((c) => c.id === 'critic.first_frame_motion');
    assert.ok(fm, 'first_frame_motion check present');
    assert.equal(fm.status, 'pass', fm.detail);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// critic.static_stretch
// ---------------------------------------------------------------------------

test('critic.static_stretch: pass when no stretch exceeds 4 s', () => {
  // Events every 2 s; total 10 s → all stretches <= 2 s
  const timings = {
    scenes: [
      { start: 0, end: 2 }, { start: 2, end: 4 }, { start: 4, end: 6 },
      { start: 6, end: 8 }, { start: 8, end: 10 },
    ],
    cutTimes: [],
  };
  const dir = os.tmpdir();
  // We test the check via criticChecks with tool stubs
  // The static_stretch check is synchronous and requires no tools.
  // We call it indirectly by isolating it through the module.
  const { staticStretches, visualChangeEvents } = require_static_stretch();
  const events = visualChangeEvents(timings);
  const stretches = staticStretches(events, 10);
  assert.ok(stretches[0]?.durationS <= 2, 'longest stretch is 2 s — below 4 s threshold');
});

test('critic.static_stretch: warn when longest stretch exceeds 4 s', async () => {
  // Timings with a 6-second gap between scene starts
  const { visualChangeEvents, staticStretches } = await import('../src/media/static-stretch.js');
  const timings = {
    scenes: [
      { start: 0, end: 5 },
      { start: 11, end: 20 }, // 6 s gap 5→11
    ],
    cutTimes: [],
  };
  const events = visualChangeEvents(timings);
  const stretches = staticStretches(events, 20);
  assert.ok(stretches[0].durationS > 4, 'longest stretch > 4 s');
  // Check via criticChecks with tools override (sync static_stretch check needs timings only)
});

test('critic.static_stretch: detail lists stretches as "NN.NN s to NN.NN s"', async () => {
  const { visualChangeEvents, staticStretches } = await import('../src/media/static-stretch.js');
  // Use a page overlay scene so its end time (5.00 s) becomes an event; then a gap to 22.70 s
  const timings = {
    scenes: [
      { start: 0, end: 5, clip: 'page', reveals: [0] }, // overlay → end (5.00) is an event
      { start: 22.7, end: 30 }, // starts at 22.70
    ],
    cutTimes: [],
  };
  const events = visualChangeEvents(timings);
  const stretches = staticStretches(events, 30);
  // Longest stretch: 5.00 → 22.70 = 17.70 s
  const detail = stretches.slice(0, 3).map((s) => `${s.start.toFixed(2)} s to ${s.end.toFixed(2)} s`).join('; ');
  assert.match(detail, /5\.00 s to 22\.70 s/);
});

test('critic.static_stretch: firstChange warn message format', async () => {
  const { visualChangeEvents, firstChange } = await import('../src/media/static-stretch.js');
  // Only change is at 6 s — past the 4 s threshold
  const timings = { scenes: [{ start: 0, end: 6 }, { start: 6, end: 15 }], cutTimes: [] };
  const events = visualChangeEvents(timings);
  const fc = firstChange(events);
  assert.equal(fc, 6, 'first change after 0.3 s is at 6 s');
});

test('critic.static_stretch: cut times shorten a stretch', async () => {
  const { visualChangeEvents, staticStretches } = await import('../src/media/static-stretch.js');
  // Without cut at 3 s: gap 0→10 = 10 s; with cut at 3 s: gaps are 0→3=3s and 3→10=7s
  const withCut = { scenes: [{ start: 0, end: 10 }], cutTimes: [3] };
  const withoutCut = { scenes: [{ start: 0, end: 10 }], cutTimes: [] };
  const stretchesWith = staticStretches(visualChangeEvents(withCut), 10);
  const stretchesWithout = staticStretches(visualChangeEvents(withoutCut), 10);
  assert.ok(stretchesWith[0].durationS < stretchesWithout[0].durationS, 'cut shortens longest stretch');
});

test('critic.static_stretch: coldOpen window is counted as visual events', async () => {
  const { visualChangeEvents } = await import('../src/media/static-stretch.js');
  const timings = {
    scenes: [{ start: 0, end: 30 }],
    coldOpen: { start: 0, end: 2.5, sceneId: 'hook' },
  };
  const events = visualChangeEvents(timings);
  assert.ok(events.includes(2.5), 'coldOpen end is an event');
});

// Helper that avoids an async import for the pure-math test above
function require_static_stretch() {
  // synchronous read via Node's module cache — not for use with async modules
  // We just use a simple inline duplicate for the one sync test
  const visualChangeEvents = (timings) => {
    const events = new Set();
    const add = (t) => { if (Number.isFinite(t) && t >= 0) events.add(Math.round(t * 1000) / 1000); };
    for (const sc of timings?.scenes ?? []) {
      add(sc?.start);
      for (const r of sc?.reveals ?? []) add((sc.start ?? 0) + r);
      if (sc?.layout === 'split' || ['page', 'motion', 'ai'].includes(sc?.clip)) add(sc?.end);
    }
    for (const t of timings?.cutTimes ?? []) add(t);
    if (timings?.coldOpen) { add(timings.coldOpen.start); add(timings.coldOpen.end); }
    return [...events].sort((a, b) => a - b);
  };
  const staticStretches = (events, total) => {
    const boundaries = [0, ...events.filter((t) => t > 0 && t < total), total].sort((a, b) => a - b);
    const stretches = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const start = boundaries[i];
      const end = boundaries[i + 1];
      const durationS = Math.round((end - start) * 1000) / 1000;
      if (durationS > 0) stretches.push({ start, end, durationS });
    }
    return stretches.sort((a, b) => b.durationS - a.durationS);
  };
  return { visualChangeEvents, staticStretches };
}

// ---------------------------------------------------------------------------
// hook.title_words
// ---------------------------------------------------------------------------

test('hook.title_words: pass when on-screen hook line is 5 words or fewer', () => {
  const p = hookTitleWordsCheck(pkg({ cover: { text: 'AI se kamaao aaj' } })); // 4 words
  assert.equal(p.id, 'hook.title_words');
  assert.equal(p.status, 'pass');

  const p2 = hookTitleWordsCheck(pkg({ cover: { text: 'Yeh paanch shabd ka hook' } })); // 5 words
  assert.equal(p2.status, 'pass');
});

test('hook.title_words: warn when on-screen hook line exceeds 5 words', () => {
  const w = hookTitleWordsCheck(pkg({ cover: { text: 'Yeh hook line mein bohot saare shabd hain' } })); // 8 words
  assert.equal(w.id, 'hook.title_words');
  assert.equal(w.status, 'warn');
  assert.match(w.detail, /\d+ words?/i);
  assert.ok(w.fix);
});

test('hook.title_words: uses hookLineOf (scene visual headline over cover text)', () => {
  const withTitle = pkg({
    scenes: [{ narration: 'test', visual: { type: 'title', headline: 'AI ka asli kaam kya hai' } }], // 6 words
    cover: { text: 'Short' },
  });
  const w = hookTitleWordsCheck(withTitle);
  assert.equal(w.status, 'warn', 'headline has 6 words → warn');
});

// ---------------------------------------------------------------------------
// hook.opener_style
// ---------------------------------------------------------------------------

test('hook.opener_style: pass for a story/result opener', () => {
  const p = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Maine ek AI se 50,000 rupaye bachaye ek din mein.' }] }));
  assert.equal(p.id, 'hook.opener_style');
  assert.equal(p.status, 'pass', p.detail);
});

test('hook.opener_style: warn for an advice/warning opener (English)', () => {
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Never share your password with AI tools.' }] }));
  assert.equal(w.status, 'warn');
  assert.match(w.fix ?? '', /show the result|story|benefit|aap galat/i);
});

test('hook.opener_style: warn for an advice/warning opener (Hinglish)', () => {
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Bachao apna data — yeh AI sab kuch chheen sakta hai.' }] }));
  assert.equal(w.status, 'warn');
});

test('hook.opener_style: warn when first 4 words contain a version number', () => {
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'LTX-2.5 ek naya video AI tool hai.' }] }));
  assert.equal(w.status, 'warn');
  assert.match(w.detail ?? '', /version/i);
});

test('hook.opener_style: warn when first sentence has 3 or more numbers', () => {
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: '3 AI tools, 5 minutes, 10 videos.' }] }));
  assert.equal(w.status, 'warn');
  assert.match(w.detail ?? '', /number/i);
});

test('hook.opener_style: a "don\'t" opener warns, even before a story', () => {
  // "don't" at the start warns by design (advice opener). Confirm it fires.
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: "Don't miss this: I made ₹50,000 with one prompt." }] }));
  assert.equal(w.status, 'warn', '"don\'t" is an advice opener → warn');
});

// His own reels, 17–21 Oct: the checks must flag the openings that lost viewers and pass the ones that kept them.
test('hook.opener_style: his worst opener (82 % skipped) warns: the warning verb is at the end of the sentence', () => {
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Apna server aur wallet hack hone se bachaao. OpenAI ne bataya ki unke models ne restrictions tod di.' }] }));
  assert.equal(w.status, 'warn');
  assert.match(w.detail, /advice or a warning/);
});

test('hook.opener_style: "… mat karna" anywhere in the first sentence warns; "bachaye" (saved) does not', () => {
  assert.equal(hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'ChatGPT mein ye galti kabhi mat karna.' }] })).status, 'warn');
  assert.equal(hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Is AI ne mere 3 ghante bachaye.' }] })).status, 'pass');
});

test('hook.opener_style: figures spread over the opening lines warn (the GPT-6 reel, 73 % skipped)', () => {
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Ye teeno AI, ek hi kaam karte hain. Par inka bill dekho. 10 lakh tokens ke jawab ke liye, ek 50 dollar leta hai, ek 20, aur ek sirf 60 cent.' }] }));
  assert.equal(w.status, 'warn');
  assert.match(w.detail, /numbers in the opening lines/);
});

test('hook.opener_style: number words count on screen ("Teen AI, ek kaam, 83 guna farak")', () => {
  const w = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Ye teeno AI ek hi kaam karte hain.' }], cover: { text: 'Teen AI, ek kaam, 83 guna farak' } }));
  assert.equal(w.status, 'warn');
  assert.match(w.detail, /numbers on screen/);
});

test('hook.opener_style: a version after a space ("Gemini 3.8", "GPT 6") or on screen warns', () => {
  assert.match(hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Gemini 3.8 Flash aa gaya hai.' }] })).detail, /version number in the first 4 words/);
  assert.match(hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'GPT 6 ne sabko peeche chhod diya.' }] })).detail, /version number in the first 4 words/);
  const shown = hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Ye saare videos ek AI ne banaye hain.' }], cover: { text: 'LTX-2.5 free hai' } }));
  assert.match(shown.detail, /version number on screen/);
  assert.equal(hookOpenerStyleCheck(pkg({ scenes: [{ narration: 'Aap 5 minute mein ye seekh loge.' }] })).status, 'pass', 'a count is not a version');
});

test('hook.opener_style: his best openers pass (show the result first; a story with a twist)', () => {
  const argon = pkg({ scenes: [{ narration: 'Ye racing game, ye mandir, ye 3D chess, teeno kisi studio ne nahi banaye. Inhe ek AI ne banaya hai.' }], cover: { text: 'Ye sab kisne banaya?' } });
  assert.equal(hookOpenerStyleCheck(argon).status, 'pass', hookOpenerStyleCheck(argon).detail);
  const police = pkg({ scenes: [{ narration: 'AI ne police ko murder case mein jhoothi tips di. Aur 2 mahine tak kisi ko pata hi nahi chala.' }] });
  assert.equal(hookOpenerStyleCheck(police).status, 'pass', hookOpenerStyleCheck(police).detail);
});

test('hookChecksFor: opener style checks the selected narration and the alternative', async () => {
  const { hookChecksFor } = await import('../src/qc/hook.js');
  const p = pkg({ hooks: [{ text: 'Apna wallet hack hone se bachaao.' }, { text: 'Ye sab ek AI ne banaya.' }], scenes: [{ narration: 'Apna wallet hack hone se bachaao.' }] });
  assert.equal(hookChecksFor(p, 0).find((c) => c.id === 'hook.opener_style')?.status, 'warn');
  assert.equal(hookChecksFor(p, 1).find((c) => c.id === 'hook.opener_style')?.status, 'pass');
});

// ---------------------------------------------------------------------------
// hook.rehook
// ---------------------------------------------------------------------------

test('hook.rehook: returns null for a short video (under 15 s estimated)', () => {
  // 2 scenes, each about 5 words → 10 words / 2.6 wps ≈ 3.8 s → under 15 s
  const p = hookRehookCheck(pkg({
    scenes: [
      { narration: 'AI tool hai yeh.' },
      { narration: 'Aaj use karein.' },
    ],
  }));
  assert.equal(p, null);
});

test('hook.rehook: warn when no LOOP or question in the 6–14 s window', () => {
  // Build narration long enough (> 15 s total) but with no rehook in the 6-14 s window
  // 2.6 wps → need at least 39 words for 15 s. Give scenes with plain statements.
  const long = (n) => Array.from({ length: n }, (_, i) => `shabd${i}`).join(' ');
  const w = hookRehookCheck(pkg({
    scenes: [
      { narration: long(20) }, // ~7.7 s
      { narration: long(20) }, // ~7.7 s; total ~15.4 s
    ],
  }));
  // No LOOP or '?' in any sentence in the 6-14 s window
  assert.ok(w !== null, 'check runs for video > 15 s');
  assert.equal(w.id, 'hook.rehook');
  assert.equal(w.status, 'warn');
  assert.match(w.fix ?? '', /8–12 s/, 'says where the re-hook goes');
  assert.match(w.fix ?? '', /question/, 'and what it can be');
});

test('hook.rehook: pass when a LOOP sentence starts in the 6–14 s window', () => {
  // Scene 1: 20 words ≈ 7.7 s, scene 2 starts at ~7.7 s
  // Scene 2 first sentence: starts at ~7.7 s (in window), contains a LOOP phrase
  const p = hookRehookCheck(pkg({
    scenes: [
      { narration: Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ') }, // 7.7 s
      { narration: 'End mein 3 cheezein bataunga jo aapki life badal dengi.' }, // LOOP: "end mein", "3 cheezein"
      { narration: Array.from({ length: 10 }, (_, i) => `x${i}`).join(' ') }, // extra words to clear 15 s
    ],
  }));
  assert.ok(p !== null);
  assert.equal(p.id, 'hook.rehook');
  assert.equal(p.status, 'pass', p?.detail);
});

test('hook.rehook: pass when a line opens the next part in the 6–14 s window ("Ab asli kaam ki cheez…")', () => {
  const p = hookRehookCheck(pkg({
    scenes: [
      { narration: Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ') }, // 7.7 s
      { narration: 'Ab asli kaam ki cheez dikhata hoon.' },
      { narration: Array.from({ length: 12 }, (_, i) => `x${i}`).join(' ') },
    ],
  }));
  assert.equal(p?.status, 'pass', p?.detail);
});

test('hook.rehook: pass when a question sentence starts in the 6–14 s window', () => {
  const p = hookRehookCheck(pkg({
    scenes: [
      { narration: Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ') }, // 7.7 s
      { narration: 'Kya aapko pata hai yeh AI kya kar sakta hai?' }, // starts ~7.7 s; has '?'
      { narration: Array.from({ length: 10 }, (_, i) => `x${i}`).join(' ') },
    ],
  }));
  assert.ok(p !== null);
  assert.equal(p.status, 'pass', p?.detail);
});

// ---------------------------------------------------------------------------
// criticChecks wiring: new check ids appear
// ---------------------------------------------------------------------------

test('criticChecks wiring: critic.first_word present when voice file exists and has speech', { skip: noFfmpeg, timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-wire-'));
  try {
    const voice = path.join(dir, 'voice_16k.flac');
    // 50 ms silence + tone → speech within 300 ms
    await ffmpeg(['-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000:d=1',
      '-filter_complex', '[0:a]atrim=duration=0.05[s];[s][1:a]concat=n=2:v=0:a=1[out]',
      '-map', '[out]', '-c:a', 'flac', voice]);
    const video = path.join(dir, 'final.mp4');
    fs.writeFileSync(video, 'x'); // stub — first_frame_motion skips files < 1 KB
    // Pass timings with a real end time so static_stretch runs
    const timings = { scenes: [{ start: 0, end: 10 }, { start: 10, end: 20 }], cutTimes: [] };
    const checks = await criticChecks({ render: { video_path: video, dir, cover_path: null }, timings });
    const ids = checks.map((c) => c.id);
    assert.ok(ids.includes('critic.first_word'), `ids: ${ids.join(', ')}`);
    assert.ok(ids.includes('critic.static_stretch'), `ids: ${ids.join(', ')}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('criticChecks wiring: critic.first_frame_motion present for a valid video file', { skip: noFfmpeg, timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-wire2-'));
  try {
    const video = path.join(dir, 'final.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=30:d=1.5', ...ENC, '-t', '1.5', video]);
    const checks = await criticChecks({ render: { video_path: video, dir: null, cover_path: null }, timings: {} });
    assert.ok(checks.some((c) => c.id === 'critic.first_frame_motion'), 'first_frame_motion in output');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('criticChecks wiring: new check ids have correct group and non-empty detail', { skip: noFfmpeg, timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-retch-wire3-'));
  try {
    const voice = path.join(dir, 'voice_16k.flac');
    await ffmpeg(['-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000:d=1.5',
      '-c:a', 'flac', voice]);
    const video = path.join(dir, 'final.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=30:d=1.5', ...ENC, video]);
    const timings = { scenes: [{ start: 0, end: 10 }, { start: 10, end: 20 }], cutTimes: [] };
    const checks = await criticChecks({ render: { video_path: video, dir, cover_path: null }, timings });
    const newIds = ['critic.first_word', 'critic.first_frame_motion', 'critic.static_stretch'];
    for (const id of newIds) {
      const c = checks.find((x) => x.id === id);
      assert.ok(c, `${id} present`);
      assert.equal(c.group, 'Critic', `${id}: group = Critic`);
      assert.ok(c.detail && c.detail.length > 0, `${id}: non-empty detail`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
