// "Ask for changes" on the real Edit route (public/v5/features/edit/ask.route.js), on a stand-in page with a stand-in server that runs the real editor
// commands. The AI is never called: the server's answer is made up here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, TAKE_ID, fakeVideo, open, settle } from './v5-edit-route-kit.js';

const PATH = `/api/content/${ID}/editor`;
const settings = (proposals = true) => ({ '/api/settings': () => ({ settings: { publishing: { platforms: ['instagram'] }, aiEdit: { proposals } } }) });
const cut = (firstWord, lastWord) => ({ type: 'words.cut', takeId: TAKE_ID, ranges: [{ firstWord, lastWord }], cut: true });
const ITEMS = [
  { index: 0, kind: 'line.decision', why: 'It says the same again', flags: [], command: { type: 'line.decision', lineId: 's3:1', decision: 'drop' } },
  { index: 1, kind: 'words.cut', why: 'A false start', flags: [], command: cut(9, 10) },
  { index: 2, kind: 'caption.line', why: 'Spelling', flags: ['check against voice'], command: { type: 'caption.line', lineId: 'hook:1', text: 'Seeds need water to grow!' } },
];
const ready = (over = {}) => ({ id: 'job_1', status: 'succeeded', state: 'ready', request: 'cut what I say twice', reader: 'google', canWrite: true,
  proposal: { baseVersionId: 'ver_2', draftRev: 2, items: ITEMS, skipped: [{ index: 3, reason: 'This change touches the hook', kind: 'words.cut' }], reply: '', by: 'ai', model: 'm', truncated: {} }, ...over });
const NONE = { status: 'none', reader: 'google', canWrite: true };
const panel = (p) => p.shown('#e-ask');
const posts = (p, end) => p.writes.filter((w) => w.path.endsWith(end));
/** Opens Edit with the switch on; `answer` is what the server says now (it can be changed by the test). */
async function screen(t, answer = NONE, over = {}) {
  const now = { answer };
  const p = await open(t, { proposal: (state) => (typeof now.answer === 'function' ? now.answer(state) : now.answer), reads: settings(), ...over });
  return { p, now };
}
/** He writes in the box, as the browser tells it. */
async function type(p, value) {
  const box = p.node('#e-ask-text');
  box.value = value;
  await p.tell('input', { id: 'e-ask-text', value, dataset: {} });
}
const inBox = (p) => p.node('#e-ask-text').value;

test('the way in stands in More, and nothing is asked of the server while it is switched off', async (t) => {
  const p = await open(t, { reads: settings(false) });
  assert.match(p.shown('#e-head'), /data-askfor="open"[^>]*>Ask for changes/);
  assert.ok(!p.gets.some((g) => g.endsWith('/proposal')));
  await p.click({ askfor: 'open' }); // what it says then, and the switch in it: v5-edit-ask-switch.test.js
  assert.doesNotMatch(panel(p), /<textarea|<button[^>]*aria-disabled/, 'no form and no dead button');
  assert.equal(await p.key('Escape'), true);
  assert.equal(panel(p), '');
});

test('he asks in his own words; it says so while it works, and the edit stays usable', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { p, now } = await screen(t);
  await p.click({ askfor: 'open' });
  assert.match(panel(p), /What should be different\?/);
  assert.match(panel(p), /Google(&#39;|')s free AI/);
  await type(p, 'jo do baar bola hai woh kaat do');
  await p.click({ askfor: 'send' });
  assert.deepEqual(posts(p, '/propose').map((w) => w.body), [{ request: 'jo do baar bola hai woh kaat do', attempt: 1, baseVersionId: 'ver_2', draftRev: 2, reader: 'google' }], 'with the edit it shows, and who the page said reads his words');
  assert.match(panel(p), /Looking through your words/);
  assert.equal(p.leave(), false, 'a question is not a change of his: he can leave');
  await p.click({ askfor: 'close' });
  assert.match(p.shown('#e-askline'), /Looking through your words/);
  now.answer = ready();
  t.mock.timers.tick(2000);
  await settle();
  assert.match(p.shown('#e-askline'), /3 changes wait for your yes\./);
  await p.click({ askfor: 'show' });
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /changes are made/);
  assert.doesNotMatch(panel(p), /jo do baar bola hai/, 'the wish is done: the box is empty for the next one');
});

test('a wish that is too short is not sent; a ready wish fills the box', async (t) => {
  const { p } = await screen(t);
  await p.click({ askfor: 'open' });
  await p.click({ askfor: 'send' });
  assert.match(panel(p), /3 letters or more/);
  assert.equal(posts(p, '/propose').length, 0);
  await p.click({ askfor: 'wish:twice' });
  await p.click({ askfor: 'send' });
  assert.equal(posts(p, '/propose')[0].body.request, 'Cut what I say twice');
});

