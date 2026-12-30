// UI3 "Before the voice is made", points 3 and 2 on the picture plan: one box for what he wants changed (his words stay until the app took them, what
// became of it stands under it in our own words), and the quick video (offered only with a voice that speaks these words).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readerOf, sayOf } from '../public/v5/features/plan/say.model.js';
import { editAiSettings } from '../src/ai/edit-ai.js';
import { sayView } from '../public/v5/features/plan/say.view.js';
import { createSay, NO_SAY } from '../public/v5/features/plan/say.actions.js';
import { quickOf, quickView } from '../public/v5/features/plan/quick.view.js';
import { QUICK, SAY } from '../public/v5/strings/en.plan-watch.js';

const text = (m) => String(m ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const chat = (over = {}) => ({ status: 'succeeded', error: null, text: 'scene 3 full screen', result: { by: 'rules', reply: 'Changed point 3.', changed: [3], errors: [], versionNo: 4, waitingFor: 'x' }, ...over });

// ---------- what became of it ----------
const ASKS = { versionId: 'ver_1', draftRev: 3, reader: 'google', files: [{ id: 'ast_t', rev: 1 }] };

test('what became of his order is said in our words; what the AI wrote back is quoted as the AI\'s', () => {
  const said = (over) => { const s = sayOf(chat(over)); return [s.state, s.text]; };
  assert.equal(sayOf(null), null);
  assert.deepEqual([...said({ status: 'running' }), sayOf(chat({ status: 'running' })).order], ['busy', SAY.busy, 'scene 3 full screen']);
  assert.deepEqual(said({}), ['ok', 'Scene 3 is changed. Look at it, then give your OK.']);
  assert.deepEqual(said({ result: { by: 'ai', reply: 'ok', changed: [2, 3, 5], errors: ['point 9: x'], versionNo: 5 } }), ['ok', `Scenes 2, 3 and 5 are changed. Look at them, then give your OK. ${SAY.some}`]);
  assert.deepEqual(said({ result: { by: 'rules', reply: 'x', changed: [3], errors: [], unchanged: true } }), ['ok', SAY.same]);
  assert.deepEqual(said({ result: { by: 'rules', reply: 'Nothing was changed.', changed: [], errors: ['Point 3: a card needs …'] } }), ['bad', SAY.none]);
  assert.deepEqual(said({ result: { by: 'rules', reply: 'x', changed: [], errors: [], versionNo: 6 } }), ['ok', SAY.doneOther]);
  assert.equal(sayOf(chat({ result: { by: 'ai', reply: 'Point 2 has no page.', changed: [], errors: [] } })).quote, 'The AI says: "Point 2 has no page."');
  assert.equal(sayOf(chat()).quote, '', 'the app\'s own sentence is not quoted');
  assert.deepEqual([sayOf(chat({ result: { by: 'rules', changed: [3], draftRev: 2 } })), sayOf(chat({ result: { by: 'ai', changed: [], proposal: {} } }))].map((s) => [s.text, s.edit]), [[SAY.draft, true], [SAY.proposal, true]]);
});

test('an order that stopped: the two reasons the app itself writes have words, any other is "It stopped" with the list of jobs', () => {
  const stop = (error) => sayOf(chat({ status: 'failed', error, result: null }));
  const source = fs.readFileSync('src/content/edit-chat.js', 'utf8');
  const noAi = /invalid\('(Say it simply[^']+)'\)/.exec(source)[1];
  const moved = /'(The script changed while[^']+)'/.exec(source)[1];
  assert.deepEqual([stop(noAi).text, stop(noAi).jobs], [SAY.noAi, false]);
  assert.equal(stop(moved).text, SAY.moved);
  for (const other of ['ENOENT: C:/x', '', null]) assert.deepEqual([stop(other).text, stop(other).jobs], [SAY.stopped, true]);
});

// ---------- the box ----------
const ui = (over = {}) => ({ id: 'cnt_say1', busy: false, say: { ...NO_SAY, ...over.say }, ...(over.busy ? { busy: true } : {}) });
const model = (over = {}) => ({ state: 'ready', tools: { on: true }, ...over });

