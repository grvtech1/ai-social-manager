// Human-first mode: jump cuts, scene markers from talking points, captions of what you said,
// sourced numbers said correctly, AI-sounding phrases, and the Human-only QC gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { keptSeconds, MAX_SEGMENTS, planCuts, remapTime } from '../src/media/tighten.js';
import { markersFromPauses, timeFromHeard } from '../src/media/timing.js';
import { scenesFromMarkers } from '../src/media/align.js';
import { spokenSentenceCues } from '../src/media/captions.js';
import { missingSpokenFacts } from '../src/media/facts.js';
import { aiTells } from '../src/qc/human-writing.js';
import { humanChecks } from '../src/qc/run.js';
import { hookCheck, hookTitleWordsCheck } from '../src/qc/hook.js';
import { applyPresenter } from '../src/content/presenter.js';
import { contentChecks } from '../src/qc/checks.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea, loadIdeas } from '../src/research/ideas.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyCuts } from '../src/media/tighten.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';

const said = (list) => list.map(([text, start, end]) => ({ text, start, end }));
const scenes = [{ narration: 'AI does not read words.' }, { narration: 'It reads about thirty tokens, then stops.' }, { narration: 'Save this for later.' }];

test('jump cuts: measured pauses shrink to a breath, ums go, cuts land on frames and times remap', () => {
  // Sound: silence 0–0.4, speech, "um" at 1.2–1.6 (from a trusted transcript), a 2 s pause, a short 0.2 s gap, silence at the end.
  const pauses = [[0, 0.4], [1.0, 1.2], [1.6, 3.0], [3.9, 4.1], [4.4, 6]];
  const segs = planCuts({ pauses, fillers: [[1.2, 1.6]], total: 6, maxPause: 0.35 });
  for (const [a, b] of segs) {
    assert.ok(Math.abs(a * 30 - Math.round(a * 30)) < 1e-9 && Math.abs(b * 30 - Math.round(b * 30)) < 1e-9, 'segment edges sit on 30 fps frames');
    assert.ok(b > a);
  }
  assert.ok(segs[0][0] > 0.2 && segs[0][0] < 0.35, 'leading silence goes, a short breath before the first word stays');
  assert.ok(!segs.some(([a, b]) => a < 1.5 && b > 1.3), 'the "um" is cut');
  assert.ok(segs.some(([a, b]) => a <= 3.9 && b >= 4.4), 'the 0.2 s gap before "Right." is kept (a natural breath)');
  assert.ok(keptSeconds(segs) < 6 - 2.5, 'dead air removed');
  const mapped = [0.5, 3.0, 3.35, 4.1].map((t) => remapTime(t, segs));
  for (let i = 1; i < mapped.length; i += 1) assert.ok(mapped[i] > mapped[i - 1], 'word times stay in order');
  assert.ok(Math.abs(remapTime(segs[1][0], segs) - (segs[0][1] - segs[0][0])) < 1e-9, 'the start of the second segment follows the first directly');
  assert.deepEqual(planCuts({ total: 5 }), [[0, 5]], 'no pauses measured → nothing cut');
  // A long ramble with a pause after every word: only the longest pauses are cut (FFmpeg limit).
  const many = Array.from({ length: 400 }, (_, i) => [i * 1.5 + 0.4, i * 1.5 + (i === 100 ? 2.5 : 1.5)]);
  const capped = planCuts({ pauses: many, total: 601, maxPause: 0.35 });
  assert.equal(capped.length, MAX_SEGMENTS);
  for (let i = 1; i < capped.length; i += 1) assert.ok(capped[i][0] > capped[i - 1][1], 'segments stay ordered and separate');
  assert.ok(capped.some(([, e], i) => i + 1 < capped.length && e < 151 && capped[i + 1][0] > 152), 'the longest pause is among the cuts');
});

test('jump cuts never remove speech, even when the transcript puts words in the wrong place', () => {
  // Real recording (2026-10-02): Hinglish speech was TRANSLATED by speech recognition, its word
  // times were wrong, and word-based cuts removed most of point 3. Cuts now come only from
  // measured silence, so every stretch of sound survives.
  const pauses = [[1.9, 2.8], [3.2, 7.8], [29.9, 33.2], [36.4, 38.3], [40.8, 43.6], [45.7, 48.0], [51.3, 54.2]];
  const segs = planCuts({ pauses, total: 62, maxPause: 0.35 });
  const speech = [[34.1, 35.4], [35.7, 36.4], [38.3, 40.1], [43.6, 44.0], [44.9, 45.7], [48.0, 49.6]];
  for (const [s, e] of speech) assert.ok(segs.some(([a, b]) => a <= s + 0.04 && b >= e - 0.04), `speech ${s}–${e} is kept`);
});

