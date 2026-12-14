// W0.3 step 4: the v5 Make page's stop-and-ask list: its model, its view, the voice row's new state and its controller.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-words-ui.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STRINGS } from '../public/v5/strings/en.js';
import { fromPending, withTyped, rowsReady, payloadOf, badLetters } from '../public/v5/features/make/voice-words.model.js';
import { voiceWordsView } from '../public/v5/features/make/voice-words.view.js';
import { voiceView } from '../public/v5/features/make/voice.view.js';
import { createVoiceWords } from '../public/v5/features/make/voice-words.actions.js';
import { fromMake } from '../public/v5/features/make/make.data.js';

const DIR = new URL('../public/v5/features/make/', import.meta.url);
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const pending = (over = {}) => ({
  stopped: true,
  words: [{ key: 'apk', word: 'apk', times: 11, firstLine: 2 }, { key: 'knobs', word: 'Knobs', times: 6, firstLine: 5 }],
  twoReadings: [],
  ...over,
});
const typedAll = () => withTyped(withTyped(fromPending(pending()), 'apk', ' एपीके '), 'knobs', 'नॉब्स');
const make = (voice = {}) => fromMake({ item: { id: 'c1', title: 't' }, lines: [{ lineId: 'l1', n: 1, text: 'x' }], voice });

test('model: a pending answer becomes a frozen list; a damaged one is an empty list', () => {
  const vw = fromPending(pending());
  assert.equal(vw.stopped, true);
  assert.deepEqual(vw.words.map((w) => [w.key, w.word, w.times, w.firstLine]), [['apk', 'apk', 11, 2], ['knobs', 'Knobs', 6, 5]]);
  assert.ok(Object.isFrozen(vw) && Object.isFrozen(vw.words));
  for (const bad of [null, 'x', 5, { words: 'no', twoReadings: 3 }, { words: [null, {}, { key: '' }] }]) {
    const out = fromPending(bad);
    assert.deepEqual([out.stopped, out.words.length, out.twoReadings.length], [false, 0, 0]);
  }
});

test('model: typing makes a new state; Save is on only when every word has text', () => {
  const vw = fromPending(pending());
  assert.equal(rowsReady(vw), false);
  const one = withTyped(vw, 'apk', 'एपीके');
  assert.notEqual(one, vw);
  assert.deepEqual(vw.typed, {}, 'the old state is not changed');
  assert.equal(rowsReady(one), false);
  assert.equal(rowsReady(withTyped(one, 'knobs', '   ')), false, 'spaces are no text');
  assert.equal(rowsReady(typedAll()), true);
  assert.equal(rowsReady(fromPending(pending({ words: [] }))), false, 'nothing to save');
});

test('model: the body sends each word key and its trimmed spelling; a 400 about letters is found', () => {
  assert.deepEqual(payloadOf(typedAll()), [{ word: 'apk', dev: 'एपीके' }, { word: 'knobs', dev: 'नॉब्स' }]);
  assert.deepEqual(badLetters({ status: 400, details: { word: 'apk', chars: ['中'] } }), { key: 'apk', chars: ['中'] });
  assert.equal(badLetters({ status: 500, details: { word: 'apk', chars: ['中'] } }), null);
  assert.equal(badLetters(new Error('x')), null);
  assert.equal(badLetters(null), null);
});

