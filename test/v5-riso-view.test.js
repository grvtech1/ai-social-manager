// The paper reel desk's pure views (public/v5/features/riso/) and the ways into it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, reelFacts, sheetRows } from '../public/v5/features/riso/step.model.js';
import { rowView, slipsView } from '../public/v5/features/riso/step.view.js';
import { askModel, askView } from '../public/v5/features/riso/voice.ask.js';
import { takesModel, takesView, overridesOf } from '../public/v5/features/riso/takes.view.js';
import { listView, startView, reelOfVideo } from '../public/v5/features/riso/list.js';
import { paperReels } from '../public/v5/features/riso/ways-in.js';
import { paperReelHref } from '../public/v5/features/make/next.model.js';

const ACCOUNTS = { accounts: [{ owner: 'maker-one', slot: 1 }, { owner: 'maker-two', slot: 2 }], maxRuns: 2, slotsAvailable: true };
const WEEK = { budgetMinutes: 1800, accounts: [{ owner: 'maker-one', minutes: 42.4 }] };
const ask = (more = {}) => askModel({ lines: 6, takes: 8, accounts: ACCOUNTS, week: WEEK, ...more });

test('the ask says what a Kaggle run uses and what leaves the laptop, on the button too', () => {
  const view = String(askView(ask()));
  assert.match(view, /6 lines, 8 takes of each line/);
  assert.match(view, /the words of these lines and your voice sample/);
  assert.match(view, /Start on Kaggle: 6 lines, 8 takes each<\/b>\s*<span>42 of 1,800 GPU minutes used this week\. Sends the words and your voice sample\./);
  assert.match(view, /role="alertdialog"/);
});

test('only his own account is chosen beforehand, and the account is never switched for him', () => {
  assert.equal(ask().selected, 'maker-one');
  const others = askModel({ lines: 6, takes: 8, accounts: { ...ACCOUNTS, accounts: [{ owner: 'maker-two', slot: 2 }] }, week: WEEK });
  assert.deepEqual([others.selected, others.canStart], [null, false]);
  assert.match(String(askView(others)), /data-act="voice-start"[^>]*disabled/);
  assert.equal(ask({ account: 'maker-two' }).selected, 'maker-two');
  assert.equal(ask({ account: 'gone' }).selected, null);
  const noWeek = String(askView(ask({ week: null })));
  assert.match(noWeek, /Week use unknown/);
});

test('no saved account or all runs busy: the start button is off and says why', () => {
  assert.match(String(askView(ask({ accounts: { accounts: [] } }))), /No Kaggle account has a saved token/);
  const busy = ask({ accounts: { ...ACCOUNTS, slotsAvailable: false } });
  assert.equal(busy.canStart, false);
  assert.match(String(askView(busy)), /All 2 voice runs are busy/);
});

const TAKES = [{
  unitId: 'u1', text: 'Pani <ped> tak pahunchta hai.', pickedSeed: 7, missing: true,
  takes: [{ seed: 7, heard: 'pani ped', file: 'v_u1_s7.wav' }, { seed: 21, heard: 'pani ped tak', file: 'v_u1_s21.wav' }],
}];

test('the takes show the one in the voice first; a changed choice is counted and sent', () => {
  const plain = takesModel(TAKES);
  assert.deepEqual([plain.changed, plain.lines[0].chosen.seed], [0, 7]);
  const view = String(takesView(plain));
  assert.match(view, /A word it must say is missing/);
  assert.match(view, /Pani &lt;ped&gt;/);
  assert.doesNotMatch(view, /data-seed="21"/, 'the other takes are folded away');
  assert.match(String(takesView(plain, { open: new Set(['u1']) })), /data-seed="21"/);
  assert.doesNotMatch(String(takesView(plain, { canWrite: false, open: new Set(['u1']) })), /data-act="choose"/);
  const changed = takesModel(TAKES, { u1: 21 });
  assert.deepEqual([changed.changed, changed.lines[0].chosen.seed], [1, 21]);
  assert.deepEqual(overridesOf(TAKES, { u1: 21, u9: 3, u2: 1 }), { u1: 21 });
});

