// App v5 P1C (PR C4): the pure Edit screen renderers (model in, escaped markup out; no DOM). His words are escaped, nothing
// carries a style attribute (strict CSP), positions on the timeline are SVG attributes, the words are simple English
// (no Hinglish UI string, no emoji), and the owner's screen rules hold (visible buttons, look order, no "Only your face",
// no captions "None", "Waits for ..." on 3D and Real screen).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STRINGS } from '../public/v5/strings/en.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { timelineView } from '../public/v5/features/edit/timeline.view.js';
import { dockView } from '../public/v5/features/edit/dock.view.js';
import { previewView, sideView, vplayParts } from '../public/v5/features/edit/preview.view.js';
import { editTopView, editHeadView, bandsView, statePageView, summaryText, editSkeleton } from '../public/v5/features/edit/edit.view.js';
import { pacingView } from '../public/v5/features/edit/pacing.view.js';
import { takeTimeAt, keepFailure, seekTimeFor } from '../public/v5/features/edit/pacing.model.js';
import { focusKey } from '../public/v5/features/edit/controls.model.js';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { postTopView } from '../public/v5/features/post/post.view.js';
import { PKG, TAKE, RULES, WORDS, deepFreeze } from './v5-edit-fixture.js';

const E = STRINGS.edit;
const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const clock = outputClock(doc, { rules: RULES, speed: 1 });
const noStyle = (s) => assert.doesNotMatch(String(s), /\sstyle\s*=/i, 'no style attribute');
const noViolet = (s) => assert.doesNotMatch(String(s), /violet|purple|#8A6CF0|201,\s*184,\s*255|c9b8ff/i, 'no violet');
const count = (s, re) => (String(s).match(re) ?? []).length;

test('docView: tabs with counts, his words as buttons (cut ones red and pressed), times after cuts, the note', () => {
  const out = String(docView(doc, { tab: 'all', clock }));
  assert.match(out, /role="tablist"/);
  for (const [name, n] of [[E.tabAll, 5], [E.tabCuts, 3], [E.tabInserts, 2]]) assert.match(out, new RegExp(`${name}\\s*<span[^>]*>${n}</span>`));
  assert.match(out, /aria-selected="true"[^>]*data-tab="all"/);
  assert.equal(count(out, /class="w cut"/g), 4, '4 cut words');
  assert.match(out, /class="w cut" data-w="16" aria-pressed="true"/);
  assert.match(out, /class="w" data-w="4" aria-pressed="false"/);
  assert.match(out, /pause 1\.2 s/);
  assert.match(out, new RegExp(E.timesNote.replace(/[()]/g, '\\$&')));
  assert.match(out, />0:00</);
  assert.match(out, />0:01</);
  assert.match(out, />0:03</);
  noStyle(out);
  noViolet(out);
});

test('docView: the false start shows "retake, not used" (plain words, no buttons); inserts are tagged by look', () => {
  const out = String(docView(doc, { tab: 'all', clock }));
  assert.match(out, /retake, not used/);
  assert.doesNotMatch(out, /data-w="7"/, 'retake words are not clickable');
  assert.match(out, /class="ins lk-text" data-ins="1"/);
  assert.match(out, /class="ins lk-3d" data-ins="2"/);
  assert.match(out, /<button type="button" class="tag lk-text" data-ins="1"[^>]*>Text card<\/button>/);
  assert.match(out, /class="tag lk-3d" data-ins="2"[^>]*>3D</);
});

test('docView: his words are escaped; a chosen insert and the focused line are marked; tabs filter lines', () => {
  const words = deepFreeze(WORDS.map((w) => (w.index === 4 ? { ...w, text: '<img src=x>' } : w)));
  const out = String(docView(buildDoc({ pkg: PKG, take: { ...TAKE, words }, rules: RULES }), { tab: 'all', clock, selected: { insert: 2 }, focusLine: 2 }));
  assert.match(out, /&lt;img src=x&gt;/);
  assert.doesNotMatch(out, /<img src=x>/);
  assert.match(out, /class="ins lk-3d on"/);
  assert.match(out, /class="ln focus" data-line="2"/);
  const inserts = String(docView(doc, { tab: 'inserts', clock }));
  assert.equal(count(inserts, /class="ln[ "]/g), 2);
});

test('docView: a left-out sentence is struck with "left out"; the offer strip asks "Leave out this sentence"', () => {
  const dropped = buildDoc({ pkg: deepFreeze({ ...PKG, takePlan: { ...PKG.takePlan, lines: PKG.takePlan.lines.map((l) => (l.id === 'l2' ? { ...l, status: 'dropped', decision: 'drop' } : l)) } }), take: TAKE, rules: RULES });
  const out = String(docView(dropped, { tab: 'all', clock: outputClock(dropped, { rules: RULES }) }));
  assert.match(out, /class="ln dropped"/);
  assert.match(out, /left out/);
  const offer = String(docView(doc, { tab: 'all', clock, offer: { lineId: 'l1' } }));
  assert.match(offer, /Leave out this sentence/);
  assert.match(offer, /data-offer="drop"/);
  assert.match(offer, /data-offer="cancel"/);
  const error = String(docView(doc, { tab: 'all', clock, error: 'Could not <save>' }));
  assert.match(error, /Could not &lt;save&gt;/);
});

