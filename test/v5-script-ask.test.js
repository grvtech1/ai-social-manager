// App v5 P1B (PR B4): the ask box ("Tell AI what to change in the script..."). It writes a NEW script (regenerate), so it asks first and
// says what that takes away. Pure: the check, the chips, the strip and the markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { ASK_CHIPS, checkAsk, askConfirm } from '../public/v5/features/script/ask.model.js';
import { askView } from '../public/v5/features/script/ask.view.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = (over = {}, approval) => fromLooks({ ...DATA, ...over }, approval);

test('the chips fill the box: "Simpler words" and "Make it 30 s", each with the sentence that goes to the AI', () => {
  assert.deepEqual(ASK_CHIPS.map((c) => c.label), ['Simpler words', 'Make it 30 s']);
  assert.deepEqual(ASK_CHIPS.map((c) => c.text), ['Use simpler words.', 'Make it about 30 seconds.']);
  assert.ok(Object.isFrozen(ASK_CHIPS) && Object.isFrozen(ASK_CHIPS[0]));
});

test('checkAsk: needs words, at most 600 letters; the words are trimmed', () => {
  assert.deepEqual(checkAsk('  Use simpler words.  '), { ok: true, text: 'Use simpler words.', error: '' });
  assert.deepEqual(checkAsk('   '), { ok: false, text: '', error: 'Write what to change.' });
  assert.deepEqual(checkAsk(undefined), { ok: false, text: '', error: 'Write what to change.' });
  assert.equal(checkAsk('a'.repeat(600)).ok, true);
  const long = checkAsk('a'.repeat(601));
  assert.equal(long.ok, false);
  assert.equal(long.error, 'Use 600 letters at most.');
});

test('askConfirm: says it writes a new script; with an OK it says the OK is taken back, and a scheduled post stops', () => {
  const plain = askConfirm(state());
  assert.equal(plain.title, 'Write a new script?');
  assert.equal(plain.why, 'This writes a new script. It becomes a new version of the video.');
  assert.deepEqual([plain.yes, plain.no], ['Write a new script', 'Keep this script']);
  assert.equal(askConfirm(state({}, { approved: true })).why, 'This writes a new script. It becomes a new version, and the OK is taken back.');
  assert.equal(askConfirm(state({}, { approved: true, scheduled: true })).why, 'This writes a new script. It becomes a new version, and the OK is taken back. Your scheduled post will stop.');
});

test('askView: the box with its label, the 2 chips and a Send button; every typed value is escaped', () => {
  const out = String(askView(state(), { askText: '"><b>x</b>' }));
  assert.match(out, /<input class="in" id="ask-text" type="text" autocomplete="off" maxlength="600" aria-label="Tell AI what to change in the script" placeholder="Tell AI what to change in the script\.\.\." value="&quot;&gt;&lt;b&gt;x&lt;\/b&gt;">/);
  assert.match(out, /<button type="button" class="ask-chip" data-chip="0">Simpler words<\/button>/);
  assert.match(out, /<button type="button" class="ask-chip" data-chip="1">Make it 30 s<\/button>/);
  assert.match(out, /<button type="button" class="btn k sq" data-act="ask" aria-label="Send">/);
  assert.doesNotMatch(out, /style=|\son[a-z]+=|<script/i);
});

test('askView: step "warn" shows the new-OK strip with its two buttons; busy shows "Writing a new script..." and locks the box', () => {
  const warn = String(askView(state({}, { approved: true }), { askText: 'Use simpler words.', askStep: 'warn' }));
  assert.match(warn, /<div class="confirm" role="alert"><b>Write a new script\?<\/b>/);
  assert.match(warn, /data-ask="confirm"[^>]*>Write a new script<\/button>/);
  assert.match(warn, /data-ask="cancel"[^>]*>Keep this script<\/button>/);
  const busy = String(askView(state(), { askText: 'x', askBusy: true }));
  assert.match(busy, /role="status" aria-live="polite">Writing a new script\.\.\.</);
  assert.match(busy, /id="ask-text"[^>]* disabled/);
  assert.match(busy, /data-act="ask"[^>]* disabled/);
  assert.match(busy, /data-chip="0"[^>]* disabled/);
});

test('askView: an error shows under the box; the phone cannot type or send', () => {
  assert.match(String(askView(state(), { askError: 'Write what to change.' })), /<p class="say bad" role="alert">Write what to change\.<\/p>/);
  const phone = String(askView(state({ canWrite: false }), {}));
  assert.match(phone, /id="ask-text"[^>]* disabled/);
  assert.match(phone, /data-act="ask"[^>]* disabled/);
});
