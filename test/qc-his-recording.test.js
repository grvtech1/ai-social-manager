// The quality checks of a video from his own recording say only what is true of it: nothing about how a script is written, times
// measured and not guessed, and what is really wrong still said. Made-up words. What stops a video today still stops it.
import { defaultSettings, freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { newId, parseJson } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { promisedSeconds, seriesWithoutLength } from '../public/js/series-promise.js';
import { placeholderPackage } from '../src/content/recording-package.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { recordingCheck } from '../src/qc/recording.js';
import { hookLengthCheck, hookRehookCheck } from '../src/qc/hook.js';
import { askCheck, ownWordsOf, unheardCheck } from '../src/qc/own-words.js';
import { recordingChecks } from '../src/qc/recording-facts.js';
import { runQc } from '../src/qc/run.js';
import { recordingPackage } from './said-facts-seed.mjs';

// Sentences of the shape the walk met: one with no verb at all, a scrap, none that asks for anything.
const TALK = ['Aaj main batata hoon ki maine apna hafta ek hi page par kaise rakha.', 'Do chhote kaam, ek bada.', 'Ko.', 'Phir maine teen cheezein chuni aur likh di.', 'Bas yahi mera tareeka hai.'];

async function reportOf(pkg, { duration = 4 } = {}) {
  const db = freshDb();
  const item = createContentItem(db, { title: pkg.topic.title, series: 'ai-news', pillar: pkg.topic.pillar, language: 'hinglish' });
  const version = addVersion(db, item.id, pkg, { createdBy: 'import' });
  const id = newId('rnd');
  const dir = path.join(paths.media, item.id, id);
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, 'final.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=180x320:r=10', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000', '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', '-ar', '48000', '-movflags', '+faststart', video], { timeoutMs: 120_000 });
  const timings = JSON.stringify({ scenes: [], recording: { dark: 20, rawLufs: -30 } });
  db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha', ?, 'upload', ?, datetime('now'), datetime('now'))`, id, item.id, version.id, dir, video, duration, timings);
  await runQc({ db, settings: settingsFor(db), contentId: item.id, recheck: false });
  const checks = parseJson(db.get('SELECT checks_json FROM qc_reports WHERE content_id = ?', item.id).checks_json, []);
  return (id_) => checks.find((c) => c.id === id_);
}

test('the list of the walk: no line about how a script is written, no alarm over what was not measured, no OK asked for a missing ask', async () => {
  const { pkg } = recordingPackage(TALK);
  const of = await reportOf(pkg);
  for (const id of ['writing.spoken', 'writing.rhythm', 'hook.formula', 'content.language']) assert.equal(of(id), undefined, `${id} judges a script`);
  assert.equal(of('recording.quality').status, 'skipped', 'not measured is a quiet line');
  assert.match(of('recording.quality').detail, /^Not measured: the light on your face, the noise of the room/);
  assert.equal(of('content.cta').status, 'warn', 'advice, not a stop');
  assert.equal(of('content.cta').detail, 'You do not ask for anything at the end.');
  assert.equal(of('series.length'), undefined, 'no series that promises a length was picked');
});

test('a series he had before keeps its promise check, and it still needs his OK', async () => {
  const { pkg } = recordingPackage(TALK);
  const of = await reportOf({ ...pkg, topic: { ...pkg.topic, series: 'AI in Under a Minute' } }, { duration: 75.9 });
  assert.equal(of('series.length').status, 'fail');
});

test('a video made from a script keeps every one of these checks', async () => {
  const settings = defaultSettings();
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const of = await reportOf({ ...base, language: 'hinglish', scenes: base.scenes.filter((s) => s.role !== 'cta').map((s, i) => (i === 1 ? { ...s, narration: 'Do chhote kaam, ek bada.' } : s)) });
  assert.equal(of('writing.spoken').status, 'warn');
  assert.equal(of('content.cta').status, 'fail', 'a script without its ask still stops');
  assert.ok(of('hook.formula'));
});

test('two asks in one video of his still stop it', () => {
  const { pkg } = recordingPackage(TALK);
  const two = { ...pkg, scenes: pkg.scenes.map((s, i) => (i ? { ...s, role: 'cta' } : s)) };
  const fail = { id: 'content.cta', group: 'Craft', label: 'Exactly one CTA', status: 'fail', detail: '2 CTA scenes.', fix: 'x' };
  const db = freshDb();
  assert.equal(recordingChecks(db, 'c1', { ...two, claims: [{ id: 'k1' }] }, [fail])[0].status, 'fail');
});

test('an ask in his own words at the end is heard, in Roman letters and in Hindi, and a question asks too', () => {
  const base = { id: 'content.cta' };
  const ends = (last) => askCheck({ scenes: [{ narration: `Yeh pehli baat hai. ${last}` }] }, base).status;
  assert.equal(ends('Comment mein batao.'), 'pass');
  assert.equal(ends('आप क्या सोचते हैं मुझे बताइए।'), 'pass');
  assert.equal(ends('Aap kya karte ho?'), 'pass');
  for (const ask of ['Is video ko save karo.', 'Dost ko share kar do.', 'Comment karna mat bhoolna.', 'Save this for later.', 'Link in bio.', 'Follow for more.']) assert.equal(ends(ask), 'pass', ask);
  for (const told of ['Bas itna hi.', 'Phir maine file save kar di.', 'Is link se sab khul gaya.', 'Usne comment padha.']) assert.equal(ends(told), 'warn', told);
});

const lines = (list) => ({ engine: 'lines', lines: list.map(([text, start, end], i) => ({ id: `l${i}`, text, start, end })) });

test('his first sentence is measured, not guessed from its words', () => {
  const { pkg } = recordingPackage(TALK);
  const text = Array(22).fill('shabd').join(' ');
  const own = ownWordsOf(pkg, lines([[text, 0.1, 5.8], ['Aur ek baat.', 6, 7]]));
  assert.equal(own.firstSeconds, 5.8);
  const slow = hookLengthCheck(pkg, { seconds: own.firstSeconds, line: text });
  assert.equal(slow.status, 'warn');
  assert.match(slow.detail, /takes 5\.8 s \(22 words\)/);
  assert.equal(hookLengthCheck(pkg, { seconds: 3.1, line: Array(12).fill('shabd').join(' ') }).status, 'pass', 'twelve quick words are short enough');
  assert.equal(hookLengthCheck({ hooks: [{ text }], recommendedHook: 0 }).status, 'warn', 'a script is still counted by its words');
});

test('the second pull is looked for at its measured time', () => {
  const at = (start) => hookRehookCheck({ scenes: [] }, { said: [{ text: 'Pehli baat.', start: 0, end: 3 }, { text: 'Aur phir kya hua?', start, end: start + 2 }, { text: 'Bas.', start: 24, end: 25 }] });
  assert.equal(at(9).status, 'pass');
  assert.equal(at(17).status, 'warn');
  assert.equal(hookRehookCheck({ scenes: [] }, { said: [{ text: 'Kya?', start: 0, end: 9 }] }), null, 'a short video is not asked');
});

test('only what plays is read: a line he left out is not part of the video', () => {
  const { pkg } = recordingPackage(TALK);
  const id = pkg.takePlan.lines[1].id;
  const cut = { ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === id ? { ...l, status: 'dropped' } : l)) } };
  assert.ok(!ownWordsOf(cut).pkg.scenes.some((s) => s.narration.includes('Do chhote kaam')));
  assert.equal(ownWordsOf(packageFromIdea(getIdea('token-basics'), defaultSettings())), null);
});