test('timelineView: inserts row, at most 12 lazy frames from the take, cut stretches in red, waveform bars; SVG positions only', () => {
  const out = String(timelineView({ doc, seconds: 12, takeId: 'ast_take1', peaks: Array.from({ length: 300 }, (_, i) => (i % 10) / 10), selected: { insert: 1 } }));
  assert.equal(count(out, /<img /g), 12);
  assert.equal(count(out, /loading="lazy"/g), 12);
  assert.match(out, /src="\/api\/takes\/ast_take1\/frame\?t=0\.5"/);
  assert.equal(count(out, /class="cz"/g), 2, 'two cut stretches');
  assert.match(out, /class="blk lk-text on" data-ins="1"/);
  assert.match(out, /class="blk lk-3d" data-ins="2"/);
  assert.match(out, /x="\d+(\.\d+)?%"/);
  assert.ok(count(out, /class="bar"/g) > 50, 'waveform bars');
  assert.match(out, /Timeline/);
  assert.match(out, /Space play/);
  noStyle(out);
  noViolet(out);
  const short = String(timelineView({ doc, seconds: 0, takeId: 'ast_take1', peaks: null }));
  assert.equal(count(short, /<img /g), 0, 'no frames for an unmeasured take');
  const bare = buildDoc({ pkg: deepFreeze({ ...PKG, editSettings: {} }), take: TAKE, rules: RULES });
  assert.doesNotMatch(String(timelineView({ doc: bare, seconds: 12, takeId: 'ast_take1' })), /class="trk"/, 'no inserts: no empty inserts row');
});

test('docView: a pause chip always shows one decimal ("pause 1.0 s")', () => {
  const out = String(docView({ ...doc, pauses: [{ afterWord: 5, seconds: 1, saved: 0.7 }] }, { tab: 'all', clock }));
  assert.match(out, /pause 1\.0 s/);
});

