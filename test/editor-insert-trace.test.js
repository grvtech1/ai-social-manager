// B1 / S0: does an editor insert (a card on his words) reach the final video frames, and on the right ones? Layered:
//   L2 (ffmpeg only): plan + join the two-take fixture; the mapper's span of every insert == the marker run in the joined clip.
//   L3 (heavy: renders): the master (join, an insert-only Apply, renderContent), the section, the switch OFF, an approved video.
// Every case has a real insert. The pass condition is read from pixels (decoded frame numbers, marker runs, card runs).
// Heavy: run it only from the lead's single heavy queue (TEMP/TMP/TMPDIR on D:), see plan section 4. Before the fix the
// card cases fail on purpose (the RED fact: nothing draws an insert yet).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { joinTakes } from '../src/media/assemble.js';
import { renderContent } from '../src/media/render.js';
import { joinPart } from '../src/edit/speed-ranges.js';
import { windowOf } from '../src/edit/window.js';
import { insertSpans } from '../src/edit/insert-spans.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import {
  CARD_ON, CASES, FPS, TAKE_B_CODE_OFFSET, TAKE_B_OFFSET, assertRegionsApart, buildScenario, cardBox, decode, frameCount, geometryOf, insertCommand,
  readAll, runsWhere, skipUnlessFfmpeg, structureCommands,
} from './insert-trace-fixture.js';

const skip = skipUnlessFfmpeg();
// The render reads the card as one flat colour in its box (the test seam of src/media/insert-overlay.js: solidTestCard); every render of this file.
process.env.ASM_TEST_INSERT_CARD_SOLID = '1';
const TOL = 1; // frames per edge (the repo's bound, editor-window-join.test.js:75)
const keyOf = (i) => `${i.takeId}:${i.fromWord}`;
const runOf = (spans) => spans.map((s) => [s.startFrame, s.endFrame]);

/** actual and expected runs [start, end) agree: same count, each edge within `tol` frames. */
function assertSameRuns(actual, expected, label, tol = TOL) {
  assert.equal(actual.length, expected.length, `${label}: ${actual.length} run(s) ${JSON.stringify(actual)}, expected ${expected.length} ${JSON.stringify(expected)}`);
  actual.forEach((run, i) => {
    assert.ok(Math.abs(run[0] - expected[i][0]) <= tol && Math.abs(run[1] - expected[i][1]) <= tol, `${label}: run ${i} is ${JSON.stringify(run)}, expected ${JSON.stringify(expected[i])} (+/-${tol})`);
  });
}
/** Every job of the fixture's video is done (the trace calls the job bodies itself; nothing else may block an Apply). */
const finishJobs = (db) => db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running', 'paused')");
/** The last 40 lines of a render's log, to end a failure message with. */
const logTail = (logs) => `\nrender log (last 40 lines):\n${logs.slice(-40).join('\n')}`;

test('the trace writes only on D: and its regions do not overlap', { skip }, () => {
  assert.match(paths.data, /^D:/i, `paths.data is ${paths.data}: run with TEMP, TMP and TMPDIR on D: (the lead's heavy-run command)`);
  assert.match(paths.tmp, /^D:/i, `paths.tmp is ${paths.tmp}: run with TEMP, TMP and TMPDIR on D:`);
  assertRegionsApart({ production: { safeArea: { top: 0 } } });
});

