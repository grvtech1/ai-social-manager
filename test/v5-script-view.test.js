// App v5 P1B (PR B4): the Script screen's page parts. Pure renderers: model in, markup out (core/html.js escapes every value).
// Rules under test: escaping, no style attribute, no emoji, no Hinglish in UI strings, one tag class per look, the "Sample" caption,
// an Undo button only with an id, and the phone (canWrite false) disabling every write.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { linesView, frameView, lookNotesView } from '../public/v5/features/script/lines.view.js';
import { hooksView } from '../public/v5/features/script/hooks.view.js';
import { stateView } from '../public/v5/features/script/state.view.js';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { stateModel } from '../public/v5/features/script/states.model.js';
import { lookNotes } from '../public/v5/features/script/lines.model.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = (over = {}, approval) => fromLooks({ ...DATA, ...over }, approval);
const line = (over) => ({ ...DATA.lines[1], ...over });
const noStyle = (out) => assert.doesNotMatch(out, /style=|\son[a-z]+=|<script/i);
const EVIL = '<script>alert(1)</script> "quoted" & \'single\'';

test('linesView: one row per line with its number, time, words, tag and frame; the hook line is the hot one', () => {
  const out = String(linesView(state(), {}));
  assert.equal((out.match(/class="ln( hot)?"/g) ?? []).length, 8);
  assert.equal((out.match(/class="ln hot"/g) ?? []).length, 1, 'only the hook line');
  assert.match(out, /<div class="ln hot"[^>]*data-line="s1"><span class="n">1<\/span><span class="tm">0:00<\/span>/);
  assert.match(out, /<span class="tm">0:41<\/span>/);
  assert.match(out, /Gemini ab aapka kaam khud karega\? Free mein\./);
  assert.match(out, /<small class="role">Hook<\/small>/);
  assert.match(out, /<small class="role">Ask for comments<\/small>/);
  noStyle(out);
});

test('linesView: his words carry the language (hi-Latn); English words carry none', () => {
  assert.match(String(linesView(state(), {})), /<span class="tw" lang="hi-Latn">Gemini ab aapka/);
  assert.doesNotMatch(String(linesView(state({ lang: 'english' }), {})), /lang=/);
});

test('linesView: each look has its own tag class and word (the tag is a button he can press)', () => {
  const out = String(linesView(state(), {}));
  for (const [look, cls, label] of [['face', 't-face', 'Your face'], ['3d', 't-3d', '3D'], ['screen', 't-scr', 'Real screen'], ['riso', 't-riso', 'Paper drawing'], ['clip', 't-clip', 'AI clip'], ['text', 't-text', 'Text card']]) {
    assert.match(out, new RegExp(`<button type="button" class="tag ${cls}" data-look="${look}"[^>]*>${label}</button>`), look);
  }
});

test('linesView: Text card and Your face are told apart by the word on the tag and by the drawn card frame (both tags are yellow)', () => {
  const out = String(linesView(state(), {}));
  assert.match(out, /class="tag t-text" data-look="text"[^>]*>Text card</);
  assert.match(out, /class="tag t-face" data-look="face"[^>]*>Your face</);
  assert.match(out, /<span class="fr txtcard"><span>Tasks<\/span><\/span>/);
});