test('talking points: markers time the scenes and split what you said; bad markers fall back safely', () => {
  // You explained it in your own words — the script barely matches, but you pressed "Next point".
  const heard = { text: 'x', words: said([['Computers', 0.2, 0.7], ['see', 0.7, 0.9], ['pieces.', 0.9, 1.4], ['Roughly', 2.1, 2.5], ['thirty', 2.5, 2.9], ['of', 2.9, 3.0], ['them.', 3.0, 3.4], ['Bookmark', 4.2, 4.7], ['it.', 4.7, 5.0]]) };
  const t = timeFromHeard({ heard, total: 5.4, scenes, markers: [1.8, 4.0] });
  assert.equal(t.method, 'markers');
  assert.deepEqual(t.durations.map((d) => Number(d.toFixed(2))), [1.8, 2.2, 1.4]);
  assert.deepEqual(t.spoken.map((ws) => ws.map((w) => w.text).join(' ')), ['Computers see pieces.', 'Roughly thirty of them.', 'Bookmark it.']);
  assert.deepEqual(t.unheardScenes, []);
  // Markers out of order or the wrong count are ignored (never a broken timeline).
  for (const bad of [[4.0, 1.8], [1.8], [1.8, 9]]) assert.notEqual(timeFromHeard({ heard, total: 5.4, scenes, markers: bad }).method, 'markers');
  assert.match(timeFromHeard({ heard, total: 5.4, scenes, markers: [1.8] }).note, /did not fit/, 'a marker mismatch is explained, not silent');
  // No speech recognition available: markers alone still time the scenes.
  assert.deepEqual(timeFromHeard({ heard: null, total: 5.4, scenes, markers: [1.8, 4.0] }).durations.map((d) => Number(d.toFixed(2))), [1.8, 2.2, 1.4]);
  // Words at the very edges belong to the first / last scene.
  const edge = scenesFromMarkers(2, [2], 4, said([['a', 0, 0.2], ['z', 3.98, 4]]));
  assert.deepEqual(edge.map((s) => s.words.length), [1, 1]);
});

test('no markers and off-script speech: scenes split at your longest pauses; on-script speech is aligned instead', () => {
  const offScript = { text: 'x', words: said([['Computers', 0.2, 0.7], ['see', 0.7, 0.9], ['pieces.', 0.9, 1.4], ['Roughly', 2.6, 3.0], ['thirty', 3.0, 3.3], ['of', 3.3, 3.4], ['them.', 3.4, 3.8], ['Bookmark', 5.0, 5.5], ['it.', 5.5, 5.8]]) };
  const m = markersFromPauses(offScript, scenes, 6);
  assert.deepEqual(m.map((x) => Number(x.toFixed(2))), [2, 4.4]);
  const onScript = { text: 'x', words: said(scenes.flatMap((s, i) => s.narration.split(' ').map((w, j) => [w, i * 2 + j * 0.25, i * 2 + j * 0.25 + 0.2]))) };
  assert.equal(markersFromPauses(onScript, scenes, 6), null);
  assert.equal(markersFromPauses(null, scenes, 6), null);
});

test('captions of what you said: two lines per cue at most, and no word is ever dropped', () => {
  const long = 'So here is the thing about tokens that nobody tells you when you start using these chat tools every single day at work.'.split(' ');
  const ws = long.map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 }));
  const cues = spokenSentenceCues([ws, said([['Short', 9, 9.4], ['one.', 9.4, 9.8]])]);
  for (const c of cues) {
    const lines = c.text.split('\n');
    assert.ok(lines.length <= 2);
    assert.ok(lines.every((l) => l.length <= 42), c.text);
    assert.ok(c.end > c.start);
  }
  assert.equal(cues.map((c) => c.text.replace(/\n/g, ' ')).join(' '), [...long, 'Short', 'one.'].join(' '));
  for (let i = 1; i < cues.length; i += 1) assert.ok(cues[i].start >= cues[i - 1].end - 1e-9, 'cues do not overlap');
});

