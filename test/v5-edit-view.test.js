// App v5 P1C (PR C4): the pure Edit screen renderers (model in, escaped markup out; no DOM). His words are escaped, nothing
// carries a style attribute (strict CSP), positions on the timeline are SVG attributes, the words are simple English
// (no Hinglish UI string, no emoji), and the owner's screen rules hold (visible buttons, look order, no "Only your face",
// no captions "None", "Waits for ..." on 3D and Real screen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { docView } from '../public/v5/features/edit/doc.view.js';
import { timelineView } from '../public/v5/features/edit/timeline.view.js';
import { insertPanelView } from '../public/v5/features/edit/insert-panel.view.js';
import { previewView } from '../public/v5/features/edit/preview.view.js';
import { editTopView, editHeadView, bandsView, statePageView, summaryText } from '../public/v5/features/edit/edit.view.js';
import { boardView } from '../public/v5/features/home/home.view.js';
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

test('insertPanelView: the chosen insert with its time, words, AI PICK + reason + Undo; looks in order, Paper drawing last, then No insert', () => {
  const out = String(insertPanelView({ doc, clock, selected: { insert: 1 } }));
  assert.match(out, /Insert 1/);
  assert.match(out, /0:01 - 0:03/);
  assert.match(out, /Ye galti aapki hai\./);
  assert.match(out, /AI pick/);
  assert.match(out, /You name a tool here, so a card names it\./);
  assert.match(out, /data-undo="ins"/);
  const looks = [...out.matchAll(/data-look="([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(looks, ['text', '3d', 'screen', 'paper', 'none']);
  assert.match(out, /data-look="text" aria-pressed="true"/);
  assert.match(out, /In use/);
  assert.match(out, /Waits for the 3D engine/);
  assert.match(out, /Waits for screen capture/);
  assert.doesNotMatch(out, /Only your face/);
  noStyle(out);
  noViolet(out);
});

test('insertPanelView: his own insert has no AI note; a sentence without an insert; nothing chosen', () => {
  const his = String(insertPanelView({ doc, clock, selected: { insert: 2 } }));
  assert.doesNotMatch(his, /AI pick/);
  assert.match(his, /data-look="3d" aria-pressed="true"/);
  const line = String(insertPanelView({ doc, clock, selected: { line: 0 } }));
  assert.match(line, /Sentence at 0:00/);
  assert.match(line, /data-look="none" aria-pressed="true"/);
  const none = String(insertPanelView({ doc, clock, selected: null }));
  assert.match(none, new RegExp(E.pickLine));
  assert.doesNotMatch(none, /data-look=/);
});

test('previewView: his take (own files only), the length before and after cuts, platform chips, captions Clean / Bold yellow (no None)', () => {
  const out = String(previewView({ url: '/files/uploads/a.mp4', length: '1:12 → 0:54', chips: { ready: 'Instagram and YouTube ready', fixes: [{ text: 'Facebook needs a fix', why: 'Not <connected>' }] }, captions: 'bold' }));
  assert.match(out, /<video[^>]*src="\/files\/uploads\/a\.mp4"/);
  assert.match(out, /1:12 → 0:54/);
  assert.match(out, /chip ok[^>]*>Instagram and YouTube ready/);
  assert.match(out, /chip warn[^>]*title="Not &lt;connected&gt;"[^>]*>Facebook needs a fix/);
  assert.match(out, /data-cap="clean" aria-pressed="false"/);
  assert.match(out, /data-cap="bold" aria-pressed="true"/);
  assert.doesNotMatch(out, />None</);
  noStyle(out);
  assert.doesNotMatch(String(previewView({ url: 'https://evil.example/x.mp4', length: '', chips: { ready: '', fixes: [] }, captions: '' })), /<video/);
  const still = String(previewView({ url: '/files/uploads/a.mp4', poster: '/api/takes/ast_1/frame?t=0.5', chips: { ready: '', fixes: [] } }));
  assert.match(still, /poster="\/api\/takes\/ast_1\/frame\?t=0\.5"/, 'a still of his take until he plays');
  assert.doesNotMatch(String(previewView({ url: '/files/uploads/a.mp4', poster: 'https://evil.example/p.jpg', chips: { ready: '', fixes: [] } })), /poster=/);
});

test('editHeadView: the heading, the summary, and the three visible buttons; Undo AI edit off with its reason', () => {
  const out = String(editHeadView({ summary: 'AI cut 3 pauses and fillers (2.2 s) and added 2 inserts over your talk. Red = cut.', ai: { applied: true }, play: { label: 'Play · 0:05' }, next: { step: 'edit' } }));
  assert.match(out, /<h1[^>]*>Your edit is ready<\/h1>/);
  assert.match(out, /AI cut 3 pauses/);
  assert.match(out, /id="e-undo-ai"[^>]*>.*Undo AI edit/s);
  assert.match(out, /id="e-play"[^>]*>.*Play · 0:05/s);
  assert.match(out, /id="e-next"[^>]*>.*Next: Post/s);
  assert.doesNotMatch(out, /id="e-undo-ai"[^>]*disabled/);
  const gone = String(editHeadView({ summary: '', ai: { applied: false, gone: true }, play: { label: 'Play · 0:05' }, next: { step: 'edit' } }));
  assert.match(gone, /id="e-undo-ai"[^>]*disabled/);
  assert.match(gone, /This AI edit is too old to undo\. Use Reset\./);
  noStyle(out);
});

test('editHeadView: "Run AI edit" is a visible button when the AI pass can run (after a Reset); Undo AI edit stays in the row', () => {
  const out = String(editHeadView({ summary: '', ai: { applied: false, canRun: true }, play: { label: 'Play' }, next: { step: 'edit' } }));
  assert.match(out, /<button type="button" class="btn sm" id="e-run-ai">Run AI edit<\/button>/);
  assert.match(out, /class="row">.*id="e-undo-ai"[^>]*disabled.*id="e-play".*id="e-next"/s);
  assert.match(String(editHeadView({ summary: '', ai: { applied: false, canRun: true, busy: true }, play: { label: 'Play' }, next: { step: 'edit' } })), /id="e-run-ai" disabled>Running AI edit\.\.\.</);
  assert.doesNotMatch(String(editHeadView({ summary: '', ai: { applied: true }, play: { label: 'Play' }, next: { step: 'edit' } })), /e-run-ai/);
  assert.doesNotMatch(String(editHeadView({ summary: '', ai: { applied: false }, play: { label: 'Play' }, next: { step: 'edit' } })), /e-run-ai/);
});

test('editHeadView: the "needs a new OK" step before saving an approved or scheduled video', () => {
  const warn = String(editHeadView({ summary: '', ai: { applied: true }, play: { label: 'Play' }, next: { step: 'warn', scheduled: true } }));
  assert.match(warn, /Saving this edit needs a new OK\. Your scheduled post will stop\./);
  assert.match(warn, /data-next="confirm"/);
  assert.match(warn, /data-next="cancel"/);
  const approvedOnly = String(editHeadView({ summary: '', ai: { applied: true }, play: { label: 'Play' }, next: { step: 'warn', scheduled: false } }));
  assert.match(approvedOnly, /Saving this edit needs a new OK\./);
  assert.doesNotMatch(approvedOnly, /scheduled post/);
});

test('summaryText: the AI sentence when the AI pass is in the edit, his own otherwise; singulars; no "0 inserts"', () => {
  assert.equal(summaryText({ cuts: 3, seconds: 2.2, inserts: 2 }, true), `AI cut 3 pauses and fillers (2.2 s) and added 2 inserts over your talk. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 1, seconds: 0.3, inserts: 0 }, true), `AI cut 1 pause or filler (0.3 s). ${E.howTo}`);
  assert.equal(summaryText({ cuts: 1, seconds: 0.4, inserts: 1 }, false), `Your edit: 1 pause or filler cut (0.4 s) and 1 insert over your talk. ${E.howTo}`);
  assert.equal(summaryText({ cuts: 0, seconds: 0, inserts: 0 }, false), `Your edit: 0 pauses and fillers cut (0 s). ${E.howTo}`);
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

test('a stale draft (older version): words are plain text, Undo AI edit and Next: Post are off with "Reset the edit first", Play stays on', () => {
  const clk = outputClock(doc, { rules: RULES, speed: 1 });
  const words = String(docView(doc, { tab: 'all', clock: clk, locked: true }));
  assert.doesNotMatch(words, /<button[^>]*data-w=/);
  assert.match(words, /<span class="w[^"]*" title="Reset the edit first: it was made on an older version\.">/);
  assert.match(words, /Hi/, 'the words are still shown');
  assert.match(String(docView(doc, { tab: 'all', clock: clk })), /<button[^>]*data-w="3"/, 'unlocked: buttons');
  const head = String(editHeadView({ summary: '', ai: { applied: true }, play: { label: 'Play' }, next: { step: 'edit' }, stale: true }));
  assert.match(head, /id="e-undo-ai"[^>]*disabled/);
  assert.match(head, /id="e-next"[^>]*disabled/);
  assert.doesNotMatch(head, /id="e-play"[^>]*disabled/);
  assert.match(head, /Reset the edit first: it was made on an older version\./);
  assert.doesNotMatch(String(editHeadView({ summary: '', ai: { applied: true }, play: { label: 'Play' }, next: { step: 'edit' } })), /id="e-next"[^>]*disabled/);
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
  assert.match(out, /href="#\/home"/);
  assert.match(out, /My &lt;rec&gt;/);
  assert.match(out, /class="st now" aria-current="step"><b>3<\/b><span>Edit<\/span>/);
  assert.equal(count(out, /class="st done"/g), 2);
  assert.match(out, /Saved/);
  assert.match(String(editTopView({ title: 'x', saving: true })), /Saving\.\.\./);
});

test('Home: a video being made from his recording links to Edit; any other video being made links to Make (P1D D8); Post: "Back to edit"', () => {
  const row = { id: 'cnt_1', title: 'Rec', lang: '', coverUrl: null, stage: 'editing', note: 'Being made now', tone: '', editable: true, fromRecording: true };
  const board = (rows) => ({ total: rows.length, searching: false, columns: [{ key: 'making', label: 'Being made', count: rows.length, hidden: 0, rows }] });
  assert.match(String(boardView(board([row]))), /href="#\/edit\/cnt_1"/);
  const script = String(boardView(board([{ ...row, id: 'cnt_2', title: 'Script video', editable: false, fromRecording: false }])));
  assert.doesNotMatch(script, /href="#\/edit\//, 'a script video would land on "not split into sentences"');
  assert.match(script, /href="#\/make\/cnt_2"[^>]*>Script video</);
  assert.match(String(postTopView({ title: 'Rec', id: 'cnt_1' })), /href="#\/edit\/cnt_1"[^>]*>.*Back to edit/s);
  assert.doesNotMatch(String(postTopView({ title: 'Rec' })), /Back to edit/, 'no id, no link');
});

test('the Edit strings are simple English: no Hinglish word, no emoji', () => {
  const HINGLISH = /\b(?:karo|nahi|abhi|pehle|phir|hain|dekho|kaam|wala|wali|apna|sirf|dobara|achha|theek|chahiye|kuch|thoda|wapas|likho|batao|kholo|hai|aur|mein)\b/i;
  const all = JSON.stringify(E);
  assert.doesNotMatch(all, HINGLISH);
  assert.doesNotMatch(all, /\p{Extended_Pictographic}/u);
});