test('dockView: the chosen insert with its AI PICK + reason + Undo; looks in order, Paper drawing last, then No insert, as one compact row; no time, no copy of the words', () => {
  const out = String(dockView({ doc, selected: { insert: 1 } }));
  assert.doesNotMatch(out, /0:01 - 0:03|Ye galti aapki hai\./, 'the insert is marked in the transcript just above: no second copy of its words and times');
  assert.match(out, /AI pick/);
  assert.match(out, /You name a tool here, so a card names it\./);
  assert.match(out, /data-undo="ins"/);
  const looks = [...out.matchAll(/data-look="([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(looks, ['text', '3d', 'screen', 'paper', 'none']);
  assert.match(out, /data-look="text" aria-pressed="true"/);
  assert.match(out, /In use/);
  assert.match(out, /class="why">Waits for the 3D engine</, 'what a look waits for is said before he picks it');
  assert.match(out, /class="why">Waits for screen capture</);
  assert.doesNotMatch(out, /Only your face/);
  noStyle(out);
  noViolet(out);
});

test('dockView: his own insert has no AI note; a sentence without an insert; nothing chosen', () => {
  const his = String(dockView({ doc, selected: { insert: 2 } }));
  assert.doesNotMatch(his, /AI pick/);
  assert.match(his, /data-look="3d" aria-pressed="true"/);
  const line = String(dockView({ doc, selected: { line: 0 } }));
  assert.match(line, /data-look="none" aria-pressed="true"/);
  assert.equal(String(dockView({ doc, selected: null })), '', 'nothing chosen: no dock (the transcript says how to choose)');
});

test('previewView is the player: his take (own files only) and its play bar; sideView has the length before and after cuts, platform chips, captions Clean / Bold yellow (no None)', () => {
  const out = String(previewView({ url: '/files/uploads/a.mp4' }));
  assert.match(out, /<video[^>]*src="\/files\/uploads\/a\.mp4"/);
  const side = String(sideView({ length: '1:12 → 0:54', chips: { ready: 'Instagram and YouTube ready', fixes: [{ text: 'Facebook needs a fix', why: 'Not <connected>' }] }, captions: 'bold', place: 'auto', mix: { voice: 0, music: 0, sfx: 0 }, sound: { music: false, sfx: true } }));
  assert.match(side, /1:12 → 0:54/);
  assert.match(side, /chip ok[^>]*>Instagram and YouTube ready/);
  assert.match(side, /chip warn[^>]*title="Not &lt;connected&gt;"[^>]*>Facebook needs a fix/);
  assert.match(side, /data-cap="clean" aria-pressed="false"/);
  assert.match(side, /data-cap="bold" aria-pressed="true"/);
  assert.doesNotMatch(side, />None</);
  noStyle(out + side);
  assert.doesNotMatch(String(previewView({ url: 'https://evil.example/x.mp4' })), /<video/);
  const still = String(previewView({ url: '/files/uploads/a.mp4', poster: '/api/takes/ast_1/frame?t=0.5' }));
  assert.match(still, /poster="\/api\/takes\/ast_1\/frame\?t=0\.5"/, 'a still of his take until he plays');
  assert.doesNotMatch(String(previewView({ url: '/files/uploads/a.mp4', poster: 'https://evil.example/p.jpg' })), /poster=/);
});

test('the head holds Undo, Redo, one main button and More, nothing else: Next leads to Check, or straight to Post for an unchanged video that was approved', () => {
  const out = String(editHeadView({ summary: 'Ready' }));
  assert.match(out, /<h1[^>]*>Your edit is ready<\/h1>/);
  assert.doesNotMatch(out, /id="e-play"/, 'the player has the one Play button');
  assert.doesNotMatch(out, /e-cleanup|<details/, 'no More menu when there is nothing in it');
  assert.match(out, /id="e-next"[^>]*>.*Next: Check/s);
  assert.match(String(editHeadView({ summary: 'Ready', play: { label: 'Play' }, next: { to: 'post' } })), /id="e-next"[^>]*>.*Next: Post/s);
  assert.doesNotMatch(out, /Next: Post/);
  assert.doesNotMatch(out, /e-run-ai|e-undo-ai/);
  noStyle(out);
});

test('report only actual changes and keep no-op feedback distinct from an undoable edit', () => {
  const idle = String(editHeadView({ cleanup: { canRun: true, unchanged: true } }));
  assert.match(idle, /Nothing to clean up\. Pauses, sound and captions are already handled when the video is made\./);
  assert.doesNotMatch(idle, /Undo clean up/);
  const words = String(editHeadView({ cleanup: { applied: true, canUndo: true, summary: { wordsCut: 2 } } }));
  assert.match(words, /Cut 2 words\. Pauses, sound and captions are already handled when the video is made\./);
  const sound = String(editHeadView({ cleanup: { applied: true, canUndo: true, summary: { partsLevelled: 1 } } }));
  assert.match(sound, /across 1 part\./);
  assert.doesNotMatch(sound, /Cut |Shortened|Captions on/);
});
test('editHeadView: the "needs a new OK" step before saving an approved or scheduled video', () => {
  const warn = String(editHeadView({ summary: '', cleanup: { canRun: true }, play: { label: 'Play' }, next: { step: 'warn', scheduled: true } }));
  assert.match(warn, /Saving this edit needs a new OK\. Your scheduled post will stop\./);
  assert.match(warn, /data-next="confirm"/);
  assert.match(warn, /data-next="cancel"/);
  const approvedOnly = String(editHeadView({ summary: '', cleanup: { canRun: true }, play: { label: 'Play' }, next: { step: 'warn', scheduled: false } }));
  assert.match(approvedOnly, /Saving this edit needs a new OK\./);
  assert.doesNotMatch(approvedOnly, /scheduled post/);
});

test('summaryText says what is true, whoever made the cuts: the number of cuts and how much shorter; singulars; nothing cut; inserts only when there are some', () => {
  assert.equal(summaryText({ cuts: 5, seconds: 1.8, inserts: 0 }), `5 cuts, 1.8 s shorter. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 1, seconds: 0.3, inserts: 0 }), `1 cut, 0.3 s shorter. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 3, seconds: 2.2, inserts: 2 }), `3 cuts, 2.2 s shorter, and 2 inserts over your talk. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 1, seconds: 0.4, inserts: 1 }), `1 cut, 0.4 s shorter, and 1 insert over your talk. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 0, seconds: 0, inserts: 0 }), `Nothing is cut yet. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 0, seconds: 0, inserts: 2 }), `Nothing is cut yet, and 2 inserts over your talk. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 0, left: 1, seconds: 3.1, inserts: 0 }), `1 sentence left out, 3.1 s shorter. ${E.howTo}`, 'a sentence left out is not "nothing cut"');
  assert.equal(summaryText({ cuts: 2, left: 3, seconds: 9, inserts: 0 }), `2 cuts, 3 sentences left out, 9 s shorter. ${E.howTo}`);
  assert.doesNotMatch(summaryText({ cuts: 5, seconds: 1.8, inserts: 0 }, true), /pauses and fillers|AI cut|Your edit:/, 'never claims who made the cuts or what kind they are');
});

