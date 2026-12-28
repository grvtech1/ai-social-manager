// "Show something real over the words" in real finished videos (src/media/over-draw.js, over-piece.js). The made-up recording
// of the insert trace, whose every frame carries its own number, gets made-up clips that carry theirs, and two pictures; the
// finished video is read back frame by frame. One video holds the cases: words before the first ones are cut, a faster part,
// a speed that changes inside the words, a word cut inside them, the second telling of a repeated sentence, words of another
// take, a clip shorter than its words, and a sentence that is gone altogether. Heavy: it joins and renders.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { sha256File } from '../src/core/util.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { fileInserts } from '../src/content/edit-inserts.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { clipGeometry } from '../src/media/insert-overlay.js';
import { halfOf } from '../src/media/over-captions.js';
import { overRuns, slideOf } from '../src/media/over-draw.js';
import { renderContent, renderFingerprints } from '../src/media/render.js';
import { assertBt709, near, PHONE, RED, redStill, shown } from './colour-helpers.js';
import { FPS, buildScenario, decode, readAll, runsWhere, skipUnlessFfmpeg, structureCommands, traceSettings } from './insert-trace-fixture.js';
import { addFile } from './over-words-fixture.js';
import { scanOf } from './room-fixture.js';
import { overWordsCheck } from '../src/qc/over-words.js';
import { hisPlace } from '../public/v5/features/edit/place.rule.js';
import { seamFor, SLIDE, slideAt } from '../public/v5/features/edit/over.shape.js';
import { colourIn, halvesAt, loudness, numberedClip, numberIn, TONE, WHOLE } from './over-words-video.js';

const skip = skipUnlessFfmpeg();
const LONG = { seconds: 8, offset: 1536 }; // the numbers of its frames: 1536 to 1775
const SHORT = { seconds: 0.8, offset: 1800 }; // 24 frames
const OTHER = { seconds: 8, offset: 1280 };
const HEAD = scanOf({ hair: 800, face: 1152, seconds: 120 }); // where a head would be in the made-up picture
const CUT_PAUSE = 9; // over-draw.js: the most frames of a cut's own pause that a file takes
const REUSED = 'picture over his words: reused from an earlier render';
const finishJobs = (db) => db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running', 'paused')");

