// The Takes screen's markup (pure): a strip for each take, the open one with its words, the questions before anything is
// lost, and no control the app cannot back. All made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { takesModel } from '../public/v5/features/takes/takes.model.js';
import { bodyView, errorView, topView } from '../public/v5/features/takes/takes.view.js';

const words = ['Water', 'the', '<b>plant</b>', 'every', 'morning'].map((text, i) => ({ text, start: i, end: i + 0.8 }));
const take = (id, extra = {}) => ({
  id, name: `${id}.mp4`, url: `/files/uploads/${id}.mp4`, proxyUrl: null, createdAt: '2026-12-20T10:00:00.000Z', seconds: 42, clipped: false, measured: true,
  transcript: { words: 5, source: 'Whisper', text: 'x' }, exclude: [], unheard: null, ...extra,
});
const PLAN = { engine: 'lines', madeAt: '2026-12-21T10:00:00.000Z', points: [], lines: [{ id: 'hook:1', status: 'kept', takeId: 'ast_a', start: 0, end: 2 }], pieces: [], leftOut: [] };
const answer = (over = {}) => ({
  takes: [take('ast_a'), take('ast_b', { createdAt: '2026-12-20T11:00:00.000Z' })], total: 2, maxTakes: 30, plan: PLAN, joined: { madeAt: '2026-12-21T10:05:00.000Z' },
  jobs: {}, kaggle: true, offlineSpeech: false, ...over,
});
const model = (over, more = {}) => takesModel({ answer: answer(over), words: { lines: 1, takes: [{ id: 'ast_a', words, says: [1] }, { id: 'ast_b', words, says: [] }] }, jobs: [], video: {}, changed: null, ...more });
const ui = (over = {}) => ({ id: 'cnt_1', open: 'ast_a', ask: null, busy: false, marking: null, said: null, ...over });
const page = (m, u = ui()) => String(bodyView(m, u));
const count = (text, part) => text.split(part).length - 1;

test('while a question is open, the button that asked it is not shown a second time', () => {
  const m = model();
  const asked = page(m, ui({ open: m.strips[0].id, ask: { kind: 'out', take: m.strips[0].id } }));
  assert.equal(asked.split(`data-act="out" data-take="${m.strips[0].id}"`).length - 1, 0);
  assert.match(asked, /data-act="ask-yes"/);
});

test('a strip for each take; only the open one has its words and player, the others one button to open', () => {
  const out = page(model());
  assert.equal(count(out, 'data-strip='), 2);
  assert.equal(count(out, 'data-player='), 1);
  assert.equal(count(out, 'data-act="word"'), 5);
  assert.equal(count(out, 'data-act="open"'), 2);
  assert.match(out, /Used for line 1/);
  assert.match(out, /Says 1 of 1 sentence\./);
  assert.match(out, /\/api\/takes\/ast_a\/frame\?t=3\.50/);
  assert.doesNotMatch(out, /<b>plant<\/b>/, 'his words are text, never markup');
  assert.doesNotMatch(out, /style=/);
});

