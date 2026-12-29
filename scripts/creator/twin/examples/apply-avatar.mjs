// Put an avatar video with no screen recordings together in the app: the clip goes in as an
// avatar clip with his cloned voice (AI-twin labels on) and the caption words (asr-words.mjs).
//   node apply-avatar.mjs <content id> <twin run dir> <clip.mp4> <transcript-words.json> [--save]
// <twin run dir> gives markers.json (the scene starts the app cuts at). Dry run by default.
import fs from 'node:fs';
import path from 'node:path';
import { APP_DIR } from '../../../owner-paths.mjs';

const [ID, RUN, CLIP, WORDS] = process.argv.slice(2, 6).map((x, i) => (i === 0 ? x : path.resolve(x ?? '')));
const SAVE = process.argv.includes('--save');
if (!ID || !fs.existsSync(path.join(RUN, 'markers.json')) || !fs.existsSync(CLIP) || !fs.existsSync(WORDS)) {
  console.error('Usage: node apply-avatar.mjs <content id> <twin run dir> <clip.mp4> <transcript-words.json> [--save]');
  process.exit(2);
}
const { sceneStarts, seconds } = JSON.parse(fs.readFileSync(path.join(RUN, 'markers.json'), 'utf8'));
const words = JSON.parse(fs.readFileSync(WORDS, 'utf8'));
const est = words.filter((w) => w.est).length;
const method = est === 0 ? 'asr' : est === words.length ? 'estimated' : 'mixed';
console.log(`${ID}: ${seconds.toFixed(1)} s, ${sceneStarts.length} scenes, ${words.length} caption words (${est} estimated → ${method}); clip ${path.basename(CLIP)}`);
if (!SAVE) process.exit(0);

const { appClient } = await import(`file:///${APP_DIR}/scripts/creator/app-api.mjs`);
const call = await appClient();
const wasPaused = Boolean((await call('GET', '/api/ops')).ops?.paused?.worker);
if (!wasPaused) await call('POST', '/api/ops/pause', { component: 'worker', paused: true });
try {
  const markers = sceneStarts.slice(1).map((m) => m.toFixed(3)).join(',');
  const twin = await call('POST', `/api/assets?${new URLSearchParams({ kind: 'avatar_video', voice: 'clone', voice_consent: '1', usage_rights: 'owned', filename: `twin-${ID}-${path.basename(CLIP)}`, content_id: ID, markers, background: 'original', focusY: '0.42' })}`, fs.readFileSync(CLIP), 'video/mp4');
  console.log('twin asset', twin.id, JSON.stringify(twin.applied ?? {}).slice(0, 160));
  const source = method === 'asr' ? 'Whisper large-v3 word times (Kaggle, deleted after)' : 'Whisper large-v3 (Kaggle, deleted after); grouped or unheard words marked estimated';
  console.log('transcript', JSON.stringify(await call('POST', `/api/assets/${twin.id}/transcript`, { source, method, words })).slice(0, 200));
  const now = (await call('GET', `/api/content/${ID}`)).version;
  console.log('version', now.version_no, JSON.stringify(now.package.presenter), JSON.stringify(now.package.disclosures));
} finally {
  if (!wasPaused) {
    await call('POST', '/api/ops/pause', { component: 'worker', paused: false });
    console.log('worker running again');
  } else console.log('worker left paused, as it was');
}