test('view: the list has the title, why, fix, three columns, one input per word and the two buttons', () => {
  const markup = String(voiceWordsView(typedAll()));
  const text = textOf(markup);
  assert.ok(text.includes('The voice stopped. 2 words need their Hindi spelling.'));
  assert.ok(text.includes('Why: The helper that spells words is not available right now. Nothing was guessed.'));
  assert.ok(text.includes('Fix: Type each word the way it should sound, in Hindi letters, then make the voice again.'));
  for (const col of ['Word in your script', 'Times', 'How it should sound']) assert.ok(text.includes(col), col);
  assert.equal((markup.match(/data-vw="/g) ?? []).length, 2);
  assert.ok(text.includes('Knobs') && text.includes('11'));
  assert.match(markup, /value=" एपीके "/, 'what he typed stays in the box after a redraw, as he typed it');
  assert.ok(text.includes('Save words and make the voice') && text.includes('Not now'));
  assert.ok(text.includes('Listen to the voice after it is made. Spellings you typed are saved for next time.'));
  assert.doesNotMatch(markup.match(/data-act="vw-save"[^>]*>/)[0], /disabled/);
});

test('view: empty rows keep Save off; one word says "1 word needs its Hindi spelling"', () => {
  const markup = String(voiceWordsView(fromPending(pending({ words: [{ key: 'apk', word: 'apk', times: 1, firstLine: 1 }] }))));
  assert.match(markup.match(/data-act="vw-save"[^>]*>/)[0], /disabled/);
  assert.ok(textOf(markup).includes('The voice stopped. 1 word needs its Hindi spelling.'));
});

test('view: a bad letter shows the message under that row, and the box is marked', () => {
  const vw = { ...typedAll(), errors: { apk: { chars: ['中', '文'] } } };
  const markup = String(voiceWordsView(vw));
  assert.ok(textOf(markup).includes('These letters cannot be used: 中 文. Use Hindi letters.'));
  assert.match(markup, /aria-invalid="true"/);
  assert.equal((markup.match(/aria-invalid/g) ?? []).length, 1);
});

test('view: a word of the script is escaped, never markup', () => {
  const markup = String(voiceWordsView(fromPending(pending({ words: [{ key: 'x', word: '<img src=x onerror=alert(1)>', times: 1, firstLine: 1 }] }))));
  assert.doesNotMatch(markup, /<img/);
  assert.match(markup, /&lt;img/);
});

test('view: busy disables the boxes and buttons; "saved" and the two-readings note have their own text; nothing without a list', () => {
  const busy = String(voiceWordsView({ ...typedAll(), busy: true }));
  assert.equal((busy.match(/ disabled/g) ?? []).length, 4, 'two boxes and two buttons');
  assert.ok(textOf(voiceWordsView({ ...typedAll(), done: true })).includes('Saved. The voice is being made again.'));
  const note = textOf(voiceWordsView(fromPending(pending({ stopped: false, words: [], twoReadings: [{ key: 'saath', word: 'saath' }] }))));
  assert.equal(note, 'saath can be read two ways. Check it when you listen.');
  assert.equal(String(voiceWordsView(null)), '');
  assert.equal(String(voiceWordsView({ ...typedAll(), hidden: true })), '', 'Not now hides the list');
  assert.equal(String(voiceWordsView(fromPending(pending({ stopped: false })))), '', 'words with no stopped run are not shown as a stop');
});

test('view: no style attribute, no emoji, no dark or violet colour, no Devanagari in the words shown to him', () => {
  const markup = String(voiceWordsView(typedAll()));
  assert.doesNotMatch(markup, /\sstyle=/);
  assert.doesNotMatch(markup, /\p{Extended_Pictographic}/u);
  const ours = Object.entries(STRINGS.make).filter(([k]) => /^voice(Needs|Word|Times|Sound|Input|NotNow|Queued|Heard|TwoReadings|WhyLabel)/.test(k)).map(([, v]) => v);
  assert.ok(ours.length >= 14);
  for (const s of ours) {
    assert.doesNotMatch(s, /devanagari/i, s);
    assert.doesNotMatch(s, /\p{Extended_Pictographic}/u, s);
  }
  const css = fs.readFileSync(new URL('../public/v5/css/make.css', import.meta.url), 'utf8');
  const block = css.slice(css.indexOf('/* the words a ZONOS voice run stopped on'), css.indexOf('/* the selected shot'));
  assert.ok(block.length > 200);
  assert.doesNotMatch(block, /#(0|1)[0-9a-f]{2,5}\b|violet|purple|#[0-9a-f]{3,6}/i, 'colours come from the tokens');
  assert.match(block, /\.vw-in \{[^}]*min-height: 44px/);
  assert.match(block, /\.vw-btn \{ min-height: 44px/);
});

test('model files import no button or page code (they run under node)', () => {
  for (const f of ['voice-words.model.js', 'voice-words.view.js', 'voice-words.actions.js']) {
    const src = fs.readFileSync(new URL(f, DIR), 'utf8');
    assert.doesNotMatch(src, /ui\/button\.js|core\/dom\.js/, f);
  }
});

test('voice row: a stopped run shows its own state, with the Fix; a voice that matches keeps its status', () => {
  const words = typedAll();
  const row = textOf(voiceView(make(), { words }));
  assert.ok(row.includes('The voice stopped. 2 words need their Hindi spelling.'));
  assert.ok(row.includes('Fix: Type each word the way it should sound, in Hindi letters, then make the voice again.'));
  const matching = textOf(voiceView(make({ assetId: 'a1', matches: true }), { words }));
  assert.ok(!matching.includes('The voice stopped'));
  const none = textOf(voiceView(make(), { words: fromPending(pending({ stopped: false })) }));
  assert.ok(none.includes('Voice not made yet'));
  assert.ok(textOf(voiceView(make(), {})).includes('Voice not made yet'), 'no words state: as before');
});

/** A page context with the pieces the controller uses. */
function fakeCtx(calls) {
  const box = { ui: { vw: null }, draws: 0, button: { disabled: true } };
  return {
    box,
    id: 'c1',
    calls,
    get ui() { return box.ui; },
    set: (p) => { box.ui = { ...box.ui, ...p }; },
    alive: () => true,
    draw: () => { box.draws += 1; },
    $: () => box.button,
  };
}

test('controller: load reads the list; a failed read leaves no list', async () => {
  const ctx = fakeCtx({ voiceWords: async () => pending() });
  const vw = createVoiceWords(ctx);
  await vw.load();
  assert.equal(ctx.ui.vw.words.length, 2);
  const broken = fakeCtx({ voiceWords: async () => { throw new Error('down'); } });
  await createVoiceWords(broken).load();
  assert.equal(broken.ui.vw, null);
});

test('controller: typing turns Save on without a redraw; save sends the words and asks for the voice again', async () => {
  const sent = [];
  const ctx = fakeCtx({ voiceWords: async () => pending(), saveVoiceWords: async (id, words, again) => { sent.push({ id, words, again }); return { saved: 2, runId: 'vr1' }; } });
  const vw = createVoiceWords(ctx);
  await vw.load();
  const drawn = ctx.box.draws;
  vw.type('apk', 'एपीके');
  assert.equal(ctx.box.button.disabled, true, 'one word is still empty');
  vw.type('knobs', 'नॉब्स');
  assert.equal(ctx.box.button.disabled, false);
  assert.equal(ctx.box.draws, drawn, 'typing does not redraw (the caret stays)');
  await vw.save();
  assert.deepEqual(sent, [{ id: 'c1', words: [{ word: 'apk', dev: 'एपीके' }, { word: 'knobs', dev: 'नॉब्स' }], again: true }]);
  assert.equal(ctx.ui.vw.done, true);
  assert.equal(ctx.ui.vw.busy, false);
});

test('controller: save does nothing while a word is empty or while it is already saving', async () => {
  let n = 0;
  const ctx = fakeCtx({ voiceWords: async () => pending(), saveVoiceWords: async () => { n += 1; return {}; } });
  const vw = createVoiceWords(ctx);
  await vw.load();
  await vw.save();
  assert.equal(n, 0);
  vw.type('apk', 'ए'); vw.type('knobs', 'ब');
  await Promise.all([vw.save(), vw.save()]);
  assert.equal(n, 1, 'a double press sends once');
});

test('controller: a 400 about letters marks that word and keeps what he typed; another error says why above the buttons', async () => {
  let fail = Object.assign(new Error('These letters cannot be used for "apk": 中. Use Hindi letters.'), { status: 400, details: { word: 'apk', chars: ['中'] } });
  const ctx = fakeCtx({ voiceWords: async () => pending(), saveVoiceWords: async () => { throw fail; } });
  const vw = createVoiceWords(ctx);
  await vw.load();
  vw.type('apk', '中'); vw.type('knobs', 'नॉब्स');
  await vw.save();
  assert.deepEqual(ctx.ui.vw.errors, { apk: { chars: ['中'] } });
  assert.equal(ctx.ui.vw.typed.apk, '中');
  assert.equal(ctx.ui.vw.busy, false);
  assert.equal(ctx.ui.vw.done, false);
  vw.type('apk', 'एपीके');
  assert.deepEqual(ctx.ui.vw.errors, {}, 'typing in the word clears its message');
  fail = Object.assign(new Error('No voice run is waiting for words on this video'), { status: 409, hint: 'Make the voice from the video page.' });
  await vw.save();
  assert.equal(ctx.ui.vw.error, 'No voice run is waiting for words on this video Make the voice from the video page.');
  assert.ok(textOf(voiceWordsView(ctx.ui.vw)).includes('No voice run is waiting'));
});

test('controller: Not now hides the list', async () => {
  const ctx = fakeCtx({ voiceWords: async () => pending() });
  const vw = createVoiceWords(ctx);
  await vw.load();
  vw.dismiss();
  assert.equal(String(voiceWordsView(ctx.ui.vw)), '');
});

test('a script word named like an inherited property is an ordinary word', () => {
  const vw = fromPending(pending({ words: [{ key: 'constructor', word: 'constructor', times: 2, firstLine: 1 }, { key: 'valueof', word: 'valueOf', times: 1, firstLine: 1 }] }));
  const markup = String(voiceWordsView(vw));
  assert.doesNotMatch(markup, /native code|aria-invalid/);
  assert.equal(rowsReady(vw), false);
  const typed = withTyped(withTyped(vw, 'constructor', 'कंस्ट्रक्टर'), 'valueof', 'वैल्यू');
  assert.equal(rowsReady(typed), true);
  assert.deepEqual(payloadOf(typed).map((p) => p.word), ['constructor', 'valueof']);
});