test('his files over his words are in the finished video: on the frames of the words, in step, without a jump back', { skip, timeout: 1_800_000 }, async (t) => {
  Object.assign(process.env, { ASM_STAGE_CACHE: 'on', ASM_STAGE_MARGIN_BYTES: '0' });
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'over-words-'));
  t.after(() => {
    process.env.ASM_STAGE_CACHE = 'off';
    delete process.env.ASM_STAGE_MARGIN_BYTES;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const s = await buildScenario({ dir, settingsPatch: traceSettings({ cards: false }) });
  s.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.takeFace', json(?)) WHERE kind = 'take_video'", JSON.stringify(HEAD));
  const file = async (id, kind, made, more = {}) => addFile(s.db, null, id, kind, { file: made, onDisk: false, sha: await sha256File(made), name: path.basename(made), ...more });
  await file('ast_long', 'stock_video', await numberedClip(dir, 'long', LONG), { seconds: LONG.seconds });
  await file('ast_short', 'stock_video', await numberedClip(dir, 'short', SHORT), { seconds: SHORT.seconds });
  await file('ast_other', 'stock_video', await numberedClip(dir, 'other', OTHER), { seconds: OTHER.seconds });
  await file('ast_red', 'image', await redStill(path.join(dir, 'red.png'), '900x1600'));

  let { rev } = s;
  const step = (command) => { rev = commandEditorDraft(s.db, s.item.id, rev, command).rev; };
  /** His file over words `first` to `last` of a line of the script. */
  const put = (take, line, first, last, over) => {
    const at = s.lay[take].index[line].first;
    step({ type: 'insert.set', takeId: s.takes[take], fromWord: at + first, toWord: at + last, look: 'file', file: { start: 0, place: 'full', ...over } });
  };
  put('A', 'hook:2', 3, 5, { assetId: 'ast_long', start: 1 }); // the words before them are cut
  put('A', 'ctx:1', 1, 8, { assetId: 'ast_long', start: 2.5, place: 'above' }); // a faster part
  put('A', 'ctx:2', 1, 5, { assetId: 'ast_red', place: 'print' }); // the speed changes inside the words
  put('A', 'ctx:3', 1, 5, { assetId: 'ast_long' }); // one word inside them is cut
  put('A', 'cta:1', 0, 4, { assetId: 'ast_red' }); // the second telling of the same sentence
  put('B', 'cta:2', 1, 5, { assetId: 'ast_short' }); // another take, and a clip shorter than the words
  for (const command of structureCommands(s)) step(command);
  step({ type: 'line.decision', lineId: 'ctx:4', decision: 'drop' });
  const applied = applyEditorDraft(s.db, s.settings, s.item.id, rev);
  const joined = await joinPlannedTakes({ db: s.db, settings: s.settings, contentId: s.item.id, editorVersionId: applied.version.id });
  finishJobs(s.db);

  const clip = s.db.get('SELECT * FROM assets WHERE id = ?', joined.assetId);
  const talk = readAll(await decode(clip.path, dir, 'joined')); // what stood there before: his own frame numbers
  const pkg = () => currentVersion(s.db, s.item.id).package;
  // The editor asks him to take a file off before its sentence goes; a video that was planned anew can still carry one.
  const gone = s.lay.A.index['ctx:4'];
  const [begins, ends] = [s.lay.A.words[gone.first].start, s.lay.A.words[gone.last].end];
  const planned = pkg();
  const left = { takeId: s.takes.A, fromWord: gone.first, toWord: gone.last, from: begins, to: ends, look: 'file', by: 'owner', file: { assetId: 'ast_red', start: 0, place: 'full' } };
  addVersion(s.db, s.item.id, { ...planned, presenter: { ...planned.presenter, assetId: joined.assetId }, editSettings: { ...planned.editSettings, inserts: [...planned.editSettings.inserts, left] } }, { createdBy: 'test' });
  const { runs, left: without } = overRuns(clipGeometry(clip), fileInserts(pkg()));
  const runOf = (line) => runs.find((r) => r.insert.takeId === s.takes[line === 'cta:2' ? 'B' : 'A'] && r.insert.fromWord >= s.lay[line === 'cta:2' ? 'B' : 'A'].index[line].first && r.insert.fromWord <= s.lay[line === 'cta:2' ? 'B' : 'A'].index[line].last);
  const render = async () => {
    const logs = [];
    const made = await renderContent({ db: s.db, secrets: null, settings: getSettings(s.db), contentId: s.item.id, force: true, log: (m) => logs.push(m) });
    const row = s.db.get('SELECT * FROM renders WHERE id = ?', made.renderId);
    return { ...row, logs, timings: JSON.parse(row.timings_json) };
  };
  const half = halfOf(getSettings(s.db), hisPlace({ iw: 1080, ih: 1920, focusY: 0.6, face: { faceY: 0.6, headTop: 800 / 1920, neck: 1380 / 1920 } })); // the head of HEAD
  /** Where the clip and he are at frame k of a run above him; the clip only once the rows with its number have come in. */
  const halves = (run, k) => {
    const { upper, lower } = halvesAt(half, slideAt(k - run.from, run.to - run.from, slideOf(run, { startsAt: 0, total: talk.length, runs })));
    return { lower, upper: upper.y + 0.55 * upper.h > 0 ? upper : null };
  };
  let first;
  let frames;

  await t.test('the plan: one run each, none for the sentence that is gone', () => {
    assert.equal(fileInserts(pkg()).length, 7, 'all are kept in the video\'s data');
    assert.equal(runs.length, 6);
    assert.deepEqual(without.map((l) => [l.insert.fromWord, l.why]), [[gone.first, 'all-cut']]);
  });

  await t.test('the runs are the frames on which the words are said in the joined clip (its marker bands), or reach the cut beside them', () => {
    // the fixture marks the same words in his own picture: C2 hook:2, C4b ctx:2, C4a ctx:3, C3 ctx:1, C5 cta:1
    for (const [line, mark] of [['hook:2', 'C2'], ['ctx:1', 'C3'], ['ctx:2', 'C4b'], ['ctx:3', 'C4a'], ['cta:1', 'C5']]) {
      const { from, to } = runOf(line);
      const [[a, b]] = runsWhere(talk, (f) => f.marker === mark);
      assert.ok(from <= a + 1 && from >= a - CUT_PAUSE - 1 && to >= b - 1 && to <= b + CUT_PAUSE + 1, `${line}: ${from} to ${to}, the words are said on ${a} to ${b}`);
    }
  });

  await t.test('the finished video: every frame is his own picture, or the right frame of the right file', async () => {
    first = await render();
    const { buf, count } = await decode(first.video_path, dir, 'first');
    frames = { buf, count };
    assert.equal(count, talk.length, `as long as before${first.logs.slice(-8).join('\n')}`);
    const wrong = [];
    const same = (k, what, got, wanted) => { if (got !== wanted) wrong.push(`frame ${k}, ${what}: ${got}, expected ${wanted}`); };
    const clipFrame = ({ insert, skip: played, from }, k, { seconds, offset }) => offset + Math.min(Math.round(insert.file.start * FPS) + played + (k - from), Math.round(seconds * FPS) - 1);
    for (let k = 0; k < count; k += 1) {
      const run = runs.find((r) => k >= r.from && k < r.to);
      if (!run) same(k, 'he alone', numberIn(buf, k), talk[k].code);
      else if (run.insert.file.place === 'print') same(k, 'he under the print', numberIn(buf, k), talk[k].code);
      else if (run.insert.file.place === 'above') {
        const { upper, lower } = halves(run, k);
        if (upper) same(k, 'the clip above', numberIn(buf, k, upper), clipFrame(run, k, LONG));
        same(k, 'he below', numberIn(buf, k, lower), talk[k].code);
      } else if (run.insert.file.assetId === 'ast_red') same(k, 'the picture', numberIn(buf, k), -1);
      else same(k, 'the clip', numberIn(buf, k), clipFrame(run, k, run.insert.file.assetId === 'ast_long' ? LONG : SHORT));
    }
    assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} of ${count} frames are wrong`);
  });

  await t.test('the clip with a cut inside its words goes on, and the short one holds its last picture', () => {
    const inside = runOf('ctx:3');
    const cut = talk.findIndex((f, k) => k > inside.from && k < inside.to && f.code - talk[k - 1].code > 2);
    assert.ok(cut > 0, 'his own picture jumps there');
    assert.equal(numberIn(frames.buf, cut) - numberIn(frames.buf, cut - 1), 1, 'the clip does not');
    const short = runOf('cta:2');
    assert.ok(short.to - short.from > SHORT.seconds * FPS + 10, 'the words are longer than the clip');
    assert.equal(numberIn(frames.buf, short.to - 1), SHORT.offset + SHORT.seconds * FPS - 1);
  });

  await t.test('the colours are those of his file, full and as a print, and the video says BT.709', async () => {
    await assertBt709(first.video_path);
    const full = runOf('cta:1');
    const print = runOf('ctx:2');
    near(await shown(first.video_path, PHONE, 540, 900, full.from + 3), 'the picture that fills the video', RED, 6);
    near(await shown(first.video_path, PHONE, 540, 480, print.from + 3), 'the print above his head', RED, 6);
    const paper = colourIn(frames.buf, print.from, { x: 60, y: 300, w: 60, h: 60 });
    assert.ok(Math.abs(paper[0] - RED[0]) > 20 || Math.abs(paper[1] - RED[1]) > 20, 'the print does not fill the whole width');
  });

  await t.test('his voice goes on under them, and the sound of the clips is not heard', async () => {
    const { from, to } = runOf('ctx:1');
    const heard = await loudness(first.video_path, 330, [from / FPS, to / FPS]);
    assert.ok(heard > -40, `the words are heard: ${heard} dB`);
    const file = s.db.get("SELECT path FROM assets WHERE id = 'ast_long'").path;
    assert.ok(await loudness(file, TONE, [0, 4]) > -30, 'the clip has a loud tone of its own');
    // His tone is switched on and off with every word, which reaches a little into every pitch: the clip may add nothing to that.
    const whole = [0, talk.length / FPS];
    const beside = async (video) => (await loudness(video, TONE, whole)) - (await loudness(video, 330, whole));
    const [finished, spoken] = [await beside(first.video_path), await beside(clip.path)];
    assert.ok(finished < spoken + 3, `none of it is in the video: ${finished} dB beside his voice, ${spoken} dB in the talk alone`);
  });

  await t.test('the record of the render names what was drawn and what was left out', () => {
    const { key, drawn } = first.timings.overWords;
    assert.equal(key.files.length, 3, 'the files it uses: long, red and short');
    assert.deepEqual(drawn.map((d) => [d.place, d.at, d.seconds]), runs.map((r) => [r.insert.file.place, Math.round((r.from / FPS) * 1000) / 1000, Math.round(((r.to - r.from) / FPS) * 1000) / 1000]));
    assert.ok(first.logs.some((m) => /left out: no word of it is left in the video/.test(m)));
    assert.ok(JSON.parse(first.assets_json).some((a) => a.assetId === 'ast_long'), 'the files are among what the video uses');
  });

  await t.test('a section of it, made from the draft: every frame is that of the finished video', async () => {
    const draft = getEditorDraft(s.db, s.item.id);
    const from = runOf('ctx:1').from / FPS + 0.2;
    const out = await renderEditorWindowPreview({ db: s.db, secrets: null, settings: getSettings(s.db), contentId: s.item.id, rev: draft.rev, from, length: 8, log: () => {} });
    const { buf, count } = await decode(path.join(paths.media, s.item.id, 'window-preview', `${out.key}.mp4`), dir, 'section');
    const f0 = Math.round(out.from * FPS);
    assert.ok(runs.filter((r) => r.from >= f0 && r.to <= f0 + count).length >= 2, `it holds several of them: ${f0} to ${f0 + count}`);
    const wrong = [];
    for (let k = 0; k < count; k += 1) {
      const above = runs.find((r) => r.insert.file.place === 'above' && f0 + k >= r.from && f0 + k < r.to);
      const there = above ? halves(above, f0 + k) : { lower: WHOLE };
      const here = above && above.from < f0 ? halves({ ...above, from: f0 - SLIDE }, f0 + k) : there; // it was there before the section begins
      for (const part of Object.keys(there).filter((x) => there[x])) {
        const [got, wanted] = [numberIn(buf, k, here[part]), numberIn(frames.buf, f0 + k, there[part])];
        if (got !== wanted) wrong.push(`frame ${k}: ${got}, in the finished video ${wanted}`);
      }
    }
    assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} of ${count} frames are not those of the finished video`);
  });

  await t.test('another caption: the pieces are not made again, and the caption goes to the seam while the clip stands above him', async () => {
    const { from, to } = runOf('ctx:1');
    const at = (k) => Math.round((k / FPS) * 1000) / 1000;
    const now = pkg();
    addVersion(s.db, s.item.id, { ...now, editSettings: { ...now.editSettings, captions: { cues: [{ start: at(from - 20), end: at(from + 40), text: 'before it and then on the seam' }, { start: at(to + 2), end: at(to + 22), text: 'after it' }] } } }, { createdBy: 'test' });
    const second = await render();
    assert.equal(second.logs.filter((m) => m === REUSED).length, runs.length, second.logs.filter((m) => /picture over/.test(m)).join('\n'));
    assert.notEqual(second.fingerprint, first.fingerprint);
    const said = fs.readFileSync(second.ass_path, 'utf8').split(/\r?\n/).filter((line) => line.startsWith('Dialogue:')).map((line) => ({ start: line.split(',')[1], margin: Number(line.split(',')[7]) }));
    const seams = said.filter((line) => line.margin === 1920 - seamFor(half, { iw: 1080, ih: 1920 }).captionBottom);
    assert.ok(said.length >= 3 && seams.length >= 1 && seams.length < said.length, JSON.stringify(said));
  });

  await t.test('another file in the place of one: a new fingerprint and one new piece, the others stay', async () => {
    const before = renderFingerprints(s.db, getSettings(s.db), s.item.id);
    const now = pkg();
    const line = s.lay.A.index['hook:2'].first + 3;
    addVersion(s.db, s.item.id, { ...now, editSettings: { ...now.editSettings, inserts: now.editSettings.inserts.map((i) => (i.takeId === s.takes.A && i.fromWord === line ? { ...i, file: { ...i.file, assetId: 'ast_other' } } : i)) } }, { createdBy: 'test' });
    assert.notDeepEqual(renderFingerprints(s.db, getSettings(s.db), s.item.id), before);
    const third = await render();
    assert.equal(third.logs.filter((m) => m === REUSED).length, runs.length - 1);
    const { buf } = await decode(third.video_path, dir, 'third');
    const { from } = runOf('hook:2');
    assert.equal(numberIn(buf, from, WHOLE), OTHER.offset + FPS, 'the other file, from the same second');
  });
  await t.test('while his face is not measured the print stands above him, and Check finds it in the video', async () => {
    s.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.takeFace') WHERE kind = 'take_video'");
    const without = await render();
    const place = (r) => r.timings.overWords.drawn.map((d) => d.place);
    assert.ok(place(first).includes('print'));
    assert.deepEqual(place(without), place(first).map((p) => (p === 'print' ? 'above' : p)));
    const said = overWordsCheck({ db: s.db, settings: getSettings(s.db), version: currentVersion(s.db, s.item.id), render: without });
    assert.match(said.detail, /^Not in this video: "[^"]*" \(red\.png\): the sentence is not in the video\.$/, 'only the one whose sentence is gone');
  });
});
