// Put the AI-twin video together in the app (AI agents: Dots and Muse).
//   node apply-twin.mjs <kaggle out dir> [--save]
// 1. Real screens per point, timed to his words: each clip's frames are mapped onto the scene's
//    clock through anchors tied to sentence starts (e.g. the "Only 4%" highlight lands as he says it).
// 2. Script fix: YouGov's 4% is among people interested in AI shopping, not all Americans.
// 3. The twin clip goes in as an avatar clip with his cloned voice (AI-twin labels on), with word
//    times for the captions, then the screens; the worker is paused so it is one render.
//    The most finished twin is used: twin-final.mp4 (real lip texture) > twin-norm.mp4 (take 1's
//    face moved to take 2's position) > twin.mp4.
// Dry run by default: builds the scene clips and prints the plan.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { APP_DIR } from '../../../owner-paths.mjs';

const HERE = import.meta.dirname;
const SCREENS = path.join(HERE, '..', 'screens');
const OUT = path.resolve(HERE, process.argv[2] ?? 'out-full');
const SAVE = process.argv.includes('--save');
const ID = 'cnt_0mur7k4rdd2d8ed2b46';
const FPS = 25;

const sentences = JSON.parse(fs.readFileSync(path.join(OUT, 'sentences.json'), 'utf8'));
const { sceneStarts, seconds: total } = JSON.parse(fs.readFileSync(path.join(OUT, 'markers.json'), 'utf8'));
const sceneEnd = (i) => (i + 1 < sceneStarts.length ? sceneStarts[i + 1] : total);
// Sentence k of scene i, as seconds from the scene's start.
const sent = (i, k) => sentences.filter((s) => s.scene === i)[k].start - sceneStarts[i];

// Per scene: segments [from, to) on the scene clock, each a clip with [sceneT, clipT] anchors.
const PLAN = {
  1: (end) => [
    { clip: 'dots-intro', from: 0, to: sent(1, 1), anchors: [[0, 0.6], [1.2, 1.6], [sent(1, 1) - 0.3, 4.8]] },
    { clip: 'muse-intro', from: sent(1, 1), to: end, anchors: [[sent(1, 1), 0.6], [sent(1, 1) + 1.2, 1.8], [sent(1, 2), 3.8], [sent(1, 2) + 1.2, 5.4], [end, 7.0]] },
  ],
  2: (end) => [
    { clip: 'muse-can', from: 0, to: end, anchors: [[0, 2.4], [sent(2, 0) + 0.3, 2.8], [sent(2, 0) + 1.5, 3.6], [sent(2, 1) + 0.8, 4.6], [sent(2, 1) + 1.6, 5.2], [end, 8.0]] },
  ],
  3: (end) => [
    { clip: 'yougov-4', from: 0, to: end, anchors: [[0, 0], [sent(3, 1) + 1.0, 1.2], [sent(3, 2), 3.0], [sent(3, 2) + 0.9, 3.9], [sent(3, 2) + 1.9, 5.6], [sent(3, 2) + 2.3, 5.8], [sent(3, 2) + 3.6, 7.0], [end, 9.0]] },
  ],
  4: (end) => [
    { clip: 'muse-us', from: 0, to: sent(4, 2), anchors: [[0, 0], [sent(4, 1), 1.0], [sent(4, 1) + 0.6, 2.2], [sent(4, 1) + 1.4, 3.2], [sent(4, 2), 4.0]] },
    { clip: 'dots-plans', from: sent(4, 2), to: end, anchors: [[sent(4, 2), 2.2], [sent(4, 2) + 0.4, 2.6], [sent(4, 2) + 1.0, 3.0], [sent(4, 2) + 2.4, 4.4], [end, 7.0]] },
  ],
};

function clipTime(anchors, t) {
  if (t <= anchors[0][0]) return anchors[0][1];
  for (let i = 1; i < anchors.length; i += 1) {
    const [a, ca] = anchors[i - 1];
    const [b, cb] = anchors[i];
    if (t <= b) return b > a ? ca + ((t - a) / (b - a)) * (cb - ca) : cb;
  }
  return anchors.at(-1)[1];
}

function buildScene(i) {
  const dur = sceneEnd(i) - sceneStarts[i];
  const frames = Math.round(dur * FPS);
  const lines = [];
  for (const seg of PLAN[i](dur)) {
    const dir = path.join(SCREENS, 'frames', seg.clip);
    const count = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).length;
    for (let f = Math.round(seg.from * FPS); f < Math.min(frames, Math.round(seg.to * FPS)); f += 1) {
      const c = Math.min(count - 1, Math.max(0, Math.round(clipTime(seg.anchors, f / FPS) * FPS)));
      lines.push(`file '${path.join(dir, `f${String(c).padStart(4, '0')}.png`).replace(/\\/g, '/')}'\nduration ${1 / FPS}`);
    }
  }
  const list = path.join(OUT, `scene${i + 1}-frames.txt`);
  fs.writeFileSync(list, `${lines.join('\n')}\n`);
  const out = path.join(OUT, `scene${i + 1}-screen.mp4`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-frames:v', String(frames), '-vf', `fps=${FPS},scale=1700:742:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-movflags', '+faststart', out]);
  return { out, seconds: dur };
}