test('sourced numbers: said your way is fine, a different number is flagged', () => {
  const pkg = {
    claims: [{ id: 'c1', text: 'English text averages about 3.5 characters per token', type: 'fact', sourceIds: ['s1'] }, { id: 'c2', text: 'Try it 2 times', type: 'advice', sourceIds: [] }],
    scenes: [
      { id: 'a', narration: 'One token is about 3.5 characters of English.', claimIds: ['c1'] },
      { id: 'b', narration: 'Try it 2 times.', claimIds: ['c2'] },
    ],
  };
  const words = (t) => t.split(' ').map((text, i) => ({ text, start: i, end: i + 0.5 }));
  assert.deepEqual(missingSpokenFacts(pkg, [words('a token is roughly three point five letters'), words('try it twice')]), [], 'number words count; advice numbers are not checked');
  assert.deepEqual(missingSpokenFacts(pkg, [words('a token is 3.5 characters.'), []]), []);
  assert.deepEqual(missingSpokenFacts(pkg, [words('a token is about 4 characters'), []]), [{ scene: 0, sceneId: 'a', numbers: ['3.5'] }]);
  assert.deepEqual(missingSpokenFacts(pkg, [words('a token is 35 characters'), []])[0].numbers, ['3.5'], '35 is not 3.5');
});

test('AI-sounding phrases are flagged with a plainer alternative; your Avoid list is included', () => {
  const found = aiTells([['narration', "Let's dive into this game-changer and unlock the full potential of AI."], ['hook', 'Stop doing this with ChatGPT.']], ['crazy hack']);
  const phrases = found.map((f) => f.phrase.toLowerCase());
  assert.ok(phrases.some((p) => p.includes('dive into')));
  assert.ok(phrases.some((p) => p.includes('game-changer')));
  assert.ok(phrases.some((p) => p.includes('unlock the full potential')));
  assert.ok(found.every((f) => f.where === 'narration' && f.instead));
  assert.deepEqual(aiTells([['narration', 'This crazy hack saves an hour.']], ['crazy hack']).map((f) => f.phrase), ['crazy hack']);
  assert.deepEqual(aiTells([['narration', 'Paste the error, then ask why it happens. That one change saves me an hour a week.']]), []);
  const ideas = loadIdeas();
  const flagged = ideas.filter((i) => aiTells(i.scenes.map((s) => ['narration', s.narration])).length);
  assert.deepEqual(flagged.map((i) => i.id), [], 'the built-in idea bank reads like a person');
});

