// "Ask for changes" (public/v5/features/edit/ask.model.js, ask.view.js): the server's answer as one list in the order of his video, in plain words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { askItems, errorText, failedText, firstTicks, hinder, leftOver, misfitsOf, phaseOf, sideBySide, wishesFor } from '../public/v5/features/edit/ask.model.js';
import { askLine, askPanel } from '../public/v5/features/edit/ask.view.js';
import { ASK } from '../public/v5/strings/en.ask.js';
import { widened } from '../public/v5/features/edit/play.only.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

const pkg = baseProject().package;
const rules = pauseRules(1);
const doc = buildDoc({ pkg, take: { id: 'tk_a', words: takeWords(48) }, rules });
const facts = { doc, clock: outputClock(doc, { rules, speed: 1 }), roll: null, pkg, settings: {}, speed: 1 };
const answer = (items, more = {}) => ({ id: 'job_1', status: 'succeeded', state: 'ready', request: 'cut what I say twice', reader: 'google', canWrite: true,
  proposal: { baseVersionId: 'v', draftRev: 2, items: items.map((it, index) => ({ index, why: 'It is said twice', flags: [], ...it })), skipped: [], reply: '', by: 'ai', model: 'm', truncated: {} }, ...more });
const cut = (firstWord, lastWord) => ({ command: { type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord, lastWord }], cut: true } });
const text = (it) => it.words.map((w) => (w.mark ? `[${w.mark} ${w.text}]` : w.text)).join(' ');

test('the list is in the order of the video, what is about the whole video comes last', () => {
  const list = askItems(answer([{ command: { type: 'pace.set', speed: 1.03 } }, { command: { type: 'line.decision', lineId: 's3:1', decision: 'drop' } }, cut(9, 10)]), facts);
  assert.deepEqual(list.map((it) => [it.index, it.what, it.time]), [[2, 'Cut these words', '0:04'], [1, 'Leave out this sentence', '0:16'], [0, 'Play the whole video faster', '']]);
  assert.equal(text(list[0]), 'w8 [del w9] [del w10] w11 w12 w13 w14 w15');
  assert.deepEqual(list[0].play, { fromWord: 9, toWord: 10 });
  assert.deepEqual(list[1].play, { fromWord: 32, toWord: 39 });
  assert.equal(list[2].play, null, 'nothing to hear at one place');
});

test('one word is one word, and a sentence that is put back has nothing to play yet', () => {
  assert.equal(askItems(answer([cut(9, 9)]), facts)[0].what, 'Cut this word');
  const out = { ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === 's2:1' ? { ...l, status: 'dropped' } : l)) } };
  const without = buildDoc({ pkg: out, take: { id: 'tk_a', words: takeWords(48) }, rules });
  const [it] = askItems(answer([{ command: { type: 'line.decision', lineId: 's2:1', decision: null } }]), { ...facts, doc: without, pkg: out });
  assert.deepEqual([it.what, it.play, it.words[0].mark], ['Put this sentence back', null, 'ins']);
});

test('a caption fix shows the old word beside the new one and is not ticked: he has to hear it first', () => {
  const fix = { command: { type: 'caption.line', lineId: 'hook:1', text: 'Seeds need water to grow.' }, flags: ['check against voice'], diff: [{ kind: 'captions_text', before: { text: 'Sedes need water to grow.' }, after: { text: 'Seeds need water to grow.' } }] };
  const list = askItems(answer([fix, cut(9, 10)]), facts);
  assert.equal(text(list[0]), '[del Sedes] [ins Seeds] need water to grow.');
  assert.equal(list[0].check, true);
  assert.deepEqual(firstTicks(list), [1]);
  assert.deepEqual(sideBySide('a b', 'a b c').map((w) => w.mark), ['del', 'ins'], 'another number of words: the two stand whole beside each other');
});

test('speed, pauses and sound say which way they go from how the video is now', () => {
  const what = (command, more = {}) => askItems(answer([{ command }]), { ...facts, ...more })[0].what;
  assert.equal(what({ type: 'pace.set', speed: 1 }, { speed: 1.05 }), 'Play the whole video slower');
  assert.equal(what({ type: 'pauses.set', face: 0.8, broll: 0.9 }), 'Make the pauses shorter');
  assert.equal(what({ type: 'pauses.set', face: 1.2 }), 'Make the pauses longer');
  assert.equal(what({ type: 'music.set', volumeDb: -30 }), 'Make the music quieter');
  assert.equal(what({ type: 'music.set', volumeDb: -10 }), 'Make the music louder');
  assert.equal(what({ type: 'sfx.set', enabled: false }), 'Turn the effect sounds off');
  assert.equal(what({ type: 'scene.layout', sceneId: 's2', layout: 'face' }), 'Show only you');
  assert.equal(what({ type: 'point.move', sceneId: 's3', toIndex: 1 }), 'Move this part earlier');
  assert.equal(what({ type: 'something.new' }), 'Change something else');
});

test('an answer for an older state of the edit is stale, whatever the server said when it was read', () => {
  assert.equal(phaseOf(answer([cut(9, 10)]), 2), 'ready');
  assert.equal(phaseOf(answer([cut(9, 10)]), 3), 'stale');
  assert.equal(phaseOf({ status: 'running', id: 'j' }, 3), 'asking');
  assert.equal(phaseOf({ status: 'none' }, 3), 'none');
  assert.equal(phaseOf(null, 3), 'none');
  assert.equal(phaseOf({ status: 'cancelled', id: 'j', error: 'Cancelled' }, 3), 'none', 'he stopped it himself: no failure');
});