test('the box: his words stay in it, it says before he sends that a change ends his OK, and it is not there where nothing can be changed', () => {
  const html = String(sayView(model(), ui({ say: { text: 'scene 2 <b>half' } }), null));
  assert.match(html, />scene 2 &lt;b&gt;half<\/textarea>/);
  assert.match(html, /placeholder="For example: scene 3 full screen"/);
  assert.match(html, /<label for="pw-say-t">Say what to change<\/label>/);
  assert.doesNotMatch(html, new RegExp(SAY.okEnds));
  assert.match(text(sayView(model({ state: 'approved' }), ui(), null)), new RegExp(SAY.okEnds.replace('.', '\\.')));
  assert.equal(sayView(model({ tools: { on: false } }), ui(), null), null);
  assert.equal(sayView(model({ tools: { on: false } }), ui({ say: { sent: true } }), sayOf(chat())), null);
  const atWork = String(sayView(model({ state: 'working', tools: { on: false } }), ui(), sayOf(chat({ status: 'queued' }))));
  assert.match(atWork, /readonly/);
  assert.match(atWork, /data-saysend[^>]*aria-disabled="true"/);
  assert.match(atWork, />scene 3 full screen<\/textarea>/, 'his order stands in the box while it is carried out');
  assert.ok(text(atWork).includes(SAY.busy) && !text(atWork).includes(SAY.what));
});

test('an answer from another day is not shown; the one he waited for is, and its ways on are links', () => {
  assert.doesNotMatch(text(sayView(model(), ui(), sayOf(chat()))), /is changed/);
  assert.match(text(sayView(model(), ui({ say: { sent: true } }), sayOf(chat()))), /Scene 3 is changed/);
  assert.match(String(sayView(model(), ui({ say: { sent: true } }), sayOf(chat({ status: 'failed', error: 'x' })))), /href="#\/settings\/operations\?field=jobs"/);
  assert.match(String(sayView(model(), ui({ say: { sent: true } }), sayOf(chat({ result: { draftRev: 3 } })))), /href="#\/edit\/cnt_say1"/);
  const both = text(sayView(model(), ui({ say: { sent: true, error: SAY.lost } }), sayOf(chat())));
  assert.ok(both.includes(SAY.lost) && !both.includes('is changed'), 'a press that did not work stands alone');
});

test('before he sends, the box says who reads an order the app cannot read by itself: the same rule as the app\'s own', async () => {
  const ai = { local: { model: 'x' }, gemini: {}, provider: 'gemini' };
  const cases = [['free', true, undefined, 'google', 'free Gemini'], ['free', true, false, 'none', 'rules only'], ['free', false, undefined, 'none', 'rules only'], ['local', true, undefined, 'local', 'local AI'], ['main', true, undefined, 'main', 'main AI']];
  for (const [mode, gemini, freeTier, reader, source] of cases) {
    const real = await editAiSettings({ settings: { aiEdit: { ai: mode }, ai: { ...ai, gemini: { freeTier } } }, secrets: { has: () => gemini } });
    assert.ok(real.source.startsWith(source), `${mode}: ${real.source}`);
    assert.equal(readerOf({ mode, gemini, billed: freeTier === false }), reader, mode);
    assert.ok(text(sayView(model(), ui(), null, reader)).includes(SAY.reads[reader].split('"')[0].replaceAll("'", '&#39;')), reader);
  }
  assert.equal(readerOf(undefined), 'none');
});

// ---------- sending ----------
function rig({ say = {}, on = true, busy = false, fail = null } = {}) {
  const log = { calls: [], loads: 0, focus: [] };
  let state = { model: { ...model({ tools: { on } }), asks: ASKS }, ui: { ...ui({ say }), busy, quick: { error: '' } } };
  const call = (name) => async (...args) => { log.calls.push([name, ...args]); if (fail) throw fail; return {}; };
  const actions = createSay({ id: 'cnt_say1', calls: { say: call('say'), makeQuick: call('quick') }, load: async () => { log.loads += 1; return true; }, setUi: (patch) => { state = { ...state, ui: { ...state.ui, ...patch } }; }, focus: (n) => log.focus.push(n), get: () => state, gone: () => false });
  const press = (data, off = false) => actions.click({ target: { closest: () => ({ dataset: data, getAttribute: () => (off ? 'true' : null) }) } });
  return { log, actions, press, ui: () => state.ui };
}
const tick = () => new Promise((r) => { setTimeout(r, 2); });