test('hook formula: talks to the viewer, no name first, an open loop, a short on-screen line', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const base = packageFromIdea(getIdea('agents-explained'), settings);
  const withHook = (narration, headline = 'AI ko credit card doge?', next = 'Do naye AI agents aaye hain.') => ({
    ...base,
    scenes: [{ ...base.scenes[0], narration, visual: { type: 'title', headline } }, { ...base.scenes[1], narration: next }, ...base.scenes.slice(2)],
  });
  const good = hookCheck(withHook('AI ab aapke liye shopping karega. Par kya aap use apna credit card doge? End mein 3 checks bataunga.'));
  assert.equal(good.status, 'pass', good.detail);
  const noLoop = hookCheck(withHook('AI ab aapke liye shopping karega. Par kya aap use apna credit card doge?'));
  assert.equal(noLoop.status, 'warn');
  assert.match(noLoop.detail, /open loop/);
  assert.equal(hookCheck(withHook('Kya aap AI ko card doge? Aage dekhte hain.', 'AI ko credit card doge?', 'Aage suno.')).status, 'warn', 'a plain "aage" is a connective, not a promise');
  const news = hookCheck(withHook('OpenAI ne naya agent launch kiya. End mein bataunga kyun.', 'OpenAI ka naya agent'));
  assert.match(news.detail, /company or person's name/);
  assert.match(news.detail, /does not talk to the viewer/);
  // The on-screen line's length is hook.title_words' job (5 words), not the formula's.
  const longLine = withHook('Kya aap AI ko card doge? End mein bataunga.', 'Kya aap apna credit card ek AI agent ko de doge aaj?');
  assert.equal(hookCheck(longLine).status, 'pass', hookCheck(longLine).detail);
  assert.match(hookTitleWordsCheck(longLine).detail, /on-screen hook line has 12 words/);
  assert.equal(hookCheck(withHook('क्या आप AI को कार्ड दोगे? End mein bataunga.')).status, 'pass', 'Devanagari "आप" counts as talking to the viewer');
  assert.equal(hookCheck(withHook('ChatGPT ko har baar apna intro dete ho? End mein trick bataunga.', 'Har baar intro? Band karo')).status, 'pass', 'a tool named inside a question to the viewer ("…dete ho?") is not news');
  assert.match(hookCheck(withHook('Jab bhi ek job create ho jata hai, iske baad kya hota hai? End mein bataunga.', 'Job ke baad kya?')).detail, /does not talk to the viewer/, '"create ho jata hai" is a passive, not "you"');
  // Human-only names an AI twin once, with advice that fits it (you did record your voice and face).
  const twin = applyPresenter(base, { mode: 'avatar', assetId: 'ast_twin0001', clonedVoice: true });
  const strict = humanChecks({ db, settings: { ...settings, review: { ...settings.review, humanOnly: true } }, pkg: twin, render: {}, recorded: false }).find((c) => c.id === 'human.only');
  assert.equal(strict.status, 'fail');
  assert.match(strict.detail, /your AI twin/);
  assert.doesNotMatch(strict.detail, /Record voice|use your photo/);
  assert.equal(humanChecks({ db, settings, pkg: withHook('Kya aap AI ko card doge?'), render: {}, recorded: true }).find((c) => c.id === 'hook.formula').status, 'warn', 'part of the QC report');

  // The built-in ideas: every hook opens the video, promises a payoff, and talks to you.
  for (const idea of loadIdeas()) {
    const pkg = packageFromIdea(idea, settings);
    assert.ok(pkg.scenes[0].narration.startsWith(pkg.hooks[pkg.recommendedHook].text), `${idea.id}: scene 1 opens with the hook`);
    assert.notEqual(contentChecks(pkg, { settings, evidence: [] }).find((c) => c.id === 'hook.matches').status, 'fail', `${idea.id}: hook.matches`);
    assert.equal(hookCheck(pkg).status, 'pass', `${idea.id}: ${hookCheck(pkg).detail}`);
  }
});

test('Human-only QC: a synthetic voice or an AI avatar fails; your own voice and face pass', () => {
  const db = freshDb();
  const settings = settingsFor(db, { review: { humanOnly: true } });
  const pkg = packageFromIdea(getIdea(loadIdeas()[0].id), settings);
  const render = { timings_json: JSON.stringify({ missingFacts: [{ scene: 1, numbers: ['3.5'] }] }) };
  const by = (checks, id) => checks.find((c) => c.id === id);
  const synthetic = humanChecks({ db, settings, pkg, render, recorded: false });
  assert.equal(by(synthetic, 'human.only').status, 'fail');
  assert.match(by(synthetic, 'human.only').detail, /synthetic voice/);
  assert.equal(by(synthetic, 'facts.spoken').status, 'warn');
  assert.match(by(synthetic, 'facts.spoken').detail, /scene 2: 3\.5/);
  const avatar = humanChecks({ db, settings, pkg: { ...pkg, presenter: { mode: 'avatar', assetId: 'x', focusY: 0.4 } }, render: {}, recorded: true });
  assert.match(by(avatar, 'human.only').detail, /AI avatar/);
  const own = humanChecks({ db, settings, pkg: { ...pkg, presenter: { mode: 'camera', assetId: 'x', focusY: 0.4 } }, render: {}, recorded: true });
  assert.equal(by(own, 'human.only').status, 'pass');
  assert.equal(by(own, 'writing.human').status, 'pass');
  assert.equal(by(own, 'facts.spoken'), undefined);
  const off = humanChecks({ db, settings: settingsFor(db, { review: { humanOnly: false } }), pkg, render: {}, recorded: false });
  assert.equal(by(off, 'human.only'), undefined, 'switched off: AI voice allowed (and labelled by the disclosure checks)');
});

