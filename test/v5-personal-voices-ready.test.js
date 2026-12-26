// UI3 rows 15.4 and 16.6: every Windows voice by the language it speaks, his languages open; and one card "Is this laptop ready?" that
// is asked only when he presses its button, in words of our own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readWindows, voiceGroups, readReady, partOf, CARD_IDS } from '../public/v5/features/settings/personal.model.js';
import { personalSkeletonView, personalRegionViews } from '../public/v5/features/settings/personal.view.js';
import { createPersonalController } from '../public/v5/features/settings/personal.ctl.js';

const voice = (name, culture) => ({ name, culture });
const MANY = [
  ...Array.from({ length: 70 }, (_, i) => voice(`Made up US ${i}`, 'en-US')),
  voice('Made up German', 'de-DE'), voice('Made up Hindi', 'hi-IN'), voice('Made up Indian English', 'en-IN'), voice('No language', ''), voice('Odd', '!!'),
];

test('every voice is kept, with its language: no cut at 60', () => {
  const voices = readWindows(MANY);
  assert.equal(voices.length, 75);
  assert.deepEqual(voices[70], { name: 'Made up German', culture: 'de-DE' });
  assert.equal(readWindows({}), null);
  assert.deepEqual([...readWindows([null, { name: 3 }, { name: '  ' }])], []);
});

test('grouped by language: Hindi and English (India) first and open, the others closed by name, the unnamed last', () => {
  const groups = voiceGroups(readWindows(MANY));
  assert.deepEqual(groups.map((g) => [g.label, g.open, g.names.length]), [
    ['Hindi (India)', true, 1], ['English (India)', true, 1], ['English (United States)', false, 70], ['German (Germany)', false, 1], ['', false, 2],
  ]);
});

const state = (over = {}) => ({ ref: { status: 'idle' }, photo: { status: 'idle' }, tools: { status: 'idle' }, ready: { status: 'idle', data: null }, sample: { status: 'idle' }, confirm: null, busy: null, message: null, ...over });
const regions = (over, ctx) => personalRegionViews(state(over), ctx);

test('the voices are drawn by language; a language of his is open, another is closed', () => {
  const tools = { status: 'ready', data: { model: 'ready', rig: 'ready', windows: readWindows([voice('A', 'en-US'), voice('B', 'hi-IN')]) } };
  const out = String(regions({ tools }).machine);
  assert.match(out, /<details class="per-voices" data-lang="hi-IN" open><summary>Hindi \(India\) · 1 voice<\/summary>/);
  assert.match(out, /<details class="per-voices" data-lang="en-US"><summary>English \(United States\) · 1 voice<\/summary>/);
  assert.ok(out.indexOf('data-lang="hi-IN"') < out.indexOf('data-lang="en-US"'));
});

test('the laptop card is a card of the group a link can show, and at first it only offers to check', () => {
  assert.ok(CARD_IDS.includes('ready'));
  assert.equal(partOf('ready'), 'ready');
  assert.match(String(personalSkeletonView({})), /id="per-ready"[\s\S]*Is this laptop ready\?[\s\S]*data-region="ready"/);
  const out = String(regions({}).ready);
  assert.match(out, /data-per="ready"[^>]*>Check this laptop<\/button>/);
  assert.doesNotMatch(out, /data-ready=/);
});

const ANSWER = (ready) => ({ localAi: { ready, note: 'Words for a builder about Ollama.' }, speech: { ready, note: 'data/local-tools.json' }, ffmpeg: { ready, note: 'renderer' } });

test('three lines in our own words, never the notes of the app', () => {
  const good = String(regions({ ready: { status: 'ready', data: readReady(ANSWER(true)) } }).ready);
  assert.match(good, /data-ready="localAi" data-ok="yes"/);
  assert.match(good, /A model on this laptop answers\./);
  assert.match(good, /This laptop can read the words of a recording\./);
  assert.match(good, /The video tools are ready\./);
  const bad = String(regions({ ready: { status: 'ready', data: readReady(ANSWER(false)) } }).ready);
  assert.match(bad, /data-ready="speech" data-ok="no"/);
  assert.match(bad, /No local model answered\./);
  assert.match(bad, /Ask Claude to set it up\./);
  assert.match(bad, /Run the app setup again/);
  for (const out of [good, bad]) assert.doesNotMatch(out, /builder|local-tools|renderer/);
  assert.match(bad, />Check again<\/button>/);
});

test('an answer that is not the three checks is "did not answer"; a phone gets no button', () => {
  assert.equal(readReady({ localAi: { ready: true } }), null);
  assert.equal(readReady(null), null);
  assert.match(String(regions({ ready: { status: 'failed', data: null } }).ready), /The check did not answer\. Is the app still running\?/);
  assert.match(String(regions({ ready: { status: 'loading', data: null } }).ready), /Checking\. This can take a few seconds\./);
  const phone = String(regions({}, { phone: true }).ready);
  assert.doesNotMatch(phone, /data-per/);
  assert.match(phone, /Check this at the laptop\./);
});

function controller({ phone = false, answer = ANSWER(true), fail = false } = {}) {
  const calls = [];
  const ctl = createPersonalController({
    request: async (method, path) => { calls.push(`${method} ${path}`); if (fail) throw Object.assign(new Error('x'), { code: 'offline' }); return path === '/api/production/tools' ? answer : null; },
    upload: async () => null,
    phone: () => phone,
  });
  return { ctl, calls };
}

test('the check is asked only when he asks: opening the group never asks it', async () => {
  const { ctl, calls } = controller();
  await ctl.load();
  assert.ok(!calls.includes('GET /api/production/tools'));
  await ctl.checkLaptop();
  assert.equal(calls.filter((c) => c === 'GET /api/production/tools').length, 1);
  assert.equal(ctl.state().ready.status, 'ready');
});

test('two presses at once ask once; a phone asks nothing; a failure is a failed part', async () => {
  const one = controller();
  await Promise.all([one.ctl.checkLaptop(), one.ctl.checkLaptop()]);
  assert.equal(one.calls.length, 1);
  const onPhone = controller({ phone: true });
  await onPhone.ctl.checkLaptop();
  assert.deepEqual(onPhone.calls, []);
  const broken = controller({ fail: true });
  await broken.ctl.checkLaptop();
  assert.equal(broken.ctl.state().ready.status, 'failed');
});
