// A file of his over words that a moved point has put apart in the video: the player shows it at each of the places where the video draws it
// (src/media/over-draw.js overRuns), for the same seconds, and a clip goes on at the second place where it was at the first.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { insertSpans } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { secondsOn } from '../public/v5/features/edit/over.model.js';
import { clipTime, shownOver, standingAt } from '../public/v5/features/edit/over.stage.model.js';
import { planClock } from '../public/v5/features/edit/plan.model.js';
import { readable } from '../public/v5/features/edit/roll.plan.model.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { planTold } from '../src/content/editor-plan.js';
import { overRuns } from '../src/media/over-draw.js';
import { planned, recordedVideo, saidAs, sentences } from './real-clock-helpers.js';

const FRAME = 1 / 30 + 1e-6;
const TALK = ['aaj dukaan 0.5 ke kaam', 'roz subah printer saaf', 'grahak ko 0.5 paisa wapas', 'invoice yahan se nikalta'];

/** The page and the join's plan of one recording, after these commands. */
async function world(commands) {
  const v = recordedVideo([saidAs(sentences(TALK, 1.2))]);
  const [takeId] = Object.keys(v.said);
  const draft = () => getEditorDraft(v.db, v.id);
  for (const make of commands) commandEditorDraft(v.db, v.id, draft().rev, make(draft().project.package, takeId));
  const { words, end } = v.said[takeId];
  const take = { id: takeId, words, seconds: end + 1, clock: 'file' };
  const s = screenState({ detail: { item: { id: v.id } }, editor: { ...draft(), takes: [take] }, takes: { takes: [{ id: takeId, url: `/files/${takeId}.mp4`, seconds: take.seconds }], pauses: { face: 1 }, roll: { state: 'failed', takes: [] } } });
  const doc = buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules });
  const { edit, geometry } = await planned(v, draft().project.package);
  const { roll } = s.take; // there when his sentences are not in the order he said them: the page then has its own numbers for the words
  const onPage = (insert) => (roll ? readable({ takePlan: { lines: [] }, editSettings: { inserts: [insert] } }, roll).editSettings.inserts[0] : insert);
  return { doc, clock: planClock(planTold(edit), doc, roll ?? null), onPage, geometry, takeId, words };
}
const move = (from, to) => (pkg) => ({ type: 'point.move', sceneId: pkg.scenes[from].id, toIndex: to });
const cut = (firstWord, lastWord) => (_pkg, takeId) => ({ type: 'words.cut', takeId, ranges: [{ firstWord, lastWord }], cut: true });
const insertOf = ({ takeId, words }, fromWord, toWord) => ({ takeId, fromWord, toWord, from: words[fromWord].start, to: words[toWord].end, look: 'file', file: { assetId: 'ast_file', start: 2, place: 'full' } });
const runsOf = ({ geometry }, insert) => overRuns(geometry, [insert]).runs.map((r) => ({ from: r.from / 30, to: r.to / 30, skip: r.skip / 30 }));

test('over any words, in any order of the points and with cuts, the player has the stretches of the video', async (t) => {
  let apart = 0;
  let all = 0;
  for (const commands of [[], [cut(3, 4)], [move(2, 1)], [move(2, 1), cut(5, 6)], [move(2, 1), cut(3, 4), cut(9, 9)], [move(2, 1), cut(11, 12)]]) {
    const w = await world(commands);
    for (let a = 0; a < w.words.length; a += 1) for (let b = a; b < w.words.length; b += 1) {
      const insert = insertOf(w, a, b);
      const video = runsOf(w, insert);
      const page = insertSpans(w.doc, w.clock, w.onPage(insert));
      const what = `${commands.length} commands, words ${a} to ${b}: player ${JSON.stringify(page)}, video ${JSON.stringify(video)}`;
      assert.equal(page.length, video.length, what);
      page.forEach((p, i) => assert.ok(Math.abs(p.from - video[i].from) <= FRAME && Math.abs(p.to - video[i].to) <= FRAME, what));
      all += 1;
      apart += video.length > 1 ? 1 : 0;
    }
  }
  assert.ok(apart > 20, 'words that stand apart are among them');
  t.diagnostic(`${all} stretches of words, ${apart} of them apart in the video`);
});

test('a clip over two places goes on at the second where it was, and nothing stands between them', async () => {
  const w = await world([move(2, 1)]);
  const insert = insertOf(w, 10, 13); // the end of the second point and the start of the third, which now comes before it
  const [first, second] = runsOf(w, insert);
  const known = new Map([['ast_file', { id: 'ast_file', url: '/files/x.mp4', moving: true }]]);
  const list = shownOver({ ...w.doc, inserts: [w.onPage(insert)] }, w.clock, known);
  assert.equal(list.length, 2);
  assert.equal(standingAt(list, (first.to + second.from) / 2), null);
  const at = second.from + 0.1;
  assert.ok(Math.abs(clipTime(standingAt(list, at), at, 60) - (2 + second.skip + 0.1)) <= 2 * FRAME);
  assert.ok(Math.abs(secondsOn(w.doc, w.clock, w.onPage(insert)) - (first.to - first.from + second.to - second.from)) <= 2 * FRAME, 'and its length is that of both');
});
