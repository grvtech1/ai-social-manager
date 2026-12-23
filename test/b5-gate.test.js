// B5 gate on a generated fixture (two made-up takes: a test picture, a tone exactly where each word is said), through
// the real planner, join, draft commands and section preview. It reads decoded files and saved drafts only: nothing is
// played in a browser, so this says nothing about playback on screen.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { withJobContext } from '../src/core/job-context.js';
import { newId } from '../src/core/util.js';
import { commandEditorDraft, getEditorDraft, redoEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { latestWindowPreview, renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { takesOf } from '../src/content/takes-job.js';
import { takeLevels } from '../src/edit/levels.js';
import { joinTakes } from '../src/media/assemble.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { savedTranscript } from '../src/media/transcript.js';
import { markInterruptedRenders } from '../src/ops/prune.js';
import { LINES, windowFixture } from './editor-window-fixture.js';

const NEEDS_FFMPEG = { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 240_000 };
const SHORT_PAUSE = 0.6; // inside a sentence: kept as he said it
const DEAD_AIR = 2.5; // between two sentences: shortened

/** Words 0.3 s long, 0.12 s apart, from t0; `pauses`: { wordIndex: the silence before that word }. */
function said(text, t0, pauses = {}) {
  let t = t0;
  return text.replace(/[.,]/g, '').split(' ').map((w, i) => {
    if (i) t += pauses[i] ?? 0.12;
    const word = { text: w, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 };
    t += 0.3;
    return word;
  });
}

async function takeFile(words, seconds) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('take')}.mp4`);
  const on = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=180x320:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*330*t)*(${on})':s=48000:d=${seconds}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  return file;
}

async function fixture() {
  const wordsA = [...said(LINES[0], 0.5, { 4: SHORT_PAUSE }), ...said(LINES[2], 9)];
  const first = said('July 18 ko test mein ye hua.', 0.6);
  const wordsB = [...first, ...said('Aur kisi ko pata nahi chala.', first.at(-1).end + DEAD_AIR)];
  const a = { file: await takeFile(wordsA, 13), words: wordsA, sha: newId('sha') };
  const b = { file: await takeFile(wordsB, 10), words: wordsB, sha: newId('sha') };
  return windowFixture({ files: { a, b }, settingsPatch: { production: { voice: { provider: 'upload' }, motion: 'none' }, hardware: { x264Preset: 'ultrafast' } } });
}

async function plan(f) {
  const pkg = getEditorDraft(f.db, f.item.id).project.package;
  const takeRows = Object.fromEntries(takesOf(f.db, f.item.id).map((t) => [t.id, t]));
  const { edit } = await planStoryJoin({ db: f.db, settings: f.settings, pkg, takeRows, transcriptOf: savedTranscript });
  return { edit, takeRows };
}

/** The silences (s) between the tones of the joined file, from its decoded sound in 10 ms steps. */
async function pausesOf(f, { edit, takeRows }) {
  const out = path.join(paths.tmp, `${newId('join')}.mp4`);
  const segments = edit.segments.map((s) => ({ file: takeRows[s.takeId].path, in: s.in, out: s.out, f0: s.f0, f1: s.f1, frames: s.frames }));
  const joined = await joinTakes({ segments, out, preset: 'ultrafast', speed: edit.speed });
  const levels = await takeLevels(joined.file);
  fs.rmSync(out, { force: true });
  const pauses = [];
  let last = -1;
  levels.forEach((db, k) => {
    if (db <= -30) return;
    if (last >= 0 && k - last > 1) pauses.push((k - last - 1) / 100);
    last = k;
  });
  return pauses;
}

const longest = (pauses, n) => [...pauses].sort((a, b) => b - a).slice(0, n);
const stored = (f) => getEditorDraft(f.db, f.item.id).project.package;

test('pauses: a short pause is kept in the joined sound, dead air is shortened; pauses.set undoes and redoes exactly', NEEDS_FFMPEG, async (t) => {
  const f = await fixture();
  const before = await plan(f);
  const pauses = await pausesOf(f, before);
  t.diagnostic(`longest pauses in the joined sound: ${longest(pauses, 4).join(', ')} s`);
  assert.ok(pauses.some((p) => Math.abs(p - SHORT_PAUSE) <= 0.07), `the ${SHORT_PAUSE} s pause is kept: ${longest(pauses, 4)}`);
  assert.ok(longest(pauses, 1)[0] < 1, `the ${DEAD_AIR} s of dead air is shortened: longest ${longest(pauses, 1)[0]} s`);

  const original = stored(f);
  const set = commandEditorDraft(f.db, f.item.id, f.rev, { type: 'pauses.set', face: 0.6 });
  const tighter = await pausesOf(f, await plan(f));
  const total = (list) => list.reduce((x, y) => x + y, 0);
  t.diagnostic(`total silence between words: ${total(pauses).toFixed(2)} s, with pauses.set 0.6: ${total(tighter).toFixed(2)} s`);
  assert.ok(total(tighter) < total(pauses) - 0.1, 'the smaller pause scale shortens the silences');

  const undone = undoEditorDraft(f.db, f.item.id, set.rev);
  assert.deepEqual(stored(f), original, 'undo gives back the package exactly');
  assert.deepEqual((await plan(f)).edit.segments, before.edit.segments, 'and the same parts, so the same pauses');
  redoEditorDraft(f.db, f.item.id, undone.rev);
  assert.deepEqual(stored(f), set.project.package, 'redo gives back the change');
});

const run = (f, rev, deps = {}) => renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev, from: 0, length: 8, deps });
const leftovers = (f) => ({
  rows: f.db.get('SELECT COUNT(*) AS n FROM renders WHERE content_id = ?', f.item.id).n,
  work: fs.readdirSync(paths.tmp).filter((n) => n.startsWith('window-preview-')).length,
  kept: fs.readdirSync(path.join(paths.media, f.item.id, 'window-preview')).filter((n) => n.endsWith('.mp4')).length,
});

test('section preview: a cancel mid-render leaves the last good preview and nothing else; an edit made meanwhile is kept and the next preview is new', NEEDS_FFMPEG, async (t) => {
  const f = await fixture();
  const good = await run(f, f.rev);
  const clean = leftovers(f);

  // Cancel: the job's signal aborts while the next section (a faster pace, so it is new work) is being rendered.
  const rev = commandEditorDraft(f.db, f.item.id, f.rev, { type: 'pace.set', speed: 1.04 }).rev;
  const stop = new AbortController();
  const render = async (args) => {
    // cancel as soon as the render has filed its row, so there is something to leave behind
    const watch = setInterval(() => {
      if (!f.db.get('SELECT 1 AS x FROM renders WHERE content_id = ?', f.item.id)) return;
      clearInterval(watch);
      stop.abort(new Error('cancelled by him'));
    }, 5);
    try {
      return await renderContent(args);
    } finally {
      clearInterval(watch);
    }
  };
  const scope = { signal: stop.signal, active: true, ownsLease: () => true };
  await assert.rejects(withJobContext(scope, () => run(f, rev, { render })), /cancelled by him/);
  assert.equal(latestWindowPreview(f.item.id).url, good.url, 'the last good preview is still the one shown');
  // Writes are fenced once a job is cancelled, so its unfinished row stays until the app's next start; its files go.
  const after = leftovers(f);
  assert.deepEqual([after.work, after.kept], [clean.work, clean.kept], 'no work folder or extra file is left');
  const rows = f.db.all('SELECT status, dir FROM renders WHERE content_id = ?', f.item.id);
  assert.equal(rows.length, 1, 'the cancel came while the render had a row');
  assert.deepEqual([rows[0].status, fs.existsSync(rows[0].dir)], ['range_previewing', false]);
  assert.equal(markInterruptedRenders(f.db), 1, 'the start-up sweep closes it');

  // An edit while the preview renders: the preview is of the draft it was asked for, the edit is saved on top.
  let newer = null;
  const during = await run(f, rev, {
    render: async (args) => {
      newer = commandEditorDraft(f.db, f.item.id, rev, { type: 'pace.set', speed: 1 }).rev;
      return renderContent(args);
    },
  });
  assert.equal(during.reused, false);
  assert.equal(getEditorDraft(f.db, f.item.id).rev, newer, 'the edit made during the preview is not lost');
  assert.equal(stored(f).editSettings?.speed ?? 1, 1);
  await assert.rejects(run(f, rev), (err) => err.status === 409, 'the old draft can no longer be asked for');
  const next = await run(f, newer);
  assert.equal(next.reused, false);
  assert.notEqual(next.key, during.key, 'the newer draft gets its own preview, not the older one again');
  t.diagnostic(`section previews: ${good.seconds} s, ${during.seconds} s, ${next.seconds} s`);
});
