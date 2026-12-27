// App v5 Calendar: the markup. A day is one named button; a plan has one main action; the forms and the "which days change" list say what they do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { buildWeek } from '../public/v5/features/calendar/calendar.model.js';
import { previewChange } from '../public/v5/features/calendar/plan.model.js';
import { failedView, headView, loadingView, weekView } from '../public/v5/features/calendar/calendar.view.js';
import { dayView } from '../public/v5/features/calendar/day.view.js';
import { editForm, topicForm } from '../public/v5/features/calendar/slot.view.js';
import { changeButtons, changePanel } from '../public/v5/features/calendar/change.view.js';

const TZ = 'Asia/Kolkata';
const now = Date.parse('2026-12-23T10:00:00Z');
const item = (id, title) => ({ id, title, state: 'scheduled', updated_at: '2026-12-20', current_version_id: `ver_${id}`, coverUrl: '/x.png' });
const post = (id, at) => ({ id: `p_${id}`, content_id: id, platform: 'youtube', state: 'scheduled', version_id: `ver_${id}`, scheduled_at: at });
const slot = (id, date, over = {}) => ({ id, date, slot_index: 0, title: `Plan ${id}`, hook: 'A hook', notes: 'A note', topic_id: `t_${id}`, content_id: null, status: 'planned', ...over });
const build = (over = {}) => buildWeek({ videos: [], plans: [], now, tz: TZ, time: '18:30', start: '2026-12-21', readyId: 'r1', ...over });
const day = (w, date) => w.days.find((d) => d.date === date);
const s = (view) => String(view);

test('the week is seven buttons with a name each, one in the tab order, none inside another; the open one says so', () => {
  const w = build({ videos: buildVideos({ items: [item('a', 'Clip a')], posts: [post('a', '2026-12-25T13:00:00Z')] }), plans: [slot('s1', '2026-12-24')] });
  const out = s(weekView(w, { focus: '2026-12-23', open: '2026-12-25' }));
  assert.equal((out.match(/<button /g) ?? []).length, 7);
  assert.equal((out.match(/tabindex="0"/g) ?? []).length, 1);
  assert.match(out, /data-day="2026-12-23"[^>]*tabindex="0"/);
  assert.match(out, /data-day="2026-12-25"[^>]*aria-label="Friday, 25 December\. Clip a, planned at 6:30 pm\.[^"]*"[^>]*aria-expanded="true"/);
  assert.equal((out.match(/aria-expanded="false"/g) ?? []).length, 6);
  assert.match(out, /aria-current="date"/);
  assert.doesNotMatch(out, /<button[^>]*>(?:(?!<\/button>)[\s\S])*<(a|button) /, 'nothing clickable sits inside a day');
  assert.match(out, /Planned|planned/);
  assert.match(out, /In the plan/);
  assert.match(out, /<b>Free<\/b> 6:30 pm/);
  assert.doesNotMatch(out, /style=/);
});

test('a video with a picture shows it; one without gets no slip, its title stands right beside it', () => {
  const week = (over) => s(weekView(build({ videos: buildVideos({ items: [{ ...item('a', 'Clip a'), ...over }], posts: [post('a', '2026-12-25T13:00:00Z')] }) }), { focus: '2026-12-23' }));
  assert.match(week({ coverUrl: '/files/a/cover.png' }), /<span class="cal-pic" aria-hidden="true"><img src="\/files\/a\/cover\.png"/);
  const bare = week({ coverUrl: null });
  assert.doesNotMatch(bare, /cal-pic/);
  assert.equal((bare.match(/>Clip a</g) ?? []).length, 1);
});

test('a day shows at most three lines and says how many more there are', () => {
  const plans = ['a', 'b', 'c', 'd'].map((id, i) => slot(id, '2026-12-24', { slot_index: i }));
  const out = s(weekView(build({ plans }), { focus: '2026-12-24' }));
  assert.match(out, /\+2 more/);
});