test('coming back finds the answer: in the order of the video, ticked but for what he has to hear', async (t) => {
  const { p } = await screen(t, ready());
  assert.match(p.shown('#e-askline'), /3 changes wait for your yes\./);
  await p.click({ askfor: 'show' });
  assert.equal(p.shown('#e-askline'), '', 'the panel says it now');
  assert.deepEqual([...panel(p).matchAll(/data-askpick="(\d)"( checked)?/g)].map((m) => [m[1], Boolean(m[2])]), [['2', false], ['1', true], ['0', true]]);
  assert.match(panel(p), /Do these 2/);
  assert.match(panel(p), /1 more did not fit your video/);
  assert.match(panel(p), /class="btn k" data-askfor="do"/);
  assert.doesNotMatch(p.shown('#e-head'), /class="btn k"/, 'one black button at a time');
});

test('"Do these" is one step of the edit, and one Undo takes it back', async (t) => {
  const { p } = await screen(t, ready());
  const before = p.truth();
  await p.click({ askfor: 'show' });
  await p.click({ askfor: 'do' });
  assert.deepEqual(posts(p, '/accept').map((w) => w.body), [{ proposalId: 'job_1', pick: [0, 1] }]);
  assert.equal(p.truth().takePlan.wordCuts[0].ranges.length, 1);
  assert.match(panel(p), /2 changes are made\. One Undo takes them back\./);
  assert.match(p.shown('#e-head'), /class="btn k" id="e-next"/, 'Next is the one black button again');
  await p.click({ askfor: 'undo' });
  assert.deepEqual(p.truth(), before);
  assert.doesNotMatch(panel(p), /changes are made/);
});

test('he takes one tick away, or puts one on', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  await p.tell('change', { dataset: { askpick: '0' }, checked: false });
  await p.tell('change', { dataset: { askpick: '2' }, checked: true });
  await p.click({ askfor: 'do' });
  assert.deepEqual(posts(p, '/accept')[0].body.pick, [1, 2]);
});

test('"None of these" puts the list away and changes nothing', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  await p.click({ askfor: 'none' });
  assert.equal(posts(p, '/skip').length, 1);
  assert.match(panel(p), /None of them was used/);
  assert.match(panel(p), /<textarea/);
  assert.equal(p.state.rev, 2);
});

test('a change he makes himself makes the answer out of date: it says so and offers to ask again with the same wish', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ w: '1' });
  assert.equal(p.shown('#e-askline'), '');
  await p.click({ askfor: 'open' });
  assert.match(panel(p), /Your video changed after this answer/);
  assert.match(panel(p), /<textarea[^>]*>cut what I say twice<\/textarea>/);
  assert.match(panel(p), />Ask again</);
});

test('one that does not fit any more loses its tick and says why; the others stay', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  p.refuseWrite(1, 409, { code: 'suggest_no_longer_fits', message: 'Some of the changes', details: { items: [{ index: 0, reason: 'That script line does not exist' }] } });
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /This one does not fit any more\. That script line does not exist/);
  assert.match(panel(p), /Do this one/);
  await p.click({ askfor: 'do' });
  assert.deepEqual(posts(p, '/accept')[1].body.pick, [1]);
});

test('no change found: the reason is told and he can ask for something else', async (t) => {
  const { p } = await screen(t, ready({ proposal: { ...ready().proposal, items: [], skipped: [], reply: 'Nothing is said twice.' } }));
  assert.equal(p.shown('#e-askline'), '');
  await p.click({ askfor: 'open' });
  assert.match(panel(p), /No change was found for this\./);
  assert.match(panel(p), /Nothing is said twice\./);
  assert.match(panel(p), /<textarea[^>]*>[^<]{3,}<\/textarea>/, 'his wish stands there, to be said in another way');
});

test('a failure and the limit of an hour are told in plain words, and he can ask again', async (t) => {
  const { p, now } = await screen(t, { id: 'job_1', status: 'failed', request: 'cut what I say twice', error: 'The free AI has reached its limit for now. — Nothing was changed.', reader: 'google', canWrite: true });
  assert.equal(p.shown('#e-askline'), '', 'a failure of another day is no news');
  await p.click({ askfor: 'open' });
  assert.match(panel(p), /There is no answer\. The free AI has reached its limit for now\. Try again later\./);
  now.answer = NONE;
  p.refuseWrite(1, 429, { code: 'suggest_rate_limited', message: 'You have asked 20 times' });
  await p.click({ askfor: 'send' });
  assert.match(panel(p), /You have asked 20 times in the last hour/);
});