// Caption words: the recogniser's stamps when it heard every word, else spread over the sentence
// in proportion to each word's length, marked `est` (estimated): the app keeps captions.match a
// manual check until someone confirms them at normal speed.
function transcriptWords() {
  const words = [];
  for (const s of sentences) {
    const script = s.roman.split(/\s+/);
    if (s.words && s.words.length === script.length) {
      s.words.forEach((w) => words.push({ text: w.w, start: w.start, end: Math.max(w.end, w.start + 0.05) }));
      continue;
    }
    const weights = script.map((w) => w.replace(/[^\p{L}\p{N}]/gu, '').length + 1);
    const sum = weights.reduce((a, b) => a + b, 0);
    let t = s.start;
    script.forEach((w, k) => {
      const d = ((s.end - s.start) * weights[k]) / sum;
      words.push({ text: w, start: Number(t.toFixed(3)), end: Number((t + d).toFixed(3)), est: true });
      t += d;
    });
  }
  return words;
}

const built = {};
for (const i of Object.keys(PLAN).map(Number)) {
  built[i] = buildScene(i);
  console.log(`scene${i + 1}: ${path.basename(built[i].out)} ${built[i].seconds.toFixed(2)} s`);
}
const words = transcriptWords();
const estimated = words.filter((w) => w.est).length;
const method = estimated === 0 ? 'asr' : estimated === words.length ? 'estimated' : 'mixed';
console.log(`twin: ${total.toFixed(1)} s, ${sceneStarts.length} scenes, ${words.length} caption words (${sentences.filter((s) => s.words).length}/${sentences.length} sentences with heard word times; ${estimated} estimated → method ${method})`);
if (!SAVE) process.exit(0);

const { appClient } = await import(`file:///${APP_DIR}/scripts/creator/app-api.mjs`);
const call = await appClient();
const NEW_S4 = 'Par twist ye hai, ki trust abhi kam hai. YouGov ne US mein survey kiya. Jo AI shopping try karna chahte hain, unmein bhi sirf 4% bina check kiye purchase karne denge.';
// The twin's "India ke liye kya?" was too short for a steady take; the longer question speaks cleanly.
const NEW_S5 = 'Aur India mein kya scene hai? Muse launch ke time sirf US mein tha. Dots bhi pehle Pro aur Business Premium users ko mil raha hai.';
const cueOf = (text) => text.replace(/([.?!])\s+/g, '$1 // ').replace(/,\s+/g, ', / ');
// One render: pause the worker while the pieces go in, then put it back exactly as it was.
const wasPaused = Boolean((await call('GET', '/api/ops')).ops?.paused?.worker);
if (!wasPaused) await call('POST', '/api/ops/pause', { component: 'worker', paused: true });
try {
  const { version } = await call('GET', `/api/content/${ID}`);
  const pkg = version.package;
  const scenes = pkg.scenes.map((s) => {
    if (s.id === 'scene4') return { ...s, narration: NEW_S4, delivery: { ...(s.delivery ?? {}), cue: cueOf(NEW_S4) }, visual: { ...s.visual, label: 'AI shopping mein interested logon mein bhi · YouGov, US, July 2025' } };
    if (s.id === 'scene5') return { ...s, narration: NEW_S5, delivery: { ...(s.delivery ?? {}), cue: cueOf(NEW_S5) } };
    return s;
  });
  const claims = (pkg.claims ?? []).map((c) => (c.id === 'c4' ? { ...c, text: 'In a YouGov survey of US adults (July 2025), only 4% of those interested in trying an AI shopping assistant would trust an AI to complete a purchase without their final review.' } : c));
  console.log('package', JSON.stringify(await call('PUT', `/api/content/${ID}/package`, { package: { ...pkg, scenes, claims }, note: 'YouGov 4% is among interested shoppers (checked on the page); script line split for speaking' })).slice(0, 200));

  const markers = sceneStarts.slice(1).map((m) => m.toFixed(3)).join(',');
  const twin = await call('POST', `/api/assets?${new URLSearchParams({ kind: 'avatar_video', voice: 'clone', voice_consent: '1', usage_rights: 'owned', filename: 'twin-ai-agents.mp4', content_id: ID, markers, background: 'original', focusY: '0.42' })}`, fs.readFileSync(path.join(OUT, ['twin-final.mp4', 'twin-norm.mp4', 'twin.mp4'].find((f) => fs.existsSync(path.join(OUT, f))))), 'video/mp4');
  console.log('twin asset', twin.id, JSON.stringify(twin.applied ?? {}).slice(0, 160));
  console.log('transcript', JSON.stringify(await call('POST', `/api/assets/${twin.id}/transcript`, { source: 'Script words timed on the cloned narration (Hinglish recogniser stamps, else spread per sentence)', method, words })));

  for (const [i, b] of Object.entries(built)) {
    const a = await call('POST', `/api/assets?${new URLSearchParams({ kind: 'screen_recording', usage_rights: 'owned', filename: path.basename(b.out), content_id: ID })}`, fs.readFileSync(b.out), 'video/mp4');
    await call('POST', `/api/content/${ID}/clips`, { sceneId: `scene${Number(i) + 1}`, kind: 'recording', assetId: a.id });
    console.log(`scene${Number(i) + 1} ← ${a.id}`);
  }
  const now = (await call('GET', `/api/content/${ID}`)).version;
  console.log('version', now.version_no, JSON.stringify(now.package.presenter), JSON.stringify(now.package.disclosures));
  console.log(now.package.scenes.map((s) => `${s.id}:${s.broll?.kind ?? 'visual'}${s.layout ? '/' + s.layout : ''}`).join(' '));
} finally {
  if (!wasPaused) {
    await call('POST', '/api/ops/pause', { component: 'worker', paused: false });
    console.log('worker running again');
  } else console.log('worker left paused, as it was');
}