test('page head: a way back, the three week buttons, the range as a polite status', () => {
  const out = s(headView({ range: '21 – 27 Dec', isThisWeek: true }));
  assert.doesNotMatch(out, /Back to Home/, 'the label row and the bar lead back (polish round)');
  assert.match(out, /<h1 class="sec">Calendar</, 'the name of the page only until the days are read');
  assert.match(String(headView({ range: '21 – 27 Dec', taken: 0 })), /<h1 class="sec">Nothing is planned for the next 7 days</);
  assert.match(String(headView({ range: '21 – 27 Dec', taken: 2, isThisWeek: false })), /2 of these 7 days have a video/);
  for (const word of ['Earlier week', 'This week', 'Later week']) assert.match(out, new RegExp(`>${word}<`));
  assert.match(out, /role="status"[^>]*>21 – 27 Dec</);
  assert.match(out, /<h1[^>]*>Calendar</);
});

test('loading and error states say what happened, and the error has Try again', () => {
  assert.match(s(loadingView()), /role="status"[^>]*>Loading your calendar/);
  const bad = s(failedView('it <broke>'));
  assert.match(bad, /role="alert"/);
  assert.match(bad, /Could not load the calendar: it &lt;broke&gt;/);
  assert.match(bad, /data-retry[^>]*>Try again</);
});

test('an open day: each video has one link to its post; each plan has ONE main action', () => {
  const w = build({
    videos: buildVideos({ items: [item('a', 'Clip a')], posts: [post('a', '2026-12-25T13:00:00Z')] }),
    plans: [slot('make', '2026-12-25'), slot('topic', '2026-12-25', { slot_index: 1, topic_id: null }), slot('wait', '2026-12-25', { slot_index: 2, status: 'in_production', content_id: 'gone' }), slot('done', '2026-12-25', { slot_index: 3, status: 'done' })],
  });
  const out = s(dayView(day(w, '2026-12-25'), {}, {}));
  assert.match(out, /<h2 id="cal-day-h" tabindex="-1">Friday, 25 December</);
  assert.match(out, /href="#\/post\/a"[^>]*>Open the post/);
  const item_ = (id) => out.split('data-slot-item="').find((p) => p.startsWith(`${id}"`));
  assert.match(item_('make'), /data-act="make"[^>]*>Make this video/);
  assert.match(item_('make'), /Settings shows which one is on/, 'the cost of the AI is said next to the button');
  assert.match(item_('topic'), /data-act="topic"[^>]*>Choose a topic/);
  assert.doesNotMatch(item_('topic'), /Change topic/);
  assert.match(item_('wait'), /The app is making this video/);
  assert.match(item_('wait'), /href="#\/videos"/);
  assert.match(item_('done'), /data-act="edit"[^>]*>Edit/);
  assert.equal((item_('make').match(/class="btn k"/g) ?? []).length, 1, 'one main button a plan');
  assert.match(item_('make'), /data-act="edit"/);
  assert.match(item_('make'), /data-act="topic"[^>]*>Change topic/);
  assert.match(out, /data-close>Back to the week</);
});

test('a free day offers Schedule a video, which opens Post with that day filled in; with no ready video it says so; by hand it offers nothing', () => {
  const w = build();
  const out = s(dayView(day(w, '2026-12-25'), {}, {}));
  assert.match(out, /href="#\/post\/r1\?day=2026-12-25&amp;from=calendar"[^>]*>Schedule a video</);
  assert.match(out, /Nothing goes out until you confirm there/);
  const none = s(dayView(day(build({ readyId: '' }), '2026-12-25'), {}, {}));
  assert.doesNotMatch(none, /Schedule a video</);
  assert.match(none, /No video is ready to schedule/);
  const hand = s(dayView(day(w, '2026-12-25'), {}, { manual: true }));
  assert.doesNotMatch(hand, /Schedule a video</);
  assert.match(hand, /You post by hand/);
});

test('a day that has passed says there is no post', () => {
  assert.match(s(dayView(day(build(), '2026-12-21'), {}, {})), /No post on this day\./);
});

test("the planner's own score is not shown as a note; his own note is", () => {
  const shown = (notes) => s(dayView(day(build({ plans: [slot('s', '2026-12-25', { notes })] }), '2026-12-25'), {}, {}));
  assert.doesNotMatch(shown('Score 0.494 · series weight 1.2× from results'), /Score 0/);
  assert.match(shown('Score a goal clip first'), /Score a goal clip first/);
});