test('speech without words is named with its length until he says what to do with it', () => {
  const { pkg } = recordingPackage(TALK);
  const [a, b] = pkg.takePlan.lines.slice(1, 3).map((l) => l.id);
  const withMarks = (mark) => ({ ...pkg, takePlan: { ...pkg.takePlan, marks: [a, b].map((lineId) => ({ lineId, ask: 'unheard', ...mark })),
    lines: pkg.takePlan.lines.map((l) => (l.id === a ? { ...l, status: 'dropped', start: 10, end: 17 } : l.id === b ? { ...l, status: 'dropped', start: 20, end: 27.2 } : l)) } });
  const found = unheardCheck(withMarks({}));
  assert.equal(found.status, 'warn');
  assert.match(found.detail, /^2 parts of what you said have no words \(14 s\)/);
  assert.equal(unheardCheck(withMarks({ cut: true })), null, 'he answered');
  assert.equal(unheardCheck(pkg), null);
});

test('the recording itself: a real fault warns with its number, all measured passes, a part not measured is quiet', () => {
  const good = { dark: 20, rawLufs: -20, speechDb: -18, floorDb: -50, youLuma: 120, roomLuma: 110 };
  assert.equal(recordingCheck(good).status, 'pass');
  assert.equal(recordingCheck({ ...good, floorDb: null }).status, 'skipped');
  const quiet = recordingCheck({ rawLufs: -41 });
  assert.equal(quiet.status, 'warn', 'a fault that was measured warns, whatever else was not');
  assert.match(quiet.detail, /-41/);
});

test('the app picks no series that promises a length for a recording', () => {
  assert.equal(promisedSeconds('AI in Under a Minute'), 60);
  assert.equal(promisedSeconds('AI in 30 Seconds'), 30);
  assert.equal(promisedSeconds('Two tips in 2 minutes'), 120);
  assert.equal(promisedSeconds('Tools in 45 secs'), 45);
  for (const none of ['Free vs. Paid', '3 Mini Projects', '5 Mindset Shifts', '7 Secrets']) assert.equal(promisedSeconds(none), 0, none);
  const settings = defaultSettings();
  assert.equal(promisedSeconds(placeholderPackage({ title: 'T', settings }).topic.series), 0);
  assert.equal(seriesWithoutLength([{ name: 'In a minute' }]), null);
  assert.equal(placeholderPackage({ title: 'T', settings: { ...settings, series: [{ id: 'a', name: 'In a minute' }] } }).topic.series, settings.brand.name);
});