test('one order at a time: it is sent once, the plan is read again, and the box is empty only when the app took it', async () => {
  const r = rig({ say: { text: '  scene 3\n full   screen ' } });
  r.press({ saysend: '' });
  r.press({ saysend: '' });
  assert.equal(r.ui().busy, true);
  await tick();
  assert.deepEqual(r.log.calls, [['say', 'cnt_say1', 'scene 3 full screen', ASKS]], 'with the edit and the files that the page showed');
  assert.deepEqual([r.ui().busy, r.ui().say, r.log.loads], [false, { text: '', sent: true, error: '' }, 1]);
});

test('a refusal and a lost answer keep his words and say so; nothing is sent again by itself', async () => {
  for (const [fail, words] of [[Object.assign(new Error('x'), { status: 409, code: 'conflict' }), SAY.refused], [Object.assign(new TypeError('Failed to fetch'), { status: 0 }), SAY.lost]]) {
    const r = rig({ say: { text: 'scene 3 full screen' }, fail });
    r.actions.submit();
    await tick();
    assert.equal(r.log.calls.length, 1);
    assert.equal(r.ui().say.text, 'scene 3 full screen');
    assert.ok([SAY.refused, SAY.lost].includes(r.ui().say.error), words);
  }
});

test('an empty box, a plan that cannot be changed and a busy page send nothing', async () => {
  const empty = rig({ say: { text: ' a ' } });
  empty.actions.submit();
  assert.deepEqual([empty.log.calls, empty.ui().say.error, empty.log.focus], [[], SAY.empty, ['say']]);
  for (const r of [rig({ say: { text: 'scene 3 full' }, on: false }), rig({ say: { text: 'scene 3 full' }, busy: true })]) { r.actions.submit(); r.press({ quick: 'make' }); assert.deepEqual(r.log.calls, []); }
  const off = rig({ say: { text: 'scene 3 full' } });
  assert.equal(off.press({ saysend: '' }, true), true, 'an off button is still this part\'s press');
  assert.deepEqual(off.log.calls, []);
});

// ---------- the quick video ----------
const VOICE = { url: '/files/x.wav', matches: true };
const quick = (over = {}) => ({ allowed: true, preview: null, job: null, ...over });
const FILM = { url: '/files/media/x/video.mp4', current: true };

test('the quick video is offered only with a voice that speaks these words, and never where it would cost', () => {
  assert.equal(quickOf({ matches: false }, quick()), null);
  assert.equal(quickOf({ matches: null }, quick()), null);
  assert.equal(quickOf(VOICE, quick({ allowed: false })), null);
  assert.equal(quickOf(VOICE, null), null, 'it could not be read');
  assert.equal(quickOf(VOICE, quick()).state, 'none');
  assert.equal(quickOf(VOICE, quick({ preview: FILM, job: { status: 'running' } })).state, 'making');
  assert.equal(quickOf(VOICE, quick({ job: { status: 'failed', error: 'x' } })).state, 'stopped');
  assert.deepEqual(quickOf(VOICE, quick({ preview: { ...FILM, current: false }, job: { status: 'succeeded' } })), { state: 'ready', url: FILM.url, old: true });
});

test('its slip: one button, the player when it is there, and an earlier version says so', () => {
  const slip = (q, over = {}) => String(quickView(quickOf(VOICE, quick(q)), { canMake: true, ...over }) ?? '');
  assert.match(slip({}), /data-quick="make"[^>]*>Make a quick video</);
  assert.match(text(slip({})), /made on this laptop .* costs nothing and changes nothing/);
  assert.equal(slip({}, { canMake: false }), '', 'nothing to look at and nothing to press');
  const making = slip({ job: { status: 'queued' } }, { canMake: false });
  assert.ok(making.includes(QUICK.making) && !making.includes('<button'));
  const ready = slip({ preview: FILM, job: { status: 'succeeded' } });
  assert.match(ready, /<video class="pw-film" src="\/files\/media\/x\/video\.mp4" controls playsinline preload="metadata" aria-label="Quick video">/);
  assert.ok(ready.includes(QUICK.ready) && !ready.includes('<button'));
  const old = slip({ preview: { ...FILM, current: false }, job: { status: 'succeeded' } });
  assert.ok(old.includes(QUICK.old) && old.includes(QUICK.renew));
  const stopped = slip({ job: { status: 'failed', error: 'EPERM C:/x' } });
  assert.ok(stopped.includes(QUICK.stopped) && stopped.includes(QUICK.again) && !stopped.includes('EPERM'));
});