test('bandsView and statePageView: each state in plain words with a visible action', () => {
  const bands = String(bandsView({ staleWords: true, staleVersion: false, editExists: true, renderBlock: 'Only 1.9 GB <free>.' }));
  assert.match(bands, /Your words changed\. Reset the edit\./);
  assert.match(bands, /data-reset/);
  assert.match(bands, /Your edit already exists/);
  assert.match(bands, /Previews are paused: Only 1\.9 GB &lt;free&gt;\. You can still edit\./);
  // The server's disk reason has no full stop (prune.js assertDiskSpace); the band adds exactly one.
  const real = String(bandsView({ renderBlock: 'The disk is nearly full (3.0 GB free)' }));
  assert.match(real, /Previews are paused: The disk is nearly full \(3\.0 GB free\)\. You can still edit\./);
  assert.doesNotMatch(String(bandsView({ renderBlock: 'Done!' })), /Done!\./);
  assert.equal(String(bandsView({})), '');
  const noTake = String(statePageView({ mode: 'noTake' }));
  assert.match(noTake, /Upload your recording/);
  assert.match(noTake, /type="file"/);
  const waiting = String(statePageView({ mode: 'waiting', reason: 'Turn on Kaggle in Setup to transcribe your recording.' }));
  assert.match(waiting, /Turn on Kaggle in Setup to transcribe your recording\./);
  assert.match(waiting, /data-check/);
  assert.match(String(statePageView({ mode: 'waiting', reason: '' })), /being transcribed/);
  assert.match(String(statePageView({ mode: 'notLines' })), /My videos/);
  for (const s of [bands, noTake, waiting]) noStyle(s);
});

test('a stale draft (older version): words are plain text, Clean up and Next: Post are off with "Reset the edit first", Play stays on', () => {
  const clk = outputClock(doc, { rules: RULES, speed: 1 });
  const words = String(docView(doc, { tab: 'all', clock: clk, locked: true }));
  assert.doesNotMatch(words, /<button[^>]*data-w=/);
  assert.match(words, /<span class="w[^"]*" title="Reset the edit first: it was made on an older version\.">/);
  assert.match(words, /Hi/, 'the words are still shown');
  assert.match(String(docView(doc, { tab: 'all', clock: clk })), /<button[^>]*data-w="3"/, 'unlocked: buttons');
  const head = String(editHeadView({ summary: '', cleanup: { canRun: true }, play: { label: 'Play' }, next: { step: 'edit' }, stale: true }));
  assert.match(head, /id="e-cleanup"[^>]*disabled/);
  assert.match(head, /id="e-next"[^>]*disabled/);
  assert.match(head, /Reset the edit first: it was made on an older version\./);
  assert.doesNotMatch(String(editHeadView({ summary: '', cleanup: { canRun: true }, play: { label: 'Play' }, next: { step: 'edit' } })), /id="e-next"[^>]*disabled/);
  noStyle(words);
});

test('docView: an estimated word is plain text (not a button) with "Time not measured, cannot cut"', () => {
  const take = deepFreeze({ ...TAKE, words: WORDS.map((w, i) => (i === 4 ? { ...w, est: true } : w)) });
  const d = buildDoc({ pkg: PKG, take, rules: RULES });
  const out = String(docView(d, { tab: 'all', clock: outputClock(d, { rules: RULES, speed: 1 }) }));
  assert.doesNotMatch(out, /<button[^>]*data-w="4"/);
  assert.match(out, /<span class="w est" title="Time not measured, cannot cut">se<\/span>/);
  assert.match(out, /<button[^>]*data-w="3"/);
  noStyle(out);
});