test('the ready wishes are only what the server can do for this video', () => {
  assert.deepEqual(wishesFor(pkg), ['twice', 'starts', 'shorter', 'spelling']);
  assert.deepEqual(wishesFor({ ...pkg, editSettings: { captions: { cues: [{ start: 0, end: 1, text: 'x' }] } } }), ['twice', 'starts', 'shorter'], 'a caption list made by hand is not shown here');
});

test('why he cannot ask is said for each reason, with the way to Settings where that helps', () => {
  assert.deepEqual(hinder({ enabled: false }), { text: ASK.off, href: '#/settings/ai?field=aiEdit.proposals' });
  assert.deepEqual(hinder({ enabled: true, reader: 'google', canWrite: false }), { text: ASK.phoneNone, href: '' });
  const places = { noKey: '#/settings/accounts?field=gemini_api_key', billed: '#/settings/ai?field=ai.gemini.freeTier', main: '#/settings/ai', baked: '', unknown: '' };
  for (const [reader, href] of Object.entries(places)) assert.deepEqual(hinder({ enabled: true, reader }), { text: ASK[reader], href });
  assert.equal(ASK.unknown, 'This video was made in a way the app does not know, so the free AI cannot suggest changes here.');
  for (const reader of ['google', 'here', undefined]) assert.equal(hinder({ enabled: true, reader }), null);
});

test('failures and refusals are told in this screen\'s words', () => {
  assert.equal(failedText('The free AI has reached its limit for now. You can still edit by hand. — Nothing was changed.'), ASK.limitAi);
  assert.equal(failedText('The free AI could not be reached right now. Try again in a few minutes.'), ASK.offline);
  assert.equal(failedText('A sentence of its own. — Nothing was changed.'), 'A sentence of its own.');
  assert.equal(errorText({ code: 'suggest_rate_limited', status: 429 }), ASK.limit);
  assert.equal(errorText({ message: 'fetch failed' }), ASK.noAnswer);
  assert.equal(errorText({ status: 422, message: 'Write what to change' }), 'Write what to change');
  assert.deepEqual([...misfitsOf({ details: { items: [{ index: 1, reason: 'Line l3 does not exist' }] } })], [[1, 'This one does not fit any more. Line l3 does not exist']]);
});

test('the panel: nothing he wrote or the AI wrote can become markup, one black button at most, no style attribute', () => {
  const items = askItems(answer([{ ...cut(9, 10), why: '<img src=x>' }]), facts);
  const list = { items, ticks: new Set([0]), misfits: new Map(), playing: null, off: null, busy: false, main: true, left: leftOver(answer([])) };
  const markup = String(askPanel({ list }));
  assert.match(markup, /&lt;img src=x&gt;/);
  assert.match(markup, /Do this one/);
  assert.equal(markup.match(/class="btn[^"]* k"/g).length, 1);
  assert.doesNotMatch(markup, /style=/);
  const form = String(askPanel({ form: { text: '</textarea><b>', wishes: ['twice'], reader: 'google', main: true } }));
  assert.match(form, /&lt;\/textarea&gt;/);
  assert.match(form, /Google&#39;s free AI|Google's free AI/);
  const none = String(askPanel({ list: { ...list, ticks: new Set() } }));
  assert.match(none, /aria-disabled="true"[^>]*>Tick at least one change\./);
  assert.doesNotMatch(none, /btn[^"]* k"/, 'with nothing ticked no button is black');
});

test('on the phone the answer can be read and heard, not used', () => {
  const items = askItems(answer([cut(9, 10)]), facts);
  const markup = String(askPanel({ list: { items, ticks: new Set([0]), misfits: new Map(), playing: null, off: { text: ASK.phone, href: '' }, busy: false, main: true, left: leftOver(answer([])) } }));
  assert.doesNotMatch(markup, /type="checkbox"|data-askfor="do"|data-askfor="none"/);
  assert.match(markup, /data-askfor="play:0"/);
  assert.match(markup, /works on the laptop/);
});

test('the line over the text says only what he has to know', () => {
  assert.match(String(askLine({ phase: 'asking' })), /Looking through your words/);
  assert.match(String(askLine({ phase: 'ready', n: 4 })), /4 changes wait for your yes\./);
  assert.match(String(askLine({ phase: 'ready', n: 1 })), /1 change waits/);
  assert.match(String(askLine({ phase: 'ready', n: 0 })), /No change was found for your wish\./);
  assert.match(String(askLine({ phase: 'stale' })), /the answer does not fit any more\./);
  for (const state of [{ phase: 'none' }, { phase: 'accepted' }, { phase: 'skipped' }]) assert.equal(String(askLine(state)), '');
});

test('a place is heard with a second of the video before and after it, over what is cut', () => {
  const spans = [{ from: 0, to: 2 }, { from: 5, to: 5.4 }, { from: 7, to: 10 }];
  assert.deepEqual(widened(spans, { from: 5, to: 5.4 }, 1), { from: 1, to: 8 });
  const over = widened(spans, { from: 7.2, to: 8 }, 1);
  assert.deepEqual([Math.round(over.from * 100) / 100, over.to], [1.6, 9], '0.2 s before it, 0.4 s of the stretch before, 0.4 s of the first');
  assert.deepEqual(widened(spans, { from: 0.5, to: 9.8 }, 1), { from: 0, to: 10 }, 'never outside the video');
});

test('the words are plain: no dash characters, no emoji, nothing magic', () => {
  const all = JSON.stringify(ASK);
  assert.doesNotMatch(all, /[\u2013\u2014]|magic|\p{Extended_Pictographic}/iu);
});