test('linesView: a line with no look yet has no tag, a plain "Pick a look" button and a neutral frame', () => {
  const out = String(linesView(state(), {}));
  const row = out.match(/<div class="ln"[^>]*data-line="s7">.*?<\/div><\/div>/s)[0];
  assert.doesNotMatch(row, /class="tag /);
  assert.match(row, /<button type="button" class="btn sm lk-pick" data-tag="s7"[^>]*>Pick a look<\/button>/);
  assert.match(row, /<span class="fr none"><\/span>/);
});

test('linesView: a look this screen does not know is shown as an "Other look" tag with a plain note, and can still be changed', () => {
  const odd = fromLooks({ ...DATA, lines: DATA.lines.map((l) => (l.lineId === 's2' ? { ...l, look: 'hologram' } : l)) });
  const out = String(linesView(odd, {}));
  const row = out.match(/<div class="ln"[^>]*data-line="s2">.*?<\/div><\/div>/s)[0];
  assert.match(row, /<button type="button" class="tag" data-look="other" data-tag="s2"[^>]*>Other look<\/button>/);
  assert.match(row, /<small class="why">This look is not known to this screen<\/small>/);
  assert.doesNotMatch(row, /hologram/, 'the raw key is not shown');
  assert.doesNotMatch(row, /Pick a look/);
});

test('scriptView: a ready script with no valid lines shows a plain message and Try again, not an empty list', () => {
  const out = String(scriptView(state({ lines: [], lineCount: 0, unplanned: 0 }), {}, { id: 'cnt_1' }));
  assert.match(out, /<h2>This script has no lines<\/h2>/);
  assert.match(out, /data-act="retry">Try again<\/button>/);
  assert.doesNotMatch(out, /class="lines"/);
});

test('linesView: the AI\'s reason is shown on its lines; his own picks show "Your pick" and no AI reason', () => {
  const out = String(linesView(state(), {}));
  assert.match(out, /<small class="why">A real page backs this line\.<\/small>/);
  assert.equal((out.match(/class="own">Your pick</g) ?? []).length, 2, 'lines 4 and 5 are his');
  const row4 = out.match(/<div class="ln"[^>]*data-line="s4">.*?<\/div><\/div>/s)[0];
  assert.doesNotMatch(row4, /class="why"/);
});

test('frameView: a take or page frame is an image, a text card is drawn (no image), a sample says "Sample" under it, none is a neutral well', () => {
  const take = String(frameView({ kind: 'take', url: '/api/takes/ast_1/frame?t=1', text: null, real: true }));
  assert.match(take, /<span class="fr"><img src="\/api\/takes\/ast_1\/frame\?t=1" alt="" loading="lazy" decoding="async"><\/span>/);
  assert.doesNotMatch(take, /Sample/);
  const page = String(frameView({ kind: 'page', url: '/files/pages/a.png', text: null, real: true }));
  assert.match(page, /<img src="\/files\/pages\/a\.png"/);
  const card = String(frameView({ kind: 'card', url: null, text: 'Tasks', real: true }));
  assert.match(card, /<span class="fr txtcard"><span>Tasks<\/span><\/span>/);
  assert.doesNotMatch(card, /<img/);
  const sample = String(frameView({ kind: 'sample', url: '/v5/looks/clip.jpg', text: null, real: false }));
  assert.match(sample, /<span class="frw"><span class="fr"><img src="\/v5\/looks\/clip\.jpg"[^>]*><\/span><small class="smp">Sample<\/small><\/span>/);
  assert.equal(String(frameView({ kind: 'none', url: null, text: null, real: false })), '<span class="fr none"></span>');
  assert.equal(String(frameView({ kind: 'take', url: null, text: null, real: true })), '<span class="fr none"></span>', 'a frame with no usable address is a well, never a broken image');
});

test('every value is escaped: narration, reason, frame text and address, role, title and error text cannot break out of the markup', () => {
  const evil = state({
    lines: [{ ...line({ lineId: 's1', narration: EVIL, reason: EVIL, role: 'hook', look: 'face', source: 'ai', frame: { kind: 'card', url: null, text: EVIL, real: true } }) },
      { ...line({ lineId: 's2', frame: { kind: 'take', url: '/api/takes/a"onclick="x/frame', text: null, real: true } }) }],
    hooks: [{ index: 0, text: EVIL, rationale: EVIL, checksPassed: 1, checksTotal: 4, chosen: true, overTime: false }],
    hookPick: { reason: EVIL, undoId: null },
    title: EVIL,
  });
  const out = String(scriptView(evil, { lineErrors: { s1: EVIL } }, { id: 'cnt_1' }));
  assert.doesNotMatch(out, /<script/i);
  assert.doesNotMatch(out, /"onclick=/);
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;quoted&quot; &amp; &#39;single&#39;/);
  noStyle(out);
  const bad = String(stateView(stateModel({ state: 'failed', error: EVIL }, { id: 'c' }), {}));
  assert.doesNotMatch(bad, /<script/i);
  assert.match(bad, /&lt;script&gt;/);
});

test('script.error is plain text only: shown in a paragraph, never made a link, even when it holds an address', () => {
  const out = String(stateView(stateModel({ state: 'failed', error: 'Failed: see https://evil.example/x <a href="javascript:1">go</a>' }, { id: 'c' }), {}));
  assert.match(out, /<p class="why" role="alert">Failed: see https:\/\/evil\.example\/x &lt;a href=&quot;javascript:1&quot;&gt;go&lt;\/a&gt;<\/p>/);
  assert.equal((out.match(/<a /g) ?? []).length, 0, 'no link at all: the fix is a button');
});

test('the look menu: closed by default; opened it lists the 6 looks (Paper drawing last) with their use, marks the current look, and notes what is made later', () => {
  const closed = String(linesView(state(), {}));
  assert.doesNotMatch(closed, /role="listbox"/);
  assert.match(closed, /data-tag="s3"[^>]*aria-haspopup="listbox" aria-expanded="false"/);
  const open = String(linesView(state(), { menu: { lineId: 's3', active: 'clip' } }));
  assert.equal((open.match(/role="listbox"/g) ?? []).length, 1);
  // It can hold the focus itself: after a double press the guard gives it the focus, so Escape and the arrows still work.
  assert.match(open, /<div class="lmenu" role="listbox"[^>]* tabindex="-1" data-hold="look">/);
  assert.match(open, /data-tag="s3"[^>]*aria-expanded="true"/);
  const options = [...open.matchAll(/<button type="button" role="option" class="lo( act)?" data-pick="([^"]+)" aria-selected="(true|false)"/g)].map((m) => [m[2], m[1] ? 'act' : '', m[3]]);
  assert.deepEqual(options, [['face', '', 'false'], ['3d', '', 'false'], ['screen', '', 'true'], ['clip', 'act', 'false'], ['text', '', 'false'], ['riso', '', 'false']]);
  assert.match(open, /hooks and opinions/);
  assert.equal((open.match(/Planned\. It is made in the Make step/g) ?? []).length, 2, '3D and Paper drawing');
  noStyle(open);
});

test('a line he can change shows its error under it; a busy line cannot be pressed again', () => {
  const out = String(linesView(state(), { lineErrors: { s2: 'This line\'s look changed in another window. Reload.' }, lineBusy: 's3' }));
  assert.match(out, /<p class="say bad" role="alert">This line&#39;s look changed in another window\. Reload\.<\/p>/);
  assert.match(out, /data-tag="s3"[^>]* disabled/);
  assert.doesNotMatch(out.match(/data-tag="s2"[^>]*>/)[0], / disabled/);
});

const ALL_PLANNED = () => state({ unplanned: 0, lines: DATA.lines.map((l) => ({ ...l, look: l.look ?? 'face' })) });
const HAND_PICKED = () => state({ lines: DATA.lines.map((l) => ({ ...l, source: l.look ? 'owner' : null, pickId: null })) });

test('the AI PICK note above the lines: reason + Undo with the pick\'s id; no notes, no markup', () => {
  const out = String(lookNotesView(lookNotes(ALL_PLANNED(), {}), { canWrite: true }));
  assert.match(out, /<div class="pick"><span class="k">AI pick<\/span><span>Looks picked from what each line shows\.<\/span><button type="button" class="u" data-undo="pck_lookplan0001">/);
  assert.equal(String(lookNotesView([], { canWrite: true })), '');
});

test('with a line that has no look the fixture shows the AI PICK with its Undo AND the "Some lines have no look yet" strip with Plan looks again', () => {
  const out = String(lookNotesView(lookNotes(state(), {}), { canWrite: true }));
  assert.match(out, /data-undo="pck_lookplan0001"/);
  assert.match(out, /Some lines have no look yet\./);
  assert.match(out, /<button type="button" class="btn sm" data-act="plan">Plan looks again<\/button>/);
  assert.ok(out.indexOf('class="pick"') < out.indexOf('pick-note'), 'the pick first, the strip under it');
});

test('the note while planning says "Picking looks..."; after Undo it says "Looks taken back" with a visible "Plan looks again" button and no Undo', () => {
  const s = HAND_PICKED();
  const planning = String(lookNotesView(lookNotes(s, { planning: true }), { canWrite: true }));
  assert.match(planning, /role="status" aria-live="polite">Picking looks\.\.\.</);
  const undone = String(lookNotesView(lookNotes(s, { undone: true }), { canWrite: true }));
  assert.match(undone, /Looks taken back/);
  assert.match(undone, /<button type="button" class="btn sm" data-act="plan">Plan looks again<\/button>/);
  assert.doesNotMatch(undone, /data-undo/);
  const missing = String(lookNotesView(lookNotes(s, {}), { canWrite: true }));
  assert.match(missing, /Some lines have no look yet\./);
  assert.match(missing, /data-act="plan"/);
});

test('on the phone: no Undo and a disabled "Plan looks again"; the AI\'s words stay readable', () => {
  const note = String(lookNotesView(lookNotes(ALL_PLANNED(), {}), { canWrite: false }));
  assert.match(note, /Looks picked from what each line shows\./);
  assert.doesNotMatch(note, /data-undo/);
  assert.match(String(lookNotesView([{ kind: 'undone' }], { canWrite: false })), /data-act="plan" disabled/);
});


test('hooksView: "Pick a hook", the AI PICK note (no Undo without an id), 3 cards with words, reason and checks, the chosen one pressed, and the topic', () => {
  const out = String(hooksView(state(), {}));
  assert.match(out, /<h3 id="hk-title">Pick a hook<\/h3>/);
  assert.match(out, /<div class="pick"><span class="k">AI pick<\/span><span>Famous name first/);
  assert.doesNotMatch(out, /data-undo/);
  const cards = [...out.matchAll(/<button type="button" class="hk( on)?" data-hook="(\d)" aria-pressed="(true|false)"/g)].map((m) => [m[2], m[1] ? 'on' : '', m[3]]);
  assert.deepEqual(cards, [['0', 'on', 'true'], ['1', '', 'false'], ['2', '', 'false']]);
  assert.match(out, /<span class="sc">4 of 4 checks<\/span>/);
  assert.match(out, /<span class="sc">3 of 4 checks<\/span>/);
  assert.match(out, /<span class="why">Good, but &quot;assistant&quot; is vague\.<\/span>/);
  assert.match(out, /<span class="late">Too long for the first 3 seconds<\/span>/);
  assert.match(out, /<p class="topic"><b>Topic:<\/b> <span lang="hi-Latn">Gemini ab aapka kaam khud karega<\/span><\/p>/);
  noStyle(out);
});

test('hooksView: an Undo button appears only when the server gave the hook pick an id', () => {
  const out = String(hooksView(state({ hookPick: { reason: 'The AI swapped the hook.', undoId: 'pck_hookpick0001' } }), {}));
  assert.match(out, /data-undo="pck_hookpick0001"/);
  const phone = String(hooksView(state({ canWrite: false, hookPick: { reason: 'The AI swapped the hook.', undoId: 'pck_hookpick0001' } }), {}));
  assert.doesNotMatch(phone, /data-undo/);
});

test('hooksView: choosing another hook of an approved video shows the "needs a new OK" strip with its two buttons', () => {
  const approved = state({}, { approved: true, scheduled: true });
  const out = String(hooksView(approved, { hookStep: 1 }));
  assert.match(out, /<div class="confirm" role="alert" tabindex="-1" data-hold="hk"><b>Changing the hook needs a new OK<\/b><span>Saving this hook needs a new OK\. Your scheduled post will stop\.<\/span>/);
  assert.match(out, /data-hk="confirm"[^>]*>Change the hook<\/button>/);
  assert.match(out, /data-hk="cancel"[^>]*>Keep this hook<\/button>/);
  assert.doesNotMatch(String(hooksView(approved, {})), /class="confirm"/);
});

test('hooksView: the Undo of an AI hook pick asks first on an approved video (hookStep "undo" shows the same strip); not approved: no strip', () => {
  const pick = { reason: 'The AI swapped the hook.', undoId: 'pck_hookpick0001' };
  const approved = state({ hookPick: pick }, { approved: true, scheduled: true });
  const out = String(hooksView(approved, { hookStep: 'undo' }));
  assert.match(out, /data-undo="pck_hookpick0001"/, 'the Undo button stays');
  assert.match(out, /<div class="confirm" role="alert" tabindex="-1" data-hold="hk"><b>Changing the hook needs a new OK<\/b><span>Saving this hook needs a new OK\. Your scheduled post will stop\.<\/span>/);
  assert.match(out, /data-hk="confirm"/);
  assert.doesNotMatch(String(hooksView(state({ hookPick: pick }), { hookStep: 'undo' })), /class="confirm"/);
});

test('hooksView: while a hook is being saved the cards are disabled; the answer shows in a status line', () => {
  const out = String(hooksView(state(), { hookBusy: true, hookMessage: 'Hook changed. The video is being made again.' }));
  assert.equal((out.match(/data-hook="\d"[^>]* disabled/g) ?? []).length, 3);
  assert.match(out, /<p class="say" role="status" aria-live="polite">Hook changed\. The video is being made again\.<\/p>/);
});

test('stateView: each state gives a title, a message and a visible button the screen can listen on', () => {
  const none = String(stateView(stateModel({ state: 'none' }, { id: 'c' }), {}));
  assert.match(none, /<h2>No script yet<\/h2>/);
  assert.match(none, /<button type="button" class="btn k" data-act="write">Write the script<\/button>/);
  const writing = String(stateView(stateModel({ state: 'writing' }, { id: 'c' }), {}));
  assert.match(writing, /<h2>Writing your script<\/h2><p>This takes a few minutes\.<\/p>/);
  assert.match(writing, /<button type="button" class="btn sm" data-act="reload">Reload<\/button>/);
  const failed = String(stateView(stateModel({ state: 'failed', error: 'The AI did not answer in time.' }, { id: 'c' }), {}));
  assert.match(failed, /The AI did not answer in time\./);
  assert.match(failed, /data-act="retry">Try again<\/button>/);
  const rec = String(stateView(stateModel({ state: 'recording' }, { id: 'cnt_1' }), {}));
  assert.match(rec, /<a class="btn k" href="#\/edit\/cnt_1" data-act="edit">Open Edit<\/a>/);
  for (const out of [none, writing, failed, rec]) noStyle(out);
});

test('stateView: while the fix runs the button is disabled and says so; the phone cannot press a write button but can reload', () => {
  const none = stateModel({ state: 'none' }, { id: 'c' });
  assert.match(String(stateView(none, { busy: true })), /data-act="write" disabled aria-busy="true">Starting\.\.\.<\/button>/);
  const phone = String(stateView(none, { canWrite: false }));
  assert.match(phone, /data-act="write" disabled/);
  assert.match(phone, /Change this at the laptop/);
  assert.doesNotMatch(String(stateView(stateModel({ state: 'writing' }, { id: 'c' }), { canWrite: false })), /disabled/, 'Reload stays');
});

test('scriptView (ready): the top row with the stage track at Script, the head with the headline, Made as and Next: Make, the hooks and the lines', () => {
  const out = String(scriptView(state(), {}, { id: 'cnt_1' }));
  assert.match(out, /<a class="back" href="#\/videos">.*My videos<\/a>/);
  assert.match(out, /<h1 class="vt" lang="hi-Latn">Gemini ab aapka kaam khud karega<\/h1>/);
  assert.match(out, /<li class="st now" aria-current="step"><b>1<\/b><span>Script<\/span><\/li>/);
  assert.match(out, /<h2>Your script<\/h2>/);
  assert.match(out, /8 lines · about 48 seconds · each line already has a look \(you can change it\)/);
  assert.match(out, /Made as <b>Full AI video<\/b>/);
  assert.match(out, /<button type="button" class="btn k" data-act="next">Next: Make<svg[^>]*>.*?<\/svg><\/button>/);
  assert.doesNotMatch(out, /Hear it|Switch|Punchier|Shorter/, 'no button without an endpoint behind it');
  assert.match(out, /Pick a hook/);
  assert.match(out, /Tell AI what to change in the script\.\.\./);
  noStyle(out);
});

test('scriptView: a face video says "Your face video"; no script / writing / failed / recording show the state panel instead of the script', () => {
  assert.match(String(scriptView(state({ madeAs: 'face' }), {}, { id: 'c' })), /Made as <b>Your face video<\/b>/);
  for (const [script, text] of [[{ state: 'none' }, 'No script yet'], [{ state: 'writing' }, 'Writing your script'], [{ state: 'failed', error: 'Out of time.' }, 'Out of time.'], [{ state: 'recording' }, 'This video starts from your recording']]) {
    const out = String(scriptView(state({ script, lines: [], hooks: [] }), {}, { id: 'cnt_9' }));
    assert.match(out, new RegExp(text));
    assert.doesNotMatch(out, /class="ln/);
    assert.match(out, /class="steps"/, 'the top row stays');
  }
  assert.match(String(scriptView(fromLooks(null), {}, { id: 'c' })), /This script could not be read/);
});

test('phone (canWrite false): every tag and hook card is disabled, Make can be looked at, and "Change this at the laptop" is said once; reading still works', () => {
  const out = String(scriptView(state({ canWrite: false }), {}, { id: 'c' }));
  assert.equal((out.match(/data-tag="[^"]+"[^>]* disabled/g) ?? []).length, 8, 'all 8 lines');
  assert.equal((out.match(/data-hook="\d"[^>]* disabled/g) ?? []).length, 3);
  assert.match(out, /<a class="btn" href="#\/make\/c">See it in Make<\/a>/);
  assert.match(out, /id="ask-text"[^>]* disabled/);
  assert.equal((out.match(/Change this at the laptop/g) ?? []).length, 1);
  assert.match(out, /Gemini ab aapka kaam khud karega\? Free mein\./);
});

test('scriptView: the answer of an Undo or a plan shows in words under the notes; a refusal shows as an alert', () => {
  const ok = String(scriptView(state(), { noteMessage: 'Looks taken back. One of your own picks was kept.' }, { id: 'c' }));
  assert.match(ok, /<p class="say" role="status" aria-live="polite">Looks taken back\. One of your own picks was kept\.<\/p>/);
  const bad = String(scriptView(state(), { noteError: 'Already undone' }, { id: 'c' }));
  assert.match(bad, /<p class="say bad" role="alert">Already undone<\/p>/);
  assert.doesNotMatch(String(scriptView(state(), {}, { id: 'c' })), /class="say( bad)?" role="(status|alert)"[^>]*>\s*</);
});

test('stateView: a refusal shows under the button, and the new-OK strip (the same one as the ask box) comes before a write', () => {
  const failed = stateModel({ state: 'failed', error: 'Out of time.' }, { id: 'c' });
  assert.match(String(stateView(failed, { error: 'This video is scheduled' })), /<p class="say bad" role="alert">This video is scheduled<\/p>/);
  const strip = { title: 'Write a new script?', why: 'This writes a new script. It becomes a new version of the video.', yes: 'Write a new script', no: 'Keep this script' };
  const out = String(stateView(failed, { strip }));
  assert.match(out, /<div class="confirm" role="alert"><b>Write a new script\?<\/b>/);
  assert.match(out, /data-ask="confirm"[^>]*>Write a new script<\/button>/);
  assert.match(out, /data-ask="cancel"[^>]*>Keep this script<\/button>/);
  assert.doesNotMatch(String(stateView(failed, {})), /class="confirm"/);
});

test('scriptView: Try again on an approved video with a failed script shows the strip with "the OK is taken back"; an empty ready script shows it too', () => {
  const failed = state({ script: { state: 'failed', error: 'Out of time.' }, lines: [], hooks: [] }, { approved: true });
  const out = String(scriptView(failed, { fixStep: 'warn', stateError: 'Nope' }, { id: 'c' }));
  assert.match(out, /<span>This writes a new script\. It becomes a new version, and the OK is taken back\.<\/span>/);
  assert.match(out, /<p class="say bad" role="alert">Nope<\/p>/);
  const empty = String(scriptView(state({ lines: [], lineCount: 0, unplanned: 0 }), { fixStep: 'warn' }, { id: 'c' }));
  assert.match(empty, /data-ask="confirm"/);
  assert.match(empty, /<h2>This script has no lines<\/h2>/);
});

test('no emoji anywhere in the markup of the whole screen, in any state', () => {
  const states = [state(), state({ canWrite: false }), state({}, { approved: true }), state({ script: { state: 'failed', error: 'x' } })];
  for (const s of states) assert.doesNotMatch(String(scriptView(s, { menu: { lineId: 's1', active: 'face' }, hookStep: 1, askStep: 'warn', askText: 'x' }, { id: 'c' })), /\p{Extended_Pictographic}/u);
});

test('no Hinglish in any UI string of the script block (his spoken lines are data, not UI)', () => {
  const words = ['karo', 'karein', 'nahi', 'abhi', 'kaam', 'hain', 'dekho', 'rakho', 'chahiye', 'kuch', 'thoda', 'wapas', 'dobara', 'achha', 'theek', 'banao'];
  const all = JSON.stringify(STRINGS.script).toLowerCase();
  for (const w of words) assert.doesNotMatch(all, new RegExp(`\\b${w}\\b`), w);
});