test('on the phone it says that asking works on the laptop', async (t) => {
  const { p } = await screen(t, { ...NONE, canWrite: false });
  await p.click({ askfor: 'open' });
  assert.match(panel(p), /works on the laptop, not on the phone/);
  assert.doesNotMatch(panel(p), /<textarea|Settings/);
});

test('Play at an item plays that place with a second before and after, marks its words in the text, and a second press stops', async (t) => {
  const video = fakeVideo();
  const { p } = await screen(t, ready(), { video });
  await p.click({ askfor: 'show' });
  await p.click({ askfor: 'play:1' });
  assert.equal(video.paused, false);
  assert.equal(Math.round(video.currentTime * 10) / 10, 3.5, 'words 9 and 10 start at 4.5');
  assert.match(p.shown('#e-doc'), /class="w[^"]*sel[^"]*"[^>]*data-w="9"|data-w="9"[^>]*class="w[^"]*sel/);
  assert.match(panel(p), /data-askfor="play:1"[^>]*>Stop</);
  await p.click({ askfor: 'play:1' });
  assert.equal(video.paused, true);
  assert.match(panel(p), /data-askfor="play:1"[^>]*>Play</);
});

test('one panel at a time: What changed puts it away, and the other way round', async (t) => {
  const { p } = await screen(t, NONE, { history: true });
  await p.click({ chg: 'toggle' });
  await p.click({ askfor: 'open' });
  assert.equal(p.shown('#e-changes'), '');
  await p.click({ chg: 'toggle' });
  assert.equal(panel(p), '');
});

/** Another window of the app changed the edit: the server holds a newer one than this page. */
const elsewhere = (p) => { p.state.rev += 1; p.state.pkg = { ...p.state.pkg, takePlan: { ...p.state.pkg.takePlan, lines: p.state.pkg.takePlan.lines.map((l) => (l.id === 's2:1' ? { ...l, status: 'dropped' } : l)) } }; };
const at = (draftRev) => ready({ id: 'job_2', proposal: { ...ready().proposal, draftRev } });

test('the edit was changed in another window: the answer for that edit gives its list here, over the newest words', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { p, now } = await screen(t);
  await p.click({ askfor: 'open' });
  await p.click({ askfor: 'wish:twice' });
  elsewhere(p);
  await p.click({ askfor: 'send' });
  now.answer = at(3);
  t.mock.timers.tick(2000);
  await settle();
  assert.match(panel(p), /Do these 2/);
  assert.equal(p.writes.length, 1, 'the edit was only read');
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /2 changes are made/);
});

test('"Do these" on a list that another window made old: the edit is read again, his wish stands in the box, and Ask again gives a list', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { p, now } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  elsewhere(p);
  now.answer = ready({ state: 'stale' });
  p.refuseWrite(1, 409, { code: 'suggest_stale', message: 'The video changed since this suggestion: ask again' });
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /the list you had does not fit any more\. Ask again\./);
  assert.match(panel(p), /<textarea[^>]*>cut what I say twice<\/textarea>/);
  await p.click({ askfor: 'send' });
  assert.deepEqual(posts(p, '/propose').map((w) => w.body.request), ['cut what I say twice']);
  now.answer = at(3);
  t.mock.timers.tick(2000);
  await settle();
  assert.match(panel(p), /Do these 2/);
});

test('"Do these" on words a new listening changed: the server still calls the list ready, but it goes, and he can ask again with his wish', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  p.refuseWrite(1, 409, { code: 'suggest_stale', message: 'The video changed since this suggestion: ask again' });
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /the list you had does not fit any more\. Ask again\./);
  assert.doesNotMatch(panel(p), /Do these/, 'a list that can never be used is not shown again');
  assert.match(panel(p), /<textarea[^>]*>cut what I say twice<\/textarea>/);
  await p.click({ askfor: 'send' });
  assert.deepEqual(posts(p, '/propose').map((w) => w.body.request), ['cut what I say twice']);
});

test('what he typed stays in the box when what stands above it goes, and only what stands in the box is sent', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /changes are made/);
  await type(p, 'music thoda kam karo');
  p.node('#e-ask-text').value = ''; // a drawing gave the page a new box
  await p.click({ w: '20' });
  assert.doesNotMatch(panel(p), /changes are made/);
  assert.equal(inBox(p), 'music thoda kam karo');
  await type(p, '');
  await p.click({ askfor: 'send' });
  assert.match(panel(p), /3 letters or more/);
  assert.equal(posts(p, '/propose').length, 0, 'an empty box sends nothing');
});