test('a marked part is struck through and can be taken back; a left out take has a way back and no hearing again', () => {
  const marked = page(model({ takes: [take('ast_a', { exclude: [{ from: 1, to: 2.8 }] })] }));
  assert.equal(count(marked, 'tk-word struck'), 2);
  assert.match(marked, /data-act="part-back"[^>]*data-i="0"/);
  const out = page(model({ takes: [take('ast_a', { exclude: [{ from: 0, to: 42 }] })] }));
  assert.match(out, /tk-strip[^"]* out/);
  assert.match(out, /data-act="back"/);
  assert.doesNotMatch(out, /data-act="hear"/);
  assert.match(out, /Left out\. The video still uses line 1 from it\./);
});

test('remove for good is shown only for a take no choice names', () => {
  assert.doesNotMatch(page(model()), /data-act="remove"[^>]*data-take="ast_a"/);
  assert.match(page(model(), ui({ open: 'ast_b' })), /data-act="remove"[^>]*data-take="ast_b"/);
});

test('each question is an alert with the safe answer first, names the take and says what happens', () => {
  const outAsk = page(model(), ui({ ask: { kind: 'out', take: 'ast_a' } }));
  assert.match(outAsk, /role="alertdialog"/);
  assert.match(outAsk, /Leave out Take 1\? The video uses line 1 from it\./);
  assert.ok(outAsk.indexOf('data-act="ask-no"') < outAsk.indexOf('data-act="ask-yes"'));
  const remove = page(model(), ui({ open: 'ast_b', ask: { kind: 'remove', take: 'ast_b' } }));
  assert.match(remove, /Remove Take 2 \(ast_b\.mp4\) for good\?.*cannot be undone/);
  assert.match(page(model(), ui({ ask: { kind: 'hear', take: 'ast_a' } })), /The new words replace these/);
  const later = { plan: { ...PLAN, madeAt: '2026-12-23T10:00:00.000Z' } };
  assert.match(page(model(later), ui({ ask: { kind: 'join' } })), /Put the chosen takes into the video\?/);
  assert.match(page(model(later, { video: { approved: true } }), ui({ ask: { kind: 'join' } })), /takes the approval away/);
});

test('marking: the words ask for the first and then the last one; the picked part is said before it is saved', () => {
  const start = page(model(), ui({ marking: { take: 'ast_a', first: null, last: null } }));
  assert.match(start, /Press the first word of the part/);
  assert.doesNotMatch(start, /data-act="mark-save"/);
  const picked = page(model(), ui({ marking: { take: 'ast_a', first: 0, last: 1 } }));
  assert.match(picked, /You picked: “Water the”/);
  assert.match(picked, /The video uses line 1 from these words\./);
  assert.match(picked, /data-act="mark-save"/);
  assert.equal(count(picked, 'tk-word picked'), 2);
});

test('listening to a take with no words says it also listens to the others that have none', () => {
  const two = page(model({ takes: [take('ast_a', { transcript: null }), take('ast_b', { transcript: null })] }));
  assert.match(two, /also writes down the words of the other takes that have none yet/);
  assert.doesNotMatch(page(model({ takes: [take('ast_a', { transcript: null }), take('ast_b')] })), /also writes down/);
});

test('running work: said once, a Stop only while it waits; an old choice has one button to choose again', () => {
  const waiting = page(model({ jobs: { plan: { status: 'queued' } } }, { jobs: [{ id: 'job_2', type: 'takes.plan', status: 'queued', payload: {} }] }));
  assert.match(waiting, /data-act="stop"[^>]*data-job="job_2"/);
  const running = page(model({ jobs: { transcribe: { status: 'running' } } }));
  assert.doesNotMatch(running, /data-act="stop"/);
  assert.match(running, /cannot be stopped from here/);
  const old = page(model({}, { changed: { planAt: PLAN.madeAt, excludes: { ast_a: [{ from: 30, to: 31 }] } } }));
  assert.equal(count(old, 'data-act="choose"'), 1);
  assert.doesNotMatch(page(model()), /data-act="choose"/);
  assert.doesNotMatch(page(model({}, { changed: null }), ui({ ask: { kind: 'choose' } })), /not kept/);
  const picked = model({ plan: { ...PLAN, lineChoices: [{ lineId: 'hook:1' }] } }, { changed: { planAt: PLAN.madeAt, excludes: { ast_a: [{ from: 30, to: 31 }] } } });
  assert.match(page(picked, ui({ ask: { kind: 'choose' } })), /The tellings you picked and the trims you made in Edit are not kept\./);
  assert.match(page(model({ plan: null, joined: null })), /data-act="choose"[^>]*>Choose the takes</);
});

test('no takes: one line and the way to record; the top names the video and goes back', () => {
  const none = page(model({ takes: [], total: 0, plan: null }));
  assert.match(none, /This video has no takes yet\./);
  assert.match(none, /href="#\/record\/cnt_1"/);
  const top = String(topView({ title: 'A <garden> video', lang: 'en' }));
  assert.match(top, /href="#\/videos"/);
  assert.match(top, /A &lt;garden&gt; video/);
  assert.match(String(errorView({ message: 'No', fix: 'Again' })), /data-act="retry"/);
});

test('a closed strip says where the sound goes beside "Write down its words", before he presses', () => {
  const out = page(model({ takes: [take('ast_a'), take('ast_b', { transcript: null })] }));
  const strip = out.split('data-strip="ast_b"')[1].split('</article>')[0];
  assert.match(strip, /data-act="hear"/);
  assert.match(strip, /Kaggle/);
});

test('beside "Record another take" stands a white "Add files", also with no takes yet; not while the sheet for them is open', () => {
  const ways = page(model());
  assert.match(ways, /Record another take<\/a><button type="button" class="btn sm" data-act="add" data-focus="add">Add files<\/button>/);
  const none = page(model({ takes: [], total: 0 }));
  assert.match(none, /<a class="btn k"[^>]*>Record a take<\/a><button type="button" class="btn" data-act="add" data-focus="add">Add files<\/button>/);
  assert.doesNotMatch(page(model(), ui({ adding: true })) + page(model({ takes: [], total: 0 }), ui({ adding: true })), /data-act="add"|btn k/, 'the one black button stands on that sheet');
});

test('while the app waits for more files he may start it now; a wait of seconds, or a run that is on, has no such button', () => {
  const waits = (seconds, status = 'queued') => page(model({ jobs: { transcribe: { status, id: 'job_1', startsAt: new Date(Date.now() + seconds * 1000).toISOString() } } }));
  assert.match(waits(110), /At [^<]* the app writes down the words[^<]*<\/b>.*data-act="start"[^>]*>Start now<\/button>.*data-act="stop"/s);
  assert.doesNotMatch(waits(5) + waits(0, 'running'), /data-act="start"/);
});

test('a recording before its first edit: no button that chooses the takes, one sentence and the way to Edit', () => {
  const before = page(model({ plan: null, joined: null, firstEdit: { ready: true, making: null } }));
  assert.doesNotMatch(before, /data-act="(?:choose|join)"/);
  assert.match(before, /<b>Your first edit comes first\.<\/b> It is made in Edit, from what you said\./);
  assert.match(before, /<a class="btn k" href="#\/edit\/cnt_1">Go to Edit/);
  assert.match(page(model({ plan: null, joined: null })), /data-act="choose"/, 'a video with a script keeps it');
  assert.doesNotMatch(page(model()), /comes first/);
});
