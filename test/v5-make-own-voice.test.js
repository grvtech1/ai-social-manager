// UI3 step 6, round 3: Make words for a voice he recorded in the app. Honest: "recorded while reading", never "checked".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { voiceView } from '../public/v5/features/make/voice.view.js';
import { OWN } from '../public/v5/strings/en.record.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const plain = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const own = (matches, readFrom = 'record-screen') => make((m) => { m.voice = { ...m.voice, matches, own: true, readFrom }; return m; });

test('the page keeps the own flag and the source, and nothing else from the server', () => {
  const v = own(true).voice;
  assert.deepEqual([v.own, v.readFrom], [true, 'record-screen']);
  assert.equal(make((m) => m).voice.own, false);
  assert.equal(own(true, '<b>x</b>').voice.readFrom, null, 'only the one known source is kept');
});

test('a recording read from this script says so, without claiming it was checked', () => {
  const out = plain(voiceView(own(true), {}));
  assert.ok(out.includes(OWN.match));
  assert.doesNotMatch(out, /checked|verified|matches the voice/i);
});

test('a recording that no longer fits the script says Record it again, with a link to the Record screen, not the older app', () => {
  const state = own(false);
  const out = String(voiceView(state, {}));
  assert.match(out, new RegExp(`<a class="tlink" href="#/record/${state.id}">${OWN.again}</a>`));
  assert.doesNotMatch(out, /older app|make the voice again/i);
  assert.match(plain(out), new RegExp(OWN.mismatch));
});

test('an AI voice keeps its old words, and is made again on this page', () => {
  const out = plain(voiceView(make((m) => { m.voice = { ...m.voice, matches: false }; return m; }), {}));
  assert.match(out, /make the voice again/i);
  assert.match(out, /Make it again here/);
});

test('a recording kept without being tied to a script says what to do', () => {
  const out = plain(voiceView(own(false, null), {}));
  assert.ok(out.includes(OWN.again));
});

test('the video id in the Record link is encoded', () => {
  const state = make((m) => { m.item = { ...m.item, id: 'a b/c?d' }; m.voice = { ...m.voice, matches: false, own: true, readFrom: 'record-screen' }; return m; });
  assert.match(String(voiceView(state, {})), /href="#\/record\/a%20b%2Fc%3Fd"/);
});
