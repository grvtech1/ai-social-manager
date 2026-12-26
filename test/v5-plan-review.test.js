// Picture plan review, the screen's half: a press that changes nothing says so and sends nothing, an old line does not stay
// over a new state, a failed new plan does not hide the one he has, typed words are never left out of an OK.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOf, approveError, keptSaid, liveDrafts } from '../public/v5/features/plan/plan.model.js';
import { toolsOf } from '../public/v5/features/plan/plan.tools.model.js';
import { planBodyView } from '../public/v5/features/plan/plan.view.js';
import { createPlanActions } from '../public/v5/features/plan/plan.actions.js';
import { PLAN } from '../public/v5/strings/en.plan.js';
import { answer, point, page } from './v5-plan-fixture.mjs';

const big = { type: 'big', value: '18 July', sub: 'The last day' };
const SPEC = {
  sourceId: 's1', blurImages: false,
  marks: [{ text: 'the proving line', word: 'line', near: 4 }],
  stamps: [{ text: 'careful', kind: 'warn', word: 'careful' }],
  type: { field: 0, text: 'hi', word: 'hi' },
  click: { text: 'Submit', word: 'submit' },
};
const shot = () => ({ ...page(true), marks: ['the proving line'], stamps: ['careful'], click: 'Submit', spec: SPEC });
const POINTS = [
  point(1),
  point(2, { kind: 'page', show: 'half', page: shot() }),
  point(3, { kind: 'big', show: 'full', motion: big }),
  point(4, { kind: 'recording', recordingId: 'ast_rec' }),
  point(5, { role: 'cta' }),
];
const reply = (o = {}) => answer({ splitOrder: { presenter: 'camera' }, points: POINTS, recordings: [{ assetId: 'ast_rec', name: 'screen.mp4' }], ...o });
const plan = (o) => planOf(reply(o));
const failedJob = { id: 'j', status: 'failed', error: 'The AI did not answer.', result: null, at: '2026-12-25T11:00:00.000Z' };
const approvedPlan = { plan: { ...answer().plan, approved: true } };
const body = (model, ui = {}) => String(planBodyView(model, { id: 'c1', open: null, ask: null, busy: false, said: null, drafts: {}, ...ui }));