test('statePageView noTake: upload stays off until he ticks "This is me"; only the files the server takes', () => {
  const off = String(statePageView({ mode: 'noTake' }));
  assert.match(off, /<input type="checkbox" id="e-consent"[^>]*required/);
  assert.doesNotMatch(off, /id="e-consent"[^>]*checked/);
  assert.match(off, /This is me, or I have the person(?:'|&#39;)s written consent\./);
  assert.match(off, /id="e-file"[^>]*disabled/);
  assert.match(off, /class="btn k up off"/);
  const on = String(statePageView({ mode: 'noTake', consent: true }));
  assert.match(on, /id="e-consent"[^>]*checked/);
  assert.doesNotMatch(on, /id="e-file"[^>]*disabled/);
  assert.doesNotMatch(on, /class="btn k up off"/);
  assert.match(String(statePageView({ mode: 'noTake', consent: true, busy: true })), /id="e-file"[^>]*disabled/);
  const accept = on.match(/accept="([^"]*)"/)[1].split(',');
  assert.deepEqual(accept, ['video/mp4', 'video/quicktime', 'video/webm', '.mp4', '.mov', '.webm']);
  noStyle(off);
});

test('editTopView: back to My videos, the title (escaped), the stage track with Edit as the current step, Saved', () => {
  const out = String(editTopView({ title: 'My <rec>', lang: 'hi-Latn', saving: false }));
  assert.match(out, /href="#\/videos"/);
  assert.match(out, /My &lt;rec&gt;/);
  assert.match(out, /class="st now" aria-current="step"><b>3<\/b><span>Edit<\/span>/);
  assert.equal(count(out, /class="st done"/g), 2);
  assert.match(out, /Saved/);
  assert.match(String(editTopView({ title: 'x', saving: true })), /Saving\.\.\./);
});

test('Home: a video being made from his recording links to Edit; any other video being made links to Make (P1D D8); Post: "Back to edit"', () => {
  const made = (id, title, over) => String(pageView(videosPage(buildVideos({ items: [{ id, title, state: 'scripted', updated_at: '2026-12-01', ...over }], jobs: [{ id: 'j', type: 'content.render', status: 'running', payload: { contentId: id } }] }))));
  assert.match(made('cnt_1', 'Rec', { editable: true, fromRecording: true }), /href="#\/edit\/cnt_1"/);
  const script = made('cnt_2', 'Script video', {});
  assert.doesNotMatch(script, /href="#\/edit\//, 'a script video would land on "not split into sentences"');
  assert.match(script, /href="#\/make\/cnt_2"[^>]*>See progress</);
  assert.match(String(postTopView({ title: 'Rec', id: 'cnt_1' })), /href="#\/edit\/cnt_1"[^>]*>.*Back to edit/s);
  assert.doesNotMatch(String(postTopView({ title: 'Rec' })), /Back to edit/, 'no id, no link');
});

test('the Edit strings are simple English: no Hinglish word, no emoji', () => {
  const HINGLISH = /\b(?:karo|nahi|abhi|pehle|phir|hain|dekho|kaam|wala|wali|apna|sirf|dobara|achha|theek|chahiye|kuch|thoda|wapas|likho|batao|kholo|hai|aur|mein)\b/i;
  const all = JSON.stringify(E);
  assert.doesNotMatch(all, HINGLISH);
  assert.doesNotMatch(all, /\p{Extended_Pictographic}/u);
});

test('cleanup replaces the AI action, stays visible while busy and reports the counts', () => {
  const render = cleanup => String(editHeadView({ summary: 'Ready', cleanup }));
  const initial = render({ canRun: true });
  assert.match(initial, /Clean up my recording/);
  assert.doesNotMatch(initial, /Undo AI edit|Run AI edit/);
  assert.match(render({ busy: true, canRun: true }), /id="e-cleanup"[^>]*disabled/);
  const done = render({ applied: true, canUndo: true, summary: { wordsCut: 2, pausesShortened: 3, partsLevelled: 4 } });
  assert.match(done, /Undo clean up/);
  assert.match(done, /2 words/);
  assert.match(done, /3 pauses/);
});

// ---- P10 E2: the pacing panel (#e-pace), drawn only when "Show pacing hints in the editor" is on ----
const P = STRINGS.pacing;
const H = (n, over = {}) => ({ key: `k${n}`, sceneId: `s${n}`, line: n, from: 14, to: 20, seconds: 6, kind: 'cut', why: 'still', ...over });
const panel = (over = {}) => String(pacingView({ hints: [H(3)], hidden: 0, canWrite: true, ready: true, stale: false, ...over }));

test('the skeleton with the switch off is today\'s Edit screen, byte for byte; on adds one slot #e-pace directly under #e-bands', () => {
  const off = editSkeleton({ pace: false });
  assert.equal(off, editSkeleton({}), 'off is the default');
  assert.doesNotMatch(off, /e-pace/);
  assert.match(editSkeleton({ id: 'cnt_1' }), /<section class="box edoc"><a class="link e-takes" href="#\/takes\/cnt_1">See your takes<\/a>/);
  assert.doesNotMatch(off, /#\/takes/, 'no link without the video\'s id');
  const on = editSkeleton({ pace: true });
  assert.match(on, /<div id="e-bands"><\/div>\s*<div id="e-pace"><\/div>/);
  assert.equal(on.replace(/\s*<div id="e-pace"><\/div>/, ''), off, 'nothing else changes');
  assert.match(off, /<div id="e-top"><\/div><div id="e-head"><\/div><div id="e-bands"><\/div>\n<div class="egrid">/);
});

test('the panel: heading, the row, why it may help, the buttons, the footer; never inside a menu or a closed section', () => {
  const out = panel();
  assert.match(out, /<h2[^>]*>Pacing hints<\/h2>/);
  assert.match(out, /Line 3: the picture does not change for 6 s \(0:14 to 0:20\)\. A cut or a new picture here is one way to add variety\. Your call\./);
  assert.match(out, /Why this may help: a long still picture can feel slow\. This is a rule of thumb, not a result\./);
  assert.match(out, /Show me where/);
  for (const label of ['Not now (hide 3 days)', 'It is meant to be still (always hide)', 'People need time to read it (always hide)']) assert.ok(out.includes(label), label);
  assert.match(out, /Keep as it is/);
  assert.match(out, /Hints only\. Your video is not changed\./);
  assert.doesNotMatch(out, /<details|<summary|aria-expanded="false"|hidden/);
  noStyle(out);
});

test('a row whose scene cannot be tied to one script line starts with the time and shows no "Line" word', () => {
  const out = panel({ hints: [H(3, { line: null })] });
  assert.match(out, /0:14 to 0:20: the picture does not change for 6 s\. A cut or a new picture here is one way to add variety\. Your call\./);
  assert.doesNotMatch(out, /Line \d/);
});

test('each kind of hint says its own way to add variety, in plain words', () => {
  for (const kind of ['cut', 'new picture', 'crop', 'reveal']) {
    const out = panel({ hints: [H(1, { kind })] });
    assert.match(out, /is one way to add variety\. Your call\./, kind);
  }
  assert.notEqual(panel({ hints: [H(1, { kind: 'reveal' })] }), panel({ hints: [H(1, { kind: 'cut' })] }));
});

test('over the cap the panel says how many are shown and hidden; with none hidden it says nothing about it', () => {
  const capped = panel({ hints: [H(1), H(2), H(3)], hidden: 4 });
  assert.ok(capped.includes('3 shown. 4 more hidden. The longest stills come first.'));
  assert.doesNotMatch(panel({ hints: [H(1), H(2)], hidden: 0 }), /more hidden|shown\./);
});

test('no hints: the empty state and the footer; no buttons and no laptop line, on a phone too', () => {
  for (const canWrite of [true, false]) {
    const out = panel({ hints: [], canWrite });
    assert.ok(out.includes('No pacing hints. Nothing stays the same for too long.'));
    assert.match(out, /Hints only\. Your video is not changed\./);
    assert.doesNotMatch(out, /<button|Change this at the laptop/);
  }
});

test('"Show me where" is never hidden: it is disabled with its reason beside it while the video loads or the edit is old', () => {
  const ok = panel();
  assert.match(ok, /<button[^>]*data-pseek="k3"(?![^>]*disabled)[^>]*>Show me where/);
  assert.doesNotMatch(ok, /still loading|Reset the edit first/);
  const loading = panel({ ready: false });
  assert.match(loading, /<button[^>]*data-pseek="k3"[^>]*disabled[^>]*>Show me where/);
  assert.ok(loading.includes('The video is still loading.'));
  const stale = panel({ stale: true });
  assert.match(stale, /<button[^>]*data-pseek="k3"[^>]*disabled/);
  assert.ok(stale.includes('Reset the edit first.'));
  assert.ok(!panel({ ready: false, stale: true }).includes('The video is still loading.'), 'an old edit says Reset first, not "loading"');
});

test('at the laptop the three chips work; on a phone they are disabled and ONE line says "Change this at the laptop", with no toast', () => {
  const laptop = panel({ hints: [H(1), H(2)] });
  assert.equal(count(laptop, /data-pdismiss="/g), 6);
  assert.doesNotMatch(laptop, /data-pdismiss="[^"]*"[^>]*disabled/);
  assert.doesNotMatch(laptop, /Change this at the laptop/);
  const phone = panel({ hints: [H(1), H(2)], canWrite: false });
  assert.equal(count(phone, /data-pdismiss="[^"]*"[^>]*disabled/g), 6);
  assert.equal(count(phone, /Change this at the laptop/g), 1, 'once, however many hints');
  assert.match(phone, /data-pseek="k1"(?![^>]*disabled)/, '"Show me where" only moves the player: it stays live');
  assert.doesNotMatch(phone, /toast/i);
});

test('a chip carries the hint key and its reason; while one is being saved the chips of that panel are off', () => {
  const out = panel();
  assert.match(out, /data-pdismiss="k3" data-reason="not_now"/);
  assert.match(out, /data-pdismiss="k3" data-reason="meant_still"/);
  assert.match(out, /data-pdismiss="k3" data-reason="need_time"/);
  assert.equal(count(panel({ busyKey: 'k3' }), /data-pdismiss="k3"[^>]*disabled/g), 3);
});

test('a failed save keeps the hint and says so; the phone refusal shows the server\'s own sentence only', () => {
  const failed = panel({ error: P.saveFailed });
  assert.match(failed, /role="alert"[^>]*>Could not save this\. The hint is still here\. Try again\./);
  const refused = panel({ error: 'Dismiss hints at the laptop.', canWrite: false });
  assert.match(refused, /role="alert"[^>]*>Dismiss hints at the laptop\./);
  assert.doesNotMatch(refused, /Try again/);
});

test('no pacing text promises views, reach or watch time', () => {
  const all = JSON.stringify(P) + panel({ hints: [H(1), H(2), H(3)], hidden: 4, ready: false, error: P.saveFailed });
  assert.doesNotMatch(all, /\b(views?|reach|watch(ing)?|keep watching|more people|boost|score)\b/i);
});

test('the first kept word at or after a hint time gives the take time "Show me where" seeks to', () => {
  const kept = doc.words.filter((w) => typeof clock.starts[w.i] === 'number');
  assert.equal(takeTimeAt(doc, clock, 0), kept[0].start);
  assert.equal(takeTimeAt(doc, clock, clock.starts[kept[1].i]), kept[1].start);
  assert.equal(takeTimeAt(doc, clock, clock.end + 100), null, 'past the end: nothing to seek to');
});

// "Show me where" is scene-relative: the hint's times are on the render's clock, the Edit screen's clock is an estimate, so the seek maps
// the hint's place INSIDE its scene (sceneFrom to sceneTo on the render) onto the same scene on the Edit clock.
const sceneIds = { l1: 'a:1', l2: 'b:1', l3: 'b:2' }; // scene a = line l1, scene b = lines l2 and l3
const scenePkg = { ...PKG, takePlan: { ...PKG.takePlan, lines: PKG.takePlan.lines.map((l) => ({ ...l, id: sceneIds[l.id] })) } };
const sceneDoc = buildDoc({ pkg: scenePkg, take: TAKE, rules: RULES });
const sceneClock = outputClock(sceneDoc, { rules: RULES, speed: 1 });
const aHint = (over) => ({ sceneId: 'b', from: 22.98, to: 30, sceneFrom: 22.98, sceneTo: 30, ...over });
const wordAt = (i) => WORDS[i].start;

test('seekTimeFor: a hint at the start of its scene lands on the scene\'s first kept word, whatever the render\'s clock says', () => {
  assert.equal(seekTimeFor(sceneDoc, sceneClock, aHint()), wordAt(9), 'scene b starts at word 9 although the render says 22.98 s');
  assert.equal(seekTimeFor(sceneDoc, sceneClock, aHint({ sceneId: 'a', from: 0.5, sceneFrom: 0.5, sceneTo: 4 })), wordAt(3), 'scene a: its first KEPT word (0 to 2 are cut)');
});

test('seekTimeFor: a later stretch of a scene is placed by its share of the scene, scaled to the Edit clock, and stays inside the scene', () => {
  const b = { from: sceneClock.starts[9], end: sceneClock.end };
  const mid = seekTimeFor(sceneDoc, sceneClock, aHint({ sceneFrom: 20, sceneTo: 30, from: 25 }));
  const wanted = b.from + (5 / 10) * (b.end - b.from); // half way through the scene
  assert.equal(mid, WORDS.find((w, i) => i >= 9 && typeof sceneClock.starts[i] === 'number' && sceneClock.starts[i] >= wanted).start);
  assert.equal(seekTimeFor(sceneDoc, sceneClock, aHint({ sceneFrom: 20, sceneTo: 30, from: 29.9 })), wordAt(17), 'near the end: never past the scene\'s last kept word');
  assert.equal(seekTimeFor(sceneDoc, sceneClock, aHint({ sceneFrom: 20, sceneTo: 30, from: 19 })), wordAt(9), 'before the scene: its first word');
});

test('seekTimeFor: no kept word in the hint\'s scene (or an unknown scene) is null, and a render scene of no length does not divide by zero', () => {
  assert.equal(seekTimeFor(sceneDoc, sceneClock, aHint({ sceneId: 'nope' })), null);
  assert.equal(seekTimeFor(sceneDoc, sceneClock, aHint({ sceneFrom: 25, sceneTo: 25, from: 25 })), wordAt(9));
});

// ---- P10 E2 review fixes ----

test('no render of this version yet: one plain line, no hints, no buttons; the empty-state line is not used', () => {
  for (const canWrite of [true, false]) {
    const out = panel({ hints: [], needsRender: true, canWrite });
    assert.ok(out.includes('Make this version of the video to see pacing hints.'));
    assert.ok(!out.includes('No pacing hints.'), 'it is not an empty list');
    assert.doesNotMatch(out, /<button|Change this at the laptop/);
  }
  assert.ok(!panel().includes('Make this version'), 'with a render the line is not drawn');
});

test('the held time is rounded UP to a whole second, so it never reads as exactly the limit', () => {
  assert.match(panel({ hints: [H(1, { seconds: 5.4, from: 3, to: 8.4 })] }), /does not change for 6 s/);
  assert.match(panel({ hints: [H(1, { seconds: 6, from: 14, to: 20 })] }), /does not change for 6 s/);
  assert.match(panel({ hints: [H(1, { seconds: 5.1, from: 0, to: 5.1 })] }), /does not change for 6 s/);
  assert.match(panel({ hints: [H(1, { line: null, seconds: 7.2, from: 0, to: 7.2 })] }), /does not change for 8 s/);
});

test('a spot that is not in the video has its own plain sentence', () => {
  assert.equal(STRINGS.pacing.notInVideo, 'This part is not in the video now.');
  assert.ok(panel({ error: STRINGS.pacing.notInVideo }).includes('This part is not in the video now.'));
});

test('a failed keep: any 404 and the phone refusal show the server\'s own sentence (a 404 also re-reads the list); other failures say could not save', () => {
  assert.deepEqual(keepFailure({ status: 404, code: 'pacing_off', message: 'Pacing hints are switched off.' }), { error: 'Pacing hints are switched off.', reread: true });
  assert.deepEqual(keepFailure({ status: 404, code: 'not_found', message: 'That hint was not found.' }), { error: 'That hint was not found.', reread: true });
  assert.deepEqual(keepFailure({ status: 403, code: 'laptop_only', message: 'Dismiss hints at the laptop.' }), { error: 'Dismiss hints at the laptop.', reread: false });
  assert.deepEqual(keepFailure({ status: 500, message: 'disk full' }), { error: STRINGS.pacing.saveFailed, reread: false });
  assert.deepEqual(keepFailure(new Error('network')), { error: STRINGS.pacing.saveFailed, reread: false });
});

test('the focus survives a redraw of the pacing panel: its buttons have a focus key', () => {
  const el = (dataset, tagName = 'BUTTON') => ({ dataset, tagName });
  assert.equal(focusKey(el({ pseek: 'k3' })), '[data-pseek="k3"]');
  assert.equal(focusKey(el({ pdismiss: 'k3', reason: 'need_time' })), '[data-pdismiss="k3"][data-reason="need_time"]');
  assert.equal(focusKey(el({ w: '4' })), '[data-w="4"]', 'the keys that were there still work');
  assert.equal(focusKey({ dataset: {}, id: 'e-cleanup' }), '#e-cleanup');
});

test('Next on Edit: the question puts the focus on its keep button, and Esc closes it (a source pin: the route is browser-only)', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/edit/edit.route.js', import.meta.url), 'utf8');
  assert.match(src, /focusInPlace\(\$\('\[data-next="cancel"\]'\)\)/);
  assert.doesNotMatch(src, /\$\('\[data-next="confirm"\]'\)\?\.focus\(\)/);
  assert.match(src, /ev\.key === 'Escape' && ui\.nextStep === 'warn'/);
});

test('editHeadView: a finished video says next to the save button that an edit replaces it; other videos do not', () => {
  const head = (extra) => String(editHeadView({ summary: '', cleanup: { canRun: true }, play: { label: 'Play' }, next: { step: 'edit' }, ...extra }));
  const out = head({ finishedVideo: true });
  assert.match(out, /<p class="why" id="e-finished">This is a finished video\. Saving an edit replaces it with a new video made by the app\.<\/p>/);
  assert.match(out, /id="e-next" aria-describedby="e-finished"/);
  assert.doesNotMatch(head({}), /e-finished/);
});

test('More: a closed menu in the head with Clean up my recording (and its reason) inside; the visible buttons of the head are Undo, Redo, Next and More', () => {
  const out = String(editHeadView({ summary: 'Ready', cleanup: { canRun: true }, canUndo: true }));
  const row = /<div class="row">([\s\S]*?)<\/div>\s*(?:<p|<\/div>)/.exec(out)?.[1] ?? out;
  const buttonsOutsideMore = [...out.replace(/<details[\s\S]*?<\/details>/, '').matchAll(/<button[^>]*id="(e-[a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(buttonsOutsideMore, ['e-undo', 'e-redo', 'e-next']);
  assert.ok(out.indexOf('id="e-redo"') < out.indexOf('class="emore"') && out.indexOf('class="emore"') < out.indexOf('id="e-next"'), 'order: Undo, Redo, More, then the one main button');
  assert.match(out, /<details class="emore">\s*<summary class="btn" id="e-more">More<\/summary>/);
  assert.doesNotMatch(out, /<details[^>]*\sopen/, 'closed');
  const menu = /<details[\s\S]*?<\/details>/.exec(out)[0];
  assert.match(menu, /id="e-cleanup"[^>]*>[\s\S]*Clean up my recording/);
  assert.ok(row.length > 0);
  noStyle(out);
  const why = String(editHeadView({ summary: 'Ready', cleanup: { canRun: false } }));
  assert.match(/<details[\s\S]*?<\/details>/.exec(why)[0], /id="e-cleanup-why"/, 'the reason a button is off sits in the menu with it');
  assert.match(String(editHeadView({ summary: 'Ready', cleanup: { applied: true, canUndo: true, summary: { wordsCut: 2 } } })), /<details[\s\S]*Undo clean up[\s\S]*<\/details>/);
});

test('the one Play button of the player says Play or Pause by the state of the player (the head no longer has one)', () => {
  assert.deepEqual(Object.keys(vplayParts(false)), ['label', 'icon']);
  assert.equal(vplayParts(false).label, E.playVideo);
  assert.equal(vplayParts(true).label, E.pause);
  assert.notEqual(String(vplayParts(true).icon), String(vplayParts(false).icon));
  const drawn = String(previewView({ url: '/files/uploads/a.mp4', chips: { ready: '', fixes: [] }, playing: true }));
  assert.match(drawn, new RegExp(`id="e-vplay" aria-label="${E.pause}"`));
});

test('docView: the question "Leave out this sentence" stands right under the sentence it is about (before the next one), not at the top of the card; with no such sentence on screen it falls back to the top', () => {
  const lines = doc.lines.filter((l) => l.kind !== 'retake');
  const [first, second] = lines;
  const out = String(docView(doc, { tab: 'all', clock, offer: { lineId: second.id } }));
  const at = (re) => out.search(re);
  assert.ok(at(/data-offer="drop"/) > at(new RegExp(`data-line="${second.k}"`)), 'after its own sentence');
  assert.ok(at(/data-offer="drop"/) < at(new RegExp(`data-line="${lines[2].k}"`)), 'before the next one');
  assert.ok(at(/data-offer="drop"/) > at(/class="tx"/), 'inside the transcript');
  assert.equal(String(docView(doc, { tab: 'all', clock, offer: { lineId: first.id } })).match(/data-offer="drop"/g).length, 1);
  const lost = String(docView(doc, { tab: 'all', clock, offer: { lineId: 'nope' } }));
  assert.ok(lost.search(/data-offer="drop"/) < lost.search(/class="tx"/), 'no such sentence: at the top');
});