test('jump cuts on a real camera clip: picture and sound are cut at the same instants', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cut-'));
  const wav = path.join(dir, 'in.wav');
  const video = path.join(dir, 'in.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=300:duration=4', '-ar', '48000', wav]);
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=25:duration=4', '-pix_fmt', 'yuv420p', video]);
  // Eight cuts: any per-cut frame error would add up to a visible lip-sync drift.
  const segs = Array.from({ length: 8 }, (_, i) => [i * 0.5, i * 0.5 + 0.3]);
  const out = await applyCuts({ dir, wav, video, segs });
  const dur = async (f) => Number((await probe(f)).format.duration);
  const [a, v] = [await dur(out.wav), await dur(out.video)];
  assert.ok(Math.abs(a - 2.4) < 0.04, `audio ${a}`);
  assert.ok(Math.abs(v - 2.4) < 0.04, `video ${v}`);
  assert.ok(Math.abs(a - v) < 0.01, `lip sync: same length after cutting (audio ${a}, video ${v})`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('real-recording fixes: words trimmed to real pauses, split pieces rejoined, no stray capitals', async () => {
  const { fitWordsToPauses } = await import('../src/media/silence.js');
  const { joinWordPieces, alignScript: align } = await import('../src/media/align.js');
  // Whisper stretched "And" back over a 2.6 s pause (seen in a real render).
  const fitted = fitWordsToPauses(said([['one.', 12.18, 12.56], ['And', 13.22, 15.14], ['quiet', 20.1, 20.3]]), [[12.44, 15.04], [20, 20.5]]);
  assert.deepEqual(fitted.map((w) => [w.start, w.end]), [[12.18, 12.44], [15.04, 15.14], [20.1, 20.3]], 'a word wholly inside a quiet stretch is left alone');
  const words = joinWordPieces([{ text: ' A', timestamp: [1.16, 1.3] }, { text: '.I.', timestamp: [1.3, 1.48] }, { text: ' roughly', timestamp: [19.18, 19.44] }, { text: ' 3', timestamp: [19.44, 19.86] }, { text: '.5', timestamp: [19.86, 20.22] }, { text: 'Next', timestamp: [25, 25.3] }]);
  assert.deepEqual(words.map((w) => w.text), ['A.I.', 'roughly', '3.5', 'Next'], 'a gap in time keeps pieces apart');
  assert.deepEqual([words[0].start, words[0].end], [1.16, 1.48]);
  const shown = align([{ narration: 'So far so good. A token is short.' }, { narration: 'Ask Claude why.' }], said([['So', 0, 0.2], ['a', 0.3, 0.4], ['token', 0.4, 0.7], ['is', 0.7, 0.8], ['short.', 0.8, 1.1], ['Ask', 1.5, 1.7], ['Claude', 1.7, 2], ['why.', 2, 2.3]]), 2.5).spokenDisplay.map((w) => w.text);
  assert.deepEqual(shown, ['So', 'a', 'token', 'is', 'short.', 'Ask', 'Claude', 'why.'], 'sentence-start "A" is not forced mid-sentence; names keep their spelling');
});

test('Hinglish recordings keep script captions: speech recognition does not write Roman Hinglish', async () => {
  const { latinShare } = await import('../src/media/render.js');
  assert.equal(latinShare('So a token is a piece of a word.'), 1);
  assert.equal(latinShare('तो टोकन एक टुकड़ा है'), 0, 'Devanagari transcript → script captions');
  assert.ok(latinShare('AI ko समझो simple') < 0.8, 'mixed transcript → script captions');
  assert.equal(latinShare(''), 0);
});

test('pauses are found in a quiet phone recording with steady room noise (speech only ~20 dB above it)', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { detectPauses, pauseThreshold, quietRuns } = await import('../src/media/silence.js');
  // The threshold sits between the room and the voice, measured in the recording itself.
  assert.ok(Math.abs(pauseThreshold({ floorDb: -52.4, speechDb: -30.7 }, -33.3) - -44.8) < 0.1);
  assert.equal(pauseThreshold(null, -20), -38, 'no usable spread: the old "18 dB under your voice" rule');
  assert.deepEqual(quietRuns([-30, -50, -50, -50, -50, -30, -50, -30], -45, 0.4, 0.2), [[0.05, 0.25]], 'runs shorter than the minimum are ignored');
  // Room noise at about -52 dB all the way through; "speech" (a tone ~20 dB louder) at 0.5–2 s and 3–4.5 s.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-pause-'));
  const wav = path.join(dir, 'quiet.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'anoisesrc=a=0.0035:c=pink:d=5.5:r=48000', '-f', 'lavfi', '-i', 'sine=frequency=220:d=5.5:r=48000',
    '-filter_complex', "[1:a]volume='if(between(t,0.5,2)+between(t,3,4.5),0.08,0)':eval=frame[s];[0:a][s]amix=inputs=2:normalize=0", '-ac', '1', '-c:a', 'pcm_s16le', wav]);
  const pauses = await detectPauses(wav, 5.5);
  const near = (x, y) => Math.abs(x - y) <= 0.1;
  assert.ok(pauses.some(([s, e]) => near(s, 2) && near(e, 3)), `the 1 s gap between the two phrases is found: ${JSON.stringify(pauses)}`);
  assert.ok(pauses.some(([s, e]) => near(s, 0) && near(e, 0.5)), 'the quiet start is found');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('voice clean-up: background noise goes down, the voice stays, and timing is sample-exact', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { cleanVoice, denoiseAmount } = await import('../src/media/voice-clean.js');
  assert.deepEqual(denoiseAmount(-40), { nr: 16, nf: -40, gateDb: -38 }, 'noisy room → stronger reduction');
  assert.deepEqual(denoiseAmount(-60), { nr: 9, nf: -60, gateDb: -50 }, 'expander opens 10 dB above the floor');
  assert.deepEqual(denoiseAmount(-70), { nr: 6, nf: -70, gateDb: -55 }, 'quiet room → light touch');
  assert.deepEqual(denoiseAmount(null), { nr: 8, nf: -60, gateDb: -50 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-clean-'));
  const wav = path.join(dir, 'in.wav');
  // 1 s of fan-like noise, a 2 s "voice" (220 Hz tone with harmonics) over the noise, 1 s of noise; a click at 3.5 s.
  await ffmpeg(['-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.02:d=4:r=48000', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,3),0.05*sin(2*PI*220*t)+0.025*sin(2*PI*440*t)+0.012*sin(2*PI*1760*t),0)+if(between(t,3.5,3.5005),0.9,0)':s=48000:d=4",
    '-filter_complex', '[0:a][1:a]amix=inputs=2:normalize=0', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', wav]);
  const out = await cleanVoice({ dir, wav, pauses: [[0, 1], [3, 4]] });
  const rms = async (f, s, d) => Number((await ffmpeg(['-ss', String(s), '-t', String(d), '-i', f, '-af', 'astats=measure_overall=RMS_level:measure_perchannel=none', '-f', 'null', '-'])).stderr.match(/RMS level dB:\s*(-?[\d.]+)/)[1]);
  const [noiseIn, noiseOut] = [await rms(wav, 0.2, 0.6), await rms(out.wav, 0.2, 0.6)];
  const [voiceIn, voiceOut] = [await rms(wav, 1.5, 1), await rms(out.wav, 1.5, 1)];
  assert.ok(voiceOut - noiseOut > voiceIn - noiseIn + 6, `voice stands out at least 6 dB more from the background (${(voiceIn - noiseIn).toFixed(1)} → ${(voiceOut - noiseOut).toFixed(1)} dB)`);
  assert.ok(Math.abs(voiceOut - voiceIn) < 6, `voice level kept (${voiceIn} → ${voiceOut} dB)`);
  assert.ok(Math.abs(Number((await probe(out.wav)).format.duration) - 4) < 0.01, 'same length');
  assert.ok(out.delaySamples > 0, 'the FFT denoiser delay was measured');
  const peakAt = async (f) => {
    const raw = path.join(dir, 'peak.raw');
    await ffmpeg(['-ss', '3.3', '-t', '0.6', '-i', f, '-f', 's16le', '-ac', '1', '-ar', '48000', raw]);
    const b = fs.readFileSync(raw);
    let best = 0;
    let at = 0;
    for (let i = 0; i + 1 < b.length; i += 2) if (Math.abs(b.readInt16LE(i)) > best) { best = Math.abs(b.readInt16LE(i)); at = i / 2; }
    return 3.3 + at / 48000;
  };
  assert.ok(Math.abs((await peakAt(out.wav)) - (await peakAt(wav))) < 0.003, 'the click lands at the same moment: lip sync untouched');
  fs.rmSync(dir, { recursive: true, force: true });
});