test('nothing in the day can publish, approve or cancel: no such address or action is in the markup', () => {
  const w = build({ videos: buildVideos({ items: [item('a', 'Clip a')], posts: [post('a', '2026-12-25T13:00:00Z')] }), plans: [slot('s', '2026-12-25')] });
  const out = s(dayView(day(w, '2026-12-25'), {}, {})) + s(weekView(w, { focus: '2026-12-25' })) + s(changeButtons(''));
  assert.doesNotMatch(out, /publish|approve|cancel-post|\/api\//i);
});

test('the edit form: labelled fields with the plan\'s own values, a status choice, Save and Cancel; wrong fields are marked with words', () => {
  const p = day(build({ plans: [slot('s', '2026-12-25', { title: 'Say "hi" <b>', notes: 'n' })] }), '2026-12-25').plans[0];
  const out = s(editForm(p, {}));
  for (const label of ['Title', 'Hook', 'Day', 'Status', 'Notes']) assert.match(out, new RegExp(`<label for="f-[a-z]+">${label}</label>`));
  assert.match(out, /value="Say &quot;hi&quot; &lt;b&gt;"/);
  assert.match(out, /<option value="planned" selected>Not started<\/option>/);
  assert.match(out, /type="date" value="2026-12-25"/);
  assert.match(out, /type="submit"[^>]*>Save</);
  assert.match(out, /data-act="cancel"[^>]*>Cancel</);
  const wrong = s(editForm(p, { values: { title: '', hook: '', date: 'x', status: 'planned', notes: '' }, problems: { title: 'empty', date: 'bad' } }));
  assert.match(wrong, /id="f-title"[^>]*aria-invalid="true"[^>]*aria-describedby="f-title-err"/);
  assert.match(wrong, /id="f-title-err">Write a title\./);
  assert.match(wrong, /id="f-date-err">Choose a real day\./);
  assert.doesNotMatch(wrong, /f-status-err/);
  assert.match(s(editForm(p, { busy: true })), /aria-busy="true">Saving…</);
});

test('the topic form: loading, failed, empty and ready, each in words', () => {
  const p = day(build({ plans: [slot('s', '2026-12-25', { topic_id: 't2' })] }), '2026-12-25').plans[0];
  assert.match(s(topicForm(p, { topics: { state: 'loading' } })), /Loading topics/);
  assert.match(s(topicForm(p, { topics: { state: 'failed', why: 'offline' } })), /Could not load the topics: offline/);
  assert.match(s(topicForm(p, { topics: { state: 'ready', list: [] } })), /no topics to choose from/);
  const ready = s(topicForm(p, { topics: { state: 'ready', list: [{ id: 't1', title: 'First', pillar: 'tutorial' }, { id: 't2', title: 'Second' }] } }));
  assert.match(ready, /<label for="t-pick">Topic<\/label>/);
  assert.match(ready, /<option value="t1">First · tutorial<\/option>/);
  assert.match(ready, /<option value="t2" selected>Second<\/option>/);
  assert.match(ready, /type="submit"[^>]*>Use this topic</);
});

const slots = (n) => Array.from({ length: n }, (_, i) => slot(`s${i}`, new Date(Date.UTC(2026, 11, 24 + i)).toISOString().slice(0, 10)));
const prev = (mode, over = {}) => previewChange({ mode, start: '2026-12-24', slots: slots(3), videos: buildVideos({ items: [item('v', 'V')], posts: [post('v', '2026-12-30T13:00:00Z')] }), now, tz: TZ, time: '18:30', ...over });

test('Fill empty days: the list names the days before anything changes, says nothing costs, and what is left alone', () => {
  const out = s(changePanel({ mode: 'fill', phase: 'ready', preview: prev('fill') }));
  assert.match(out, /<h3 id="cal-change-h" tabindex="-1">Fill empty days</);
  assert.match(out, /Sun, 27 December: a new plan/);
  assert.doesNotMatch(out, /<li>Thu, 24 December/, 'a day that has a plan is not on the list');
  assert.match(out, /does not call an AI service and costs nothing/);
  assert.match(out, /1 day with a script, a video or a post is not touched\./);
  assert.match(out, /data-act="confirm-change"[^>]*>Fill 26 days</);
  assert.match(out, /data-act="cancel-change"[^>]*>Cancel</);
});

test('Plan again: the list says which plans are replaced', () => {
  const out = s(changePanel({ mode: 'again', phase: 'ready', preview: prev('again') }));
  assert.match(out, /Thu, 24 December: a new plan <span class="cal-was">replaces &quot;Plan s0&quot;<\/span>/);
  assert.match(out, /Change 29 days/);
  assert.match(out, /<h3[^>]*>Plan again</);
});

test('the panel in its other states: loading, failed, nothing to change, at work, done, a stale list', () => {
  assert.match(s(changePanel({ mode: 'fill', phase: 'loading' })), /Checking your days/);
  assert.match(s(changePanel({ mode: 'fill', phase: 'failed', why: 'offline' })), /role="alert"[\s\S]*Could not check your days: offline/);
  const full = previewChange({ mode: 'fill', start: '2026-12-24', slots: slots(30), videos: [], now, tz: TZ, time: '18:30' });
  const none = s(changePanel({ mode: 'fill', phase: 'ready', preview: full }));
  assert.match(none, /Nothing to change/);
  assert.doesNotMatch(none, /confirm-change/);
  assert.match(s(changePanel({ mode: 'fill', phase: 'working', preview: prev('fill') })), /aria-busy="true"[^>]*>Planning…</);
  assert.match(s(changePanel({ mode: 'fill', phase: 'done', say: 'Planned 3 days.' })), /role="status">Planned 3 days\./);
  assert.match(s(changePanel({ mode: 'fill', phase: 'ready', preview: prev('fill'), say: 'Your days changed while this was open. Check the list again.', bad: true })), /say bad"[^>]*>Your days changed/);
});

test('the two plan buttons say whether their list is open', () => {
  assert.match(s(changeButtons('')), /data-act="fill" aria-expanded="false"[\s\S]*data-act="again" aria-expanded="false"/);
  assert.match(s(changeButtons('again')), /data-act="again" aria-expanded="true"/);
});

test('a day Post cannot take says so in one line and offers no link; the list of untouched days counts only days with a script, a video or a post', () => {
  const far = day(build({ start: '2027-03-22', readyId: 'r1' }), '2027-03-24');
  const out = s(dayView(far, {}, {}));
  assert.doesNotMatch(out, /Schedule a video</);
  assert.match(out, /scheduled up to 89 days ahead/);
  const panel = s(changePanel({ mode: 'fill', phase: 'ready', preview: { ...prev('fill'), untouched: 3 } }));
  assert.match(panel, /3 days with a script, a video or a post are not touched/);
});

test('while the plan is on its way the question cannot be cancelled, and says so', () => {
  const sending = s(changePanel({ mode: 'fill', phase: 'sending', preview: prev('fill') }));
  assert.doesNotMatch(sending, /cancel-change/);
  assert.match(sending, /confirm-change[^>]*aria-busy="true"/);
  assert.match(sending, /cannot be cancelled/);
  assert.match(s(changePanel({ mode: 'fill', phase: 'working', preview: prev('fill') })), /cancel-change/, 'while the days are checked again he can still cancel');
});

test('a day with an unsaved edit keeps the typed words in the form, and the question before leaving is a real question', () => {
  const p = day(build({ plans: [slot('s', '2026-12-25')] }), '2026-12-25').plans[0];
  assert.match(s(editForm(p, { values: { title: 'Typed', hook: '', date: '2026-12-25', status: 'planned', notes: '' } })), /value="Typed"/);
  const asking = s(dayView(day(build({ plans: [slot('s', '2026-12-25')] }), '2026-12-25'), { editing: 's', asking: true }, {}));
  assert.match(asking, /role="alertdialog"/);
  assert.match(asking, /data-act="leave-cancel"[^>]*>Keep editing</);
  assert.match(asking, /data-act="leave-go"[^>]*>Leave and lose my changes</);
});