/** The page's presses with a made-up server: what was sent, what is said, what is open. */
function screen({ open = null, ask = null, drafts = {}, model = plan(), says = {} } = {}) {
  const sent = [];
  const focused = [];
  let state = { model, ui: { open, ask, busy: false, said: null, drafts } };
  const calls = new Proxy({}, { get: (_t, name) => async (...args) => { sent.push([name, ...args]); if (says.error) throw says.error; return says.answer ?? {}; } });
  const actions = createPlanActions({ id: 'c1', calls, load: async () => true, setUi: (p) => { state = { ...state, ui: { ...state.ui, ...p } }; }, focus: (name) => focused.push(name), get: () => state, gone: () => false });
  const press = async (dataset) => {
    actions.click({ target: { closest: () => ({ dataset, getAttribute: () => null }) } });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { sent, focused, press, ui: () => state.ui };
}

test('1: a recording a scene uses shows as pressed, and pressing it sends nothing', async () => {
  const model = plan();
  assert.equal(toolsOf(model.scenes[3], model).pictures.find((p) => p.key === 'rec:ast_rec').on, true);
  assert.equal(toolsOf(model.scenes[0], model).pictures.find((p) => p.key === 'rec:ast_rec').on, false);
  const s = screen({ open: 's4' });
  await s.press({ tool: 'picture', value: 'rec:ast_rec' });
  assert.deepEqual([s.sent, s.ui().said?.text], [[], PLAN.nothing]);
});

test('1: saving a card without typing sends nothing and says nothing changed', async () => {
  for (const drafts of [{}, { s3: { value: ' 18  July ' } }]) {
    const s = screen({ open: 's3', drafts });
    await s.press({ tool: 'save' });
    assert.deepEqual([s.sent, s.ui().said?.text], [[], PLAN.nothing]);
  }
});

test('1: an answer that says nothing changed is said so, never "Saved."', async () => {
  const s = screen({ open: 's3', drafts: { s3: { value: 'New' } }, says: { answer: { unchanged: true } } });
  await s.press({ tool: 'save' });
  assert.deepEqual([s.sent.length, s.ui().said.text], [1, PLAN.nothing]);
});

test('2: a line about one state does not stay over another state or version', () => {
  const said = { tone: 'ok', text: 'Plan approved. The new voice is being made.' };
  const before = { state: 'approved', versionId: 'v2' };
  assert.equal(keptSaid(said, before, { state: 'approved', versionId: 'v2' }), said);
  assert.equal(keptSaid(said, before, { state: 'ready', versionId: 'v2' }), null);
  assert.equal(keptSaid(said, before, { state: 'approved', versionId: 'v3' }), null);
  assert.equal(keptSaid(said, null, before), said, 'the first read');
});

test('6: a failed new plan is one line over the plan he has, which keeps its real state', () => {
  const ready = plan({ job: failedJob });
  assert.deepEqual([ready.state, ready.button.label, ready.button.on], ['ready', PLAN.button.approve, true]);
  assert.equal(ready.warn, 'A new plan could not be made: The AI did not answer. This is the plan from before.');
  assert.ok(body(ready).includes(ready.warn));
  assert.equal(plan({ job: failedJob, ...approvedPlan }).state, 'approved');
  assert.equal(plan({ job: { ...failedJob, at: '2026-12-25T09:00:00.000Z' } }).warn, '', 'an old failure is not said');
  assert.equal(plan().warn, '');
});

test('7: work on the video is named as the laptop names it, and no second plan starts during it', () => {
  const video = { locked: null, working: true, finished: false };
  assert.equal(plan({ video }).note, 'Work on this video is running. Wait for it to end, or stop it in Make.');
  assert.equal(plan({ video, plan: { ...answer().plan, blocked: 'A preview is being made.' } }).note, 'A preview is being made.');
  const none = plan({ video, storyboard: null });
  assert.deepEqual([none.state, none.button.on, none.note], ['none', false, 'Work on this video is running. Wait for it to end, or stop it in Make.']);
});

test('8: an approved plan says what is happening or why it stopped', () => {
  const video = (o) => ({ locked: null, working: false, finished: false, ...o });
  assert.equal(plan({ ...approvedPlan, video: video({ reason: 'Render failed: no sound' }) }).note, 'You approved this plan. Render failed: no sound.');
  assert.equal(plan({ ...approvedPlan, video: video({ working: true }) }).note, 'You approved this plan. The video is being made.');
  assert.equal(plan({ ...approvedPlan, video: video() }).note, PLAN.note.approved);
});

test('9: a plan that waits again says why', () => {
  const video = { locked: null, working: false, finished: false, reason: 'This copy was restored. Approve again.' };
  assert.equal(plan({ video }).note, 'This copy was restored. Approve again.');
  assert.equal(plan({ video, plan: { ...answer().plan, outdated: true } }).note, 'The plan changed. Look again. This copy was restored. Approve again.');
});

test('10: typed words that are not saved stop the approval, and their scene opens', async () => {
  for (const dataset of [{ plan: 'approve' }, { planAsk: 'go' }]) {
    const ask = dataset.planAsk ? { kind: 'approve', versionId: 'ver_1', busy: false } : null;
    const s = screen({ ask, drafts: { s3: { value: '19 July' } } });
    await s.press(dataset);
    assert.deepEqual([s.sent, s.ui().ask, s.ui().open], [[], null, 's3']);
    assert.equal(s.ui().said.text, 'You typed new words for scene 3. Save them first.');
    // The keyboard goes to the button that saves them, so it is brought into sight in the side column.
    assert.ok(body(plan(), s.ui()).includes(`data-focus="${s.focused.at(-1)}"`), `no control is called ${s.focused.at(-1)}`);
  }
  const same = screen({ drafts: { s3: { value: '18 July' } } });
  await same.press({ plan: 'approve' });
  assert.equal(same.ui().ask.kind, 'approve', 'typing the same words is no change');
});

test('10: typed words go when the card under them changes', () => {
  const drafts = { s3: { value: '19 July', '#card': JSON.stringify(big) } };
  assert.deepEqual(liveDrafts(drafts, plan()), drafts);
  const remade = plan({ points: POINTS.map((p) => (p.sceneId === 's3' ? point(3, { kind: 'big', show: 'full', motion: { type: 'big', value: '1 August' } }) : p)) });
  assert.deepEqual(liveDrafts(drafts, remade), {});
});

test('11: Approve replaces another open question', async () => {
  const s = screen({ ask: { kind: 'again', versionId: 'ver_1', busy: false } });
  await s.press({ plan: 'approve' });
  assert.equal(s.ui().ask.kind, 'approve');
});

test('12: only an older plan is called changed; every other refusal says its own words', () => {
  assert.equal(approveError({ status: 409, code: 'plan_outdated', message: 'x' }).text, PLAN.outdated);
  const other = approveError({ status: 409, code: 'plan_being_made', message: 'A new picture plan is being made.' });
  assert.deepEqual([other.text, other.reload], ['A new picture plan is being made.', false]);
});

test('13: the question and the button say in the markup what approving starts', () => {
  const model = plan();
  const closed = body(model);
  assert.match(closed, /<p class="pl-start" id="pl-start">/);
  assert.match(closed, /data-plan="approve"[^>]*aria-describedby="pl-start"/);
  const asking = body(model, { ask: { kind: 'approve', versionId: 'ver_1', busy: false } });
  const ids = model.ask.lines.map((_l, i) => `pl-ask-${i}`);
  for (const id of ids) assert.ok(asking.includes(`id="${id}"`));
  assert.equal(asking.split(`aria-describedby="${ids.join(' ')}"`).length - 1, 3, 'the group and both answers');
});

test('14: a page put on another scene does not carry the spoken words of the first one', async () => {
  const s = screen({ open: 's1' });
  await s.press({ tool: 'picture', value: 'page:ast_1' });
  const sent = s.sent[0][2].page;
  assert.deepEqual(sent.marks, [{ text: 'the proving line', near: 4 }]);
  assert.deepEqual(sent.stamps, [{ text: 'careful', kind: 'warn' }]);
  assert.deepEqual([sent.type, sent.click], [{ field: 0, text: 'hi' }, { text: 'Submit' }]);
  assert.equal(SPEC.marks[0].word, 'line', 'the saved page is not edited');
});

test('4: the question before a new plan names the scenes whose picks stay', () => {
  const points = [point(1), point(2, { storyboard: { by: 'owner', why: 'x' } }), point(3), point(4, { storyboard: { by: 'owner', why: 'x' } })];
  const model = planOf(answer({ points }));
  assert.ok(body(model, { ask: { kind: 'again', busy: false } }).includes('Your own picks for scenes 2 and 4 stay.'));
  const one = planOf(answer({ points: points.slice(0, 3) }));
  assert.ok(body(one, { ask: { kind: 'again', busy: false } }).includes('Your own pick for scene 2 stays.'));
});