test('"Do these" was saved but its answer got lost: it says so, once, with Undo', async (t) => {
  const { p, now } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  p.refuseWrite(1, 502, {}, { after: true });
  now.answer = (state) => (state.rev > 2 ? ready({ state: 'accepted' }) : ready());
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /2 changes are made\. One Undo takes them back\./);
  assert.match(panel(p), /data-askfor="undo"/);
  assert.doesNotMatch(panel(p), /class="say bad"/);
  assert.equal(p.truth().takePlan.wordCuts[0].ranges.length, 1);
  assert.equal(p.leave(), false, 'nothing is in doubt any more');
});

test('an answer that comes while the panel is closed is told in one line, also one that does not fit and one with nothing in it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const line = (p) => p.shown('#e-askline').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [answer, words] of [[{ ...ready(), proposal: { ...ready().proposal, items: [] } }, 'No change was found for your wish. Show'], [ready({ state: 'stale' }), 'Your video changed, so the answer does not fit any more. Show']]) {
    const { p, now } = await screen(t);
    await p.click({ askfor: 'open' });
    await p.click({ askfor: 'wish:twice' });
    await p.click({ askfor: 'send' });
    await p.click({ askfor: 'close' });
    now.answer = answer;
    t.mock.timers.tick(2000);
    await settle();
    assert.equal(line(p), words);
    await p.click({ askfor: 'show' });
    await p.click({ askfor: 'close' });
    assert.equal(line(p), '', 'he has seen it');
  }
});

test('the switch went off, or the key went, while a list is there: that is the reason that is said, not the laptop', async (t) => {
  for (const [more, words, link] of [[{ reader: 'noKey' }, /It needs a free Gemini key/, /href="#\/settings\/accounts\?field=gemini_api_key&(amp;)?back=/], [{ canWrite: false }, /Asking works on the laptop\. Here you can read/, null]]) {
    const { p } = await screen(t, ready(more));
    await p.click({ askfor: 'show' });
    assert.match(panel(p), words);
    if (link) assert.match(panel(p), link); else assert.doesNotMatch(panel(p), /settings/);
    if (link) assert.doesNotMatch(panel(p), /laptop/);
    assert.doesNotMatch(panel(p), /data-askfor="do"/);
  }
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  p.refuseWrites(404, { code: 'suggest_not_enabled', message: 'AI suggestions are not switched on' });
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /Ask for changes is switched off\./);
  assert.doesNotMatch(panel(p), /laptop/);
});

test('on the phone, Show opens the wait of an answer that is on its way', async (t) => {
  const { p } = await screen(t, { id: 'job_1', status: 'running', request: 'cut what I say twice', reader: 'google', canWrite: false });
  assert.match(p.shown('#e-askline'), /Looking through your words/);
  await p.click({ askfor: 'show' });
  assert.match(panel(p), /You asked: cut what I say twice/);
  assert.doesNotMatch(panel(p), /laptop/);
});

test('another wish is at work already (another window): it shows that one, and his own stays in the box', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { p, now } = await screen(t, NONE, { running: true });
  await p.click({ askfor: 'open' });
  await type(p, 'captions theek karo');
  now.answer = { id: 'job_0', status: 'running', request: 'cut what I say twice', reader: 'google', canWrite: true };
  await p.click({ askfor: 'send' });
  assert.match(panel(p), /You asked: cut what I say twice/);
  now.answer = ready({ proposal: { ...ready().proposal, items: [] } });
  t.mock.timers.tick(2000);
  await settle();
  assert.equal(inBox(p), 'captions theek karo');
});

test('Undo in the panel keeps the keyboard there', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  await p.click({ askfor: 'do' });
  const before = p.focusCount('#e-ask h2');
  globalThis.document.activeElement = globalThis.document.body; // the button he pressed goes away with what it said
  await p.click({ askfor: 'undo' });
  assert.equal(p.focusCount('#e-ask h2'), before + 1);
});

test('without a video on the page there is no Play in the list, and none after "Do these"', async (t) => {
  const { p } = await screen(t, ready());
  await p.click({ askfor: 'show' });
  assert.match(panel(p), /Do these 2/);
  assert.doesNotMatch(panel(p), /data-askfor="play/);
  await p.click({ askfor: 'do' });
  assert.match(panel(p), /changes are made/);
  assert.doesNotMatch(panel(p), /data-askfor="hear"/);
});