test('insert trace: the cards reach the frames they belong to', { skip, timeout: 1_800_000 }, async (t) => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'insert-trace-'));
  try {
    const s = await buildScenario({ dir });
    const box = cardBox(s.settings);
    assertRegionsApart(s.settings);
    const withInsert = CASES.filter((c) => !c.noInsert);
    let rev = s.rev;
    const state = {};
    const step = (command) => { rev = commandEditorDraft(s.db, s.item.id, rev, command).rev; };

    await t.test('calibration: each take file decodes to its own frame numbers and markers, with no card (the noise floor)', async () => {
      const [a, b] = [await decode(s.files.A, dir, 'cal-a'), await decode(s.files.B, dir, 'cal-b')];
      const [fa, fb] = [readAll(a, box), readAll(b, box)];
      fa.forEach((f, k) => assert.ok(f.ok && f.code === k, `take A frame ${k}: read ${f.code} (ok ${f.ok})`));
      fb.forEach((f, k) => assert.ok(f.ok && f.code === TAKE_B_CODE_OFFSET + k, `take B frame ${k}: read ${f.code} (ok ${f.ok})`));
      for (const c of CASES) {
        const w = s.lay.windows[c.id];
        const frames = w.take === 'A' ? fa : fb;
        assertSameRuns(runsWhere(frames, (f) => f.marker === c.id), [[Math.floor(w.from * FPS + 1e-6), Math.ceil(w.to * FPS - 1e-6)]], `marker ${c.id} on the take file`);
      }
      const floor = Math.max(...fa.map((f) => f.card), ...fb.map((f) => f.card));
      t.diagnostic(`noise floor: the most card colour in any take frame is ${(floor * 100).toFixed(1)}% (a card needs ${CARD_ON * 100}%)`);
      assert.ok(floor < 0.2, `the plain picture shows ${(floor * 100).toFixed(0)}% of the card colour in the card box: pick another card colour`);
    });

    await t.test('structure: his edits applied, the takes joined (the joined clip, the planned frames exactly)', async () => {
      for (const command of structureCommands(s)) step(command);
      const applied = applyEditorDraft(s.db, s.settings, s.item.id, rev);
      rev = applied.draft.rev;
      assert.equal(applied.rejoining, true, 'the take plan changed, so the join is asked for');
      const joined = await joinPlannedTakes({ db: s.db, settings: s.settings, contentId: s.item.id, editorVersionId: applied.version.id });
      finishJobs(s.db);
      state.joinedId = joined.assetId;
      state.clip = s.db.get('SELECT path FROM assets WHERE id = ?', joined.assetId).path;
      const { edit } = await geometryOf(s, getEditorDraft(s.db, s.item.id).project.package);
      state.total = edit.segments.reduce((n, g) => n + g.frames, 0);
      assert.equal(await frameCount(state.clip), state.total, 'the joined clip has exactly the planned frames');
      t.diagnostic(`joined clip: ${state.total} frames = ${(state.total / FPS).toFixed(2)} s, ${edit.segments.length} parts`);
    });

    await t.test('inserts: one real insert on each case line', () => {
      for (const c of withInsert) step(insertCommand(s, c));
      const inserts = getEditorDraft(s.db, s.item.id).project.package.editSettings.inserts;
      assert.equal(inserts.length, withInsert.length);
    });

    await t.test('L2: the mapper span of every insert is the marker run in the joined clip (frame by frame, +/-1 per edge)', async () => {
      const pkg = getEditorDraft(s.db, s.item.id).project.package;
      const { geometry } = await geometryOf(s, pkg);
      state.geometry = geometry;
      state.inserts = pkg.editSettings.inserts;
      state.spans = insertSpans(geometry, state.inserts);
      const joined = readAll(await decode(state.clip, dir, 'joined'));
      state.joinedFrames = joined;
      assert.equal(joined.length, state.total);
      joined.forEach((f, k) => assert.ok(f.ok, `joined frame ${k}: the code bands cannot be read`));
      // Every case runs (and the decoy check after them); the failures are listed together at the end.
      const failures = [];
      const collect = (check) => { try { check(); } catch (error) { failures.push(error.message); } };
      for (const c of withInsert) {
        collect(() => {
          const w = s.lay.windows[c.id];
          const mine = state.spans.filter((x) => x.key === `${s.takes[w.take]}:${w.firstWord}`);
          assert.ok(mine.every((x) => !x.dropped), `${c.id}: the mapper dropped it: ${JSON.stringify(mine)}`);
          const marker = runsWhere(joined, (f) => f.marker === c.id);
          t.diagnostic(`${c.id} (${c.what}): marker ${JSON.stringify(marker)}, mapper ${JSON.stringify(runOf(mine))}, frames ${joined[marker[0]?.[0]]?.code}..${joined[marker[0]?.[1] - 1]?.code}`);
          assertSameRuns(runOf(mine), marker, `${c.id}: mapper span vs marker run`);
        });
      }
      const decoy = runsWhere(joined, (f) => f.marker === 'decoy');
      collect(() => assert.equal(decoy.length, 1, 'the decoy marker is in the joined clip once'));
      assert.equal(failures.length, 0, `${failures.length} L2 check(s) failed:\n${failures.join('\n')}`);
    });

    await t.test('L2: rate, clock and edges', () => {
      const span = (id) => state.spans.find((x) => x.key === `${s.takes[s.lay.windows[id].take]}:${s.lay.windows[id].firstWord}`);
      const w3 = s.lay.windows.C3;
      const anchor = (w3.to - w3.from) * FPS;
      const len = span('C3').endFrame - span('C3').startFrame;
      assert.ok(Math.abs(len - anchor / 1.25) <= 1.5, `C3: ${len} frames for an anchor of ${anchor.toFixed(1)} frames at 1.25x (the pace 1.05 must not multiply it: that would be ${(anchor / 1.25 / 1.05).toFixed(1)})`);
      const unshifted = insertSpans({ ...state.geometry, shifts: {} }, state.inserts).find((x) => x.key === span('C1b').key);
      assert.equal(state.geometry.shifts[s.takes.B], TAKE_B_OFFSET, 'take B is shifted by its sound offset');
      assert.ok(span('C1b').startFrame - unshifted.startFrame >= 3, `C1b: the shift must matter (3-4 frames): shifted ${span('C1b').startFrame}, unshifted ${unshifted.startFrame}`);
      assert.ok(span('C1').startFrame <= 1, `C8: the first insert starts on the clip's first frame (${span('C1').startFrame})`);
      assert.ok(span('C1b').endFrame >= state.total - 3, `C8: the last insert ends on the clip's last frame (${span('C1b').endFrame} of ${state.total})`);
      assert.ok(span('C1b').endFrame <= state.total, 'and never past it');
    });

    await t.test('L2: determinism: the same plan joined again decodes to the same codes', async () => {
      const pkg = getEditorDraft(s.db, s.item.id).project.package;
      const { edit, takeRows } = await geometryOf(s, pkg);
      const out = path.join(dir, 'joined-again.mp4');
      await joinTakes({ segments: edit.segments.map((g) => joinPart(takeRows[g.takeId].path, g)), out, preset: 'ultrafast', speed: edit.speed });
      const again = readAll(await decode(out, dir, 'joined-again'));
      assert.deepEqual(again.map((f) => [f.code, f.marker]), state.joinedFrames.map((f) => [f.code, f.marker]));
    });

    await t.test('C0b: an insert-only Apply keeps the joined clip (nothing is joined again)', () => {
      const joinsBefore = s.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'takes.join'").n;
      const applied = applyEditorDraft(s.db, s.settings, s.item.id, rev);
      rev = applied.draft.rev;
      finishJobs(s.db);
      assert.equal(applied.rejoining, undefined, 'only the inserts changed: no new join');
      assert.equal(s.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'takes.join'").n, joinsBefore);
      assert.equal(applied.version.package.presenter.assetId, state.joinedId, 'the new version plays the same joined clip');
      assert.equal(applied.version.package.editSettings.inserts.length, withInsert.length);
    });

    await t.test('L3 master: the cards are drawn on the frames of their words (C0 RED before the fix, C1, C1b, C2-C5, C8)', async () => {
      const logs = [];
      const settings = getSettings(s.db);
      const started = Date.now();
      const made = await renderContent({ db: s.db, secrets: null, settings, contentId: s.item.id, force: true, log: (m, _d, level) => logs.push(`${level ?? 'info'}: ${m}`) });
      state.masterSeconds = Math.round((Date.now() - started) / 1000);
      t.diagnostic(`TIMED master render of the fixture (${(state.total / FPS).toFixed(1)} s of video): ${state.masterSeconds} s`);
      assert.equal(made.reused, false, `the master was reused, not rendered${logTail(logs)}`);
      state.masterFile = s.db.get('SELECT video_path FROM renders WHERE id = ?', made.renderId).video_path;
      const master = readAll(await decode(state.masterFile, dir, 'master'), box);
      state.master = master;
      const drawn = master.filter((f) => f.card >= CARD_ON).length;
      t.diagnostic(`C0: ${drawn} master frames show a card (0 before the fix: nothing draws an insert)`);
      // Frame identity first: the card test below is meaningless on shifted frames.
      const n = Math.min(master.length, state.joinedFrames.length);
      assert.ok(Math.abs(master.length - state.joinedFrames.length) <= 1, `master ${master.length} frames vs joined ${state.joinedFrames.length}${logTail(logs)}`);
      const wrong = Array.from({ length: n }, (_, k) => k).filter((k) => master[k].code !== state.joinedFrames[k].code);
      assert.equal(wrong.length, 0, `${wrong.length} master frames are not the joined clip's frame k (first: ${wrong[0]}, read ${master[wrong[0]]?.code}, expected ${state.joinedFrames[wrong[0]]?.code}); a zoom or crop may have moved the bands${logTail(logs)}`);
      for (const c of withInsert) {
        const w = s.lay.windows[c.id];
        const mine = state.spans.filter((x) => x.key === `${s.takes[w.take]}:${w.firstWord}`);
        const card = runsWhere(master, (f) => f.card >= CARD_ON);
        const inside = card.filter(([a, b]) => mine.some((x) => a < x.endFrame + 2 && b > x.startFrame - 2));
        t.diagnostic(`${c.id}: card runs ${JSON.stringify(inside)}, mapper ${JSON.stringify(runOf(mine))}`);
        assertSameRuns(inside, runOf(mine), `${c.id}: the drawn card vs the mapper span (master)${logTail(logs)}`);
      }
      const all = runOf(state.spans.filter((x) => !x.dropped));
      const stray = runsWhere(master, (f) => f.card >= CARD_ON).filter(([a, b]) => !all.some(([x, y]) => a >= x - TOL - 1 && b <= y + TOL + 1));
      assert.deepEqual(stray, [], `a card is drawn where no insert is (the C5 decoy line included)${logTail(logs)}`);
      const decoy = runsWhere(master, (f) => f.marker === 'decoy')[0];
      assert.ok(master.slice(decoy[0], decoy[1]).every((f) => f.card < CARD_ON), `C5: the first telling never gets the second one's card${logTail(logs)}`);
    });

    await t.test('L3 section: the same cards on the window clock (C7 rate part before the window, C9 inserts outside)', async () => {
      const pkgDraft = getEditorDraft(s.db, s.item.id);
      const { edit } = await geometryOf(s, pkgDraft.project.package);
      const c3 = state.spans.find((x) => x.key === `${s.takes.A}:${s.lay.windows.C3.firstWord}`);
      const from = c3.startFrame / FPS + 1;
      const win = windowOf(edit, from, 8);
      const logs = [];
      const started = Date.now();
      const out = await renderEditorWindowPreview({ db: s.db, secrets: null, settings: getSettings(s.db), contentId: s.item.id, rev: pkgDraft.rev, from, length: 8, log: (m, _d, level) => logs.push(`${level ?? 'info'}: ${m}`) });
      t.diagnostic(`section ${out.from}-${out.to} s made in ${Math.round((Date.now() - started) / 1000)} s (a preview, not the final video)`);
      assert.deepEqual([out.from, out.to], [win.start, win.end]);
      const file = path.join(paths.media, s.item.id, 'window-preview', `${out.key}.mp4`);
      const sec = readAll(await decode(file, dir, 'section'), box);
      assert.ok(Math.abs(sec.length - (win.f1 - win.f0)) <= 1, `section ${sec.length} frames vs window ${win.f1 - win.f0}${logTail(logs)}`);
      // Against the joined clip's own frames, not the master's: two unreadable frames would otherwise agree (-1 == -1).
      const wrong = sec.map((f, k) => k).filter((k) => !sec[k].ok || (state.joinedFrames[win.f0 + k] && sec[k].code !== state.joinedFrames[win.f0 + k].code));
      assert.equal(wrong.length, 0, `${wrong.length} section frames are unreadable or not the joined clip's frame f0 + k (f0 ${win.f0}; first ${wrong[0]}, read ${sec[wrong[0]]?.code}, expected ${state.joinedFrames[win.f0 + wrong[0]]?.code})${logTail(logs)}`);
      let inWindow = 0;
      let outside = 0;
      for (const c of withInsert) {
        const w = s.lay.windows[c.id];
        const mine = state.spans.filter((x) => x.key === `${s.takes[w.take]}:${w.firstWord}`);
        const expected = mine.map((x) => [Math.max(0, x.startFrame - win.f0), Math.min(sec.length, x.endFrame - win.f0)]).filter(([a, b]) => b > a);
        const card = runsWhere(sec, (f) => f.card >= CARD_ON);
        const own = card.filter(([a, b]) => expected.some(([x, y]) => a < y + 2 && b > x - 2));
        t.diagnostic(`${c.id} in the section: card ${JSON.stringify(own)}, expected ${JSON.stringify(expected)}`);
        assertSameRuns(own, expected, `${c.id}: section card vs master span minus f0${logTail(logs)}`);
        if (expected.length) inWindow += 1; else outside += 1;
      }
      assert.ok(inWindow >= 1 && outside >= 1, `the window must hold some inserts and miss some (${inWindow} in, ${outside} out)`);
    });

    await t.test('C10: the switch OFF: no card in the master and no insert line in the log', async (sub) => {
      if (!Object.hasOwn(getSettings(s.db).production, 'editorCards')) return sub.skip('the switch production.editorCards does not exist yet (S3): every render so far is the OFF case');
      const off = { ...getSettings(s.db), production: { ...getSettings(s.db).production, editorCards: false } };
      const logs = [];
      const made = await renderContent({ db: s.db, secrets: null, settings: off, contentId: s.item.id, force: true, log: (m) => logs.push(m) });
      const file = s.db.get('SELECT video_path FROM renders WHERE id = ?', made.renderId).video_path;
      const frames = readAll(await decode(file, dir, 'master-off'), box);
      assert.equal(frames.filter((f) => f.card >= CARD_ON).length, 0, 'switch OFF: nothing is drawn');
      assert.deepEqual(logs.filter((m) => /\binserts?\b/i.test(m)), [], 'switch OFF: no insert line in the render log');
    });

    await t.test('C11: an approved video is never rendered again, its file is untouched', async () => {
      const before = fs.readFileSync(state.masterFile);
      s.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", s.item.id);
      await assert.rejects(renderContent({ db: s.db, secrets: null, settings: getSettings(s.db), contentId: s.item.id, force: true }), /locked/i);
      assert.ok(Buffer.compare(before, fs.readFileSync(state.masterFile)) === 0, 'the approved render file is byte-identical');
      s.db.run("UPDATE content_items SET state = 'draft' WHERE id = ?", s.item.id);
    });

    await t.test('C6: a line or the words under an insert taken away: refused with the plain reason (after S5), else the dangling insert has no piece', async () => {
      const inserts = getEditorDraft(s.db, s.item.id).project.package.editSettings.inserts;
      // "Insert n" is counted per take, as the Edit screen shows it (insertNumber in edit-words.js).
      const numberOf = (id) => {
        const takeId = s.takes[s.lay.windows[id].take];
        return inserts.filter((i) => i.takeId === takeId).findIndex((i) => keyOf(i) === `${takeId}:${s.lay.windows[id].firstWord}`) + 1;
      };
      const w = (id) => s.lay.windows[id];
      const attempt = async (command, sentence, id) => {
        try {
          rev = commandEditorDraft(s.db, s.item.id, rev, command).rev;
        } catch (error) {
          assert.equal(error.message, sentence, `${id}: the refusal sentence`);
          return 'refused';
        }
        const pkg = getEditorDraft(s.db, s.item.id).project.package;
        const { geometry } = await geometryOf(s, pkg);
        const mine = insertSpans(geometry, pkg.editSettings.inserts).filter((x) => x.key === `${s.takes[w(id).take]}:${w(id).firstWord}`);
        t.diagnostic(`${id}: accepted (before S5), the mapper says ${JSON.stringify(mine)}`);
        assert.ok(mine.every((x) => x.dropped === 'no-piece'), `${id}: an insert with nothing left must be dropped, never moved: ${JSON.stringify(mine)}`);
        return 'dangling';
      };
      await attempt({ type: 'line.decision', lineId: 'hook:2', decision: 'drop' }, `This sentence has Insert ${numberOf('C2')} on it. Take the insert off first, then leave the sentence out.`, 'C2');
      await attempt({ type: 'words.cut', takeId: s.takes.A, ranges: [{ firstWord: w('C4a').firstWord, lastWord: w('C4a').lastWord }], cut: true }, `These words are under Insert ${numberOf('C4a')}. Take the insert off first, or keep at least one word.`, 'C4a');
    });
  } finally {
    const left = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.part')) : [];
    if (left.length) console.error(`insert trace: ${left.length} unfinished .part file(s) kept for the lead in ${dir}: ${left.join(', ')}`);
    else {
      fs.rmSync(dir, { recursive: true, force: true });
      assert.equal(fs.existsSync(dir), false, 'the scratch folder is removed');
    }
  }
});