const DETAIL = {
  episode: { id: 'ep1' }, steps: [], activeVoiceRunId: null, readiness: { unitCount: 6, scriptLines: 6 },
  video: { contentId: 'cnt1', refusal: null, sent: null },
};
const ctxOf = (detail, more = {}) => ({
  next: nextStep(detail), facts: reelFacts(detail), video: null, progress: null, laptop: true, takes: null,
  ui: { busy: false, ask: null, stopAsk: false, showTakes: false, open: new Set() }, ...more,
});
const sheet = (detail, more) => sheetRows(detail).map((row) => String(rowView(row, ctxOf(detail, more)))).join('\n');

test('one next step, one main button; on the phone there is none', () => {
  const page = sheet(DETAIL);
  assert.equal(page.match(/class="btn y"/g).length, 1);
  assert.match(page, /data-act="voice-ask"/);
  assert.doesNotMatch(sheet(DETAIL, { laptop: false }), /data-act=/);
});

test('the slips: phone, folder, warning with the right way on', () => {
  const phone = String(slipsView({ laptop: false, status: { workDirSet: false, disk: { band: 'low' } }, warning: null }));
  assert.match(phone, /done on the laptop/);
  assert.match(phone, /folder is not set up/);
  assert.match(phone, /almost full/);
  const old = String(slipsView({ laptop: true, status: null, warning: 'Changed.', code: 'riso_script_changed', contentId: 'cnt1' }));
  assert.match(old, /href="#\/riso\/video\/cnt1"/);
  assert.match(String(slipsView({ laptop: true, status: null, warning: 'Approved.', code: 'riso_approved', contentId: 'cnt1' })), /href="#\/script\/cnt1"/);
});

test('the list, the way in and the newest reel of a video', () => {
  assert.match(String(listView([], [], { laptop: true })), /No paper reels yet/);
  const page = String(listView([{ id: 'ep1', title: 'Paani', where: 'Next: Your voice' }], [{ reel_rel: 'r1', manifest: { title: 'By hand' } }], { laptop: true }));
  assert.match(page, /href="#\/riso\/ep1"/);
  assert.match(page, /data-act="add" data-reel="r1"/);
  assert.match(String(startView({ title: 'Paani', lines: 6, old: null, laptop: true })), /data-act="start"/);
  assert.doesNotMatch(String(startView({ title: 'Paani', lines: 6, old: null, laptop: false })), /data-act="start"/);
  assert.equal(reelOfVideo([{ id: 'a', videoId: 'c', number: 1 }, { id: 'b', videoId: 'c', number: 3 }], 'c').id, 'b');
  assert.equal(reelOfVideo([], 'c'), null);
});

test('the ways in show only where Paper drawing is on, and never break their page', async () => {
  const answers = (enabled) => async (method, path) => (path === '/api/settings' ? { settings: { risoReels: { enabled } } }
    : { episodes: [{ id: 'ep1', videoId: 'cnt1', number: 1 }, { id: 'ep2', videoId: 'cnt1', number: 2 }, { id: 'ep3', videoId: null }] });
  assert.deepEqual([...await paperReels(answers(true))], [['cnt1', '#/riso/ep2']]);
  assert.equal((await paperReels(answers(false))).size, 0);
  assert.equal((await paperReels(async () => { throw new Error('offline'); })).size, 0);
  assert.equal(paperReelHref({ id: 'cnt1', availability: { riso: { available: true } } }), '#/riso/video/cnt1');
  assert.equal(paperReelHref({ id: 'cnt1', availability: { riso: { available: false } } }), '');
});

test('an open question about a new voice stays on the page when the video passes its check meanwhile', () => {
  const step = (id, kind, status, result, parent = null) => ({ id, kind, status, result_json: JSON.stringify(result), parent_id: parent, stale: false });
  const detail = { ...DETAIL, steps: [
    step('gt1', 'gate', 'done', { allOk: true }, 'rd1'), step('rd1', 'render', 'done', { voiceDir: 'vo_v1' }),
    step('pk1', 'pick', 'accepted', { voiceDir: 'vo_v1' }, 'vc1'), step('vc1', 'voice', 'done', { runDir: 'r1' }),
  ] };
  const open = { busy: false, ask: ask(), stopAsk: false, showTakes: false, open: new Set() };
  assert.match(sheet(detail, { ui: open }), /data-act="voice-no"/);
  assert.doesNotMatch(sheet(detail), /data-act="voice-ask"/);
});
