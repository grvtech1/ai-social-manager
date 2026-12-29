// Put Video A ("Free Gemini mein 9 October se kya badlega?") together in the app.
//   node apply-gemini-oct9.mjs <twin run dir> <clip.mp4> [--save]
// <twin run dir>: the avatar run (sentences.json, markers.json); <clip.mp4>: the most finished
// avatar clip (twin-lip.mp4 = with his personal lip-detail model, else twin.mp4).
// 1. Real screens (Google's help page) per point, timed to his words through anchors tied to
//    sentence starts: the "October 9th" highlight and the plan table land as he says them.
// 2. The clip goes in as an avatar clip with his cloned voice (AI-twin labels on), with word
//    times for the captions, then the screens; the worker is paused so it is one render.
// Dry run by default: builds the scene clips and prints the plan.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { APP_DIR, WORK_DIR } from '../../../owner-paths.mjs';

const WORK = `${WORK_DIR}/video-A-gemini`;
const SCREENS = path.join(WORK, 'screens', 'frames');
const OUT = path.resolve(process.argv[2] ?? '');
const CLIP = path.resolve(process.argv[3] ?? '');
const SAVE = process.argv.includes('--save');
const ID = 'cnt_0muyvw1bi2a6c0eff4d';
const FPS = 25;
if (!fs.existsSync(path.join(OUT, 'sentences.json')) || !fs.existsSync(CLIP)) {
  console.error('Usage: node apply-gemini-oct9.mjs <twin run dir> <clip.mp4> [--save]');
  process.exit(2);
}
const BUILD = path.join(WORK, 'app-build');
fs.mkdirSync(BUILD, { recursive: true });

const sentences = JSON.parse(fs.readFileSync(path.join(OUT, 'sentences.json'), 'utf8'));
const { sceneStarts, seconds: total } = JSON.parse(fs.readFileSync(path.join(OUT, 'markers.json'), 'utf8'));
const sceneEnd = (i) => (i + 1 < sceneStarts.length ? sceneStarts[i + 1] : total);
const ofScene = (i) => sentences.filter((s) => s.scene === i);
// Sentence k of scene i: start / end as seconds from the scene's start.
const sent = (i, k) => ofScene(i)[k].start - sceneStarts[i];
const sentEnd = (i, k) => ofScene(i)[k].end - sceneStarts[i];

// gemini-oct9 (9 s): 0-1.5 page title; 3-6 the "without an AI subscription on October 9th" line
// highlighted (3.3-4.3); 7.5-9 the model availability table.
// gemini-plans (10 s): 0-3.5 the table's heading; 5-10 the plan rows.
const PLAN = {
  1: (end) => {
    // "Google ne apna support page update kiya hai." → title; "Free plan mein ab sirf Flash-Lite
    // model milega." → the 9 October line lights up; "Flash aur Pro ... hat jayenge." → the table.
    const s0 = sent(1, 0);
    const mid = s0 + 0.45 * (sentEnd(1, 0) - s0);
    return [{ clip: 'gemini-oct9', from: 0, to: end, anchors: [[0, 0], [mid - 0.2, 1.5], [mid + 0.3, 3.2], [sentEnd(1, 0), 6.0], [sent(1, 1), 7.5], [end, 9.0]] }];
  },
  2: (end) => [
    // Plans: the heading as he starts, the rows from "Pro model sirf AI Pro aur Ultra" on.
    { clip: 'gemini-plans', from: 0, to: end, anchors: [[0, 0], [0.6, 3.5], [sent(2, 0) + 0.55 * (sentEnd(2, 0) - sent(2, 0)), 5.0], [end, 10.0]] },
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
    const dir = path.join(SCREENS, seg.clip);
    const count = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).length;
    for (let f = Math.round(seg.from * FPS); f < Math.min(frames, Math.round(seg.to * FPS)); f += 1) {
      const c = Math.min(count - 1, Math.max(0, Math.round(clipTime(seg.anchors, f / FPS) * FPS)));
      lines.push(`file '${path.join(dir, `f${String(c).padStart(4, '0')}.png`).replace(/\\/g, '/')}'\nduration ${1 / FPS}`);
    }
  }
  const list = path.join(BUILD, `scene${i + 1}-frames.txt`);
  fs.writeFileSync(list, `${lines.join('\n')}\n`);
  const out = path.join(BUILD, `scene${i + 1}-screen.mp4`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-frames:v', String(frames), '-vf', `fps=${FPS},scale=1700:742:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-movflags', '+faststart', out]);
  return { out, seconds: dur };
}

// Caption words: the recogniser's stamps when it heard every word, else spread over the sentence
// in proportion to each word's length, marked `est` (estimated).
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
console.log(`twin: ${total.toFixed(1)} s, ${sceneStarts.length} scenes, ${words.length} caption words (${sentences.filter((s) => s.words).length}/${sentences.length} sentences heard; ${estimated} estimated → method ${method}); clip ${path.basename(CLIP)}`);
if (!SAVE) process.exit(0);

const { appClient } = await import(`file:///${APP_DIR}/scripts/creator/app-api.mjs`);
const call = await appClient();
const wasPaused = Boolean((await call('GET', '/api/ops')).ops?.paused?.worker);
if (!wasPaused) await call('POST', '/api/ops/pause', { component: 'worker', paused: true });
try {
  const markers = sceneStarts.slice(1).map((m) => m.toFixed(3)).join(',');
  const twin = await call('POST', `/api/assets?${new URLSearchParams({ kind: 'avatar_video', voice: 'clone', voice_consent: '1', usage_rights: 'owned', filename: `twin-gemini-oct9-${path.basename(CLIP)}`, content_id: ID, markers, background: 'original', focusY: '0.42' })}`, fs.readFileSync(CLIP), 'video/mp4');
  console.log('twin asset', twin.id, JSON.stringify(twin.applied ?? {}).slice(0, 160));
  console.log('transcript', JSON.stringify(await call('POST', `/api/assets/${twin.id}/transcript`, { source: 'Script words timed on the cloned narration (Hinglish recogniser stamps, else spread per sentence)', method, words })).slice(0, 200));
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
