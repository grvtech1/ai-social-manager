// "Ask for changes" while it is switched off (public/v5/features/edit/ask.route.js), on the stand-in page: the panel says what it does and where his words would
// go, and has the switch itself, saved as Settings saves it. The AI is never called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { offerOf } from '../public/v5/features/edit/ask.model.js';
import { ASK } from '../public/v5/strings/en.ask.js';
import { open } from './v5-edit-route-kit.js';

const panel = (p) => p.shown('#e-ask');
const saves = (p) => p.writes.filter((w) => w.path === '/api/settings').map((w) => w.body);
const reads = (p, end) => p.gets.filter((g) => g.endsWith(end)).length;
const SWITCH = /<button type="button" class="btn k" data-askfor="on">Turn it on<\/button>/;

/** Edit with the switch off. now.settings: what the app holds; keys: the names of the saved keys (null: they cannot be read); keeps: false = the app answers a change and does not keep it. */
async function screen(t, { aiEdit = {}, gemini = {}, keys = ['gemini_api_key'], keeps = true, ...over } = {}) {
  const now = { settings: { publishing: { platforms: ['instagram'] }, aiEdit: { proposals: false, ...aiEdit }, ai: { gemini } }, gone: false };
  const p = await open(t, {
    proposal: () => ({ status: 'none', reader: 'google', canWrite: true }),
    reads: {
      '/api/settings': () => { if (now.gone) throw new TypeError('no answer'); return { settings: now.settings }; },
      '/api/secrets': () => { if (!keys) throw new TypeError('no answer'); return keys.map((name) => ({ name, configured: true })); },
    },
    saveSettings: (body) => { if (keeps) now.settings = { ...now.settings, aiEdit: { ...now.settings.aiEdit, ...body.aiEdit } }; return { settings: now.settings }; },
    ...over,
  });
  return { p, now };
}

test('switched off: the panel says in two sentences what it does and where his words go, and has the switch', async (t) => {
  const { p } = await screen(t);
  assert.equal(reads(p, '/proposal') + reads(p, '/api/secrets'), 0, 'nothing is asked before he opens it');
  await p.click({ askfor: 'open' });
  assert.match(panel(p), /<p class="afc-off">You write what should be different and get a list of changes to tick\. Google(&#39;|')s free AI reads your request, the words kept in this edit, matching captions, and a caption you typed for a sentence that still matches, never the picture or the sound\.<\/p>/);
  assert.match(panel(p), SWITCH);
  assert.doesNotMatch(panel(p), /<textarea|href=/, 'no form yet, and nothing sends him away');
  assert.equal(reads(p, '/proposal'), 0);
  assert.equal(await p.key('Escape'), true);
  assert.equal(panel(p), '');
});

test('one press turns it on with the same small change as Settings, and he can write at once, without a reload', async (t) => {
  const { p, now } = await screen(t);
  await p.click({ askfor: 'open' });
  await p.click({ askfor: 'on' });
  assert.deepEqual(saves(p), [{ aiEdit: { proposals: true } }]);
  assert.equal(now.settings.aiEdit.proposals, true);
  assert.match(panel(p), /<textarea id="e-ask-text"/);
  assert.match(panel(p), /It is on now\. You can turn it off in Settings\./);
  assert.doesNotMatch(panel(p), /data-askfor="on"/);
  assert.equal(p.focusCount('#e-ask #e-ask-text'), 1, 'the box has the keyboard');
  p.node('#e-ask-text').value = 'Cut what I say twice';
  await p.click({ askfor: 'send' });
  assert.equal(p.writes.at(-1).body.request, 'Cut what I say twice');
});

test('a change that was not saved says so, and nothing pretends to be on', async (t) => {
  for (const [name, more, prepare, words] of [
    ['refused', {}, ({ p }) => p.refuseWrites(500, { code: 'internal', message: 'The app is busy.' }), 'The app is busy.'],
    ['no answer', { saveSettings: () => { throw new TypeError('no answer'); } }, () => {}, ASK.noAnswer],
    ['not kept', { keeps: false }, () => {}, 'The app did not keep the change. Try again.'],
    ['saved, but not to be read again', {}, ({ now }) => { now.gone = true; }, ASK.noAnswer],
  ]) {
    const on = await screen(t, more);
    await on.p.click({ askfor: 'open' });
    prepare(on);
    await on.p.click({ askfor: 'on' });
    assert.ok(panel(on.p).includes(`<p class="say bad">It could not be switched on. ${words}</p>`), `${name}: ${panel(on.p)}`);
    assert.match(panel(on.p), SWITCH, `${name}: he can press again`);
    assert.doesNotMatch(panel(on.p), /<textarea/, name);
    assert.equal(reads(on.p, '/proposal'), 0, name);
    assert.equal(on.p.focusCount('#e-ask #e-ask-text'), 0, name);
  }
});

test('only the reply got lost: what the app holds now counts, so it is on', async (t) => {
  const { p } = await screen(t);
  await p.click({ askfor: 'open' });
  p.refuseWrite(1, 502, { code: 'internal', message: 'The app is busy.' }, { after: true });
  await p.click({ askfor: 'on' });
  assert.match(panel(p), /<textarea id="e-ask-text"/);
  assert.doesNotMatch(panel(p), /could not be switched on/);
});

test('it says what is true for the AI that would read his words; without a key for it, the way to the key', async (t) => {
  for (const [more, words, link] of [
    [{ aiEdit: { ai: 'local' }, keys: [] }, 'The AI on this computer reads your words, nothing is sent.', null],
    [{ keys: null }, "Only Google's free AI or the AI on this computer reads your words, as text.", null],
    [{ keys: [] }, 'It needs a free Gemini key, and none is saved.', '#/settings/accounts?field=gemini_api_key'],
    [{ gemini: { freeTier: false } }, ASK.billed, '#/settings/ai?field=ai.gemini.freeTier'],
    [{ aiEdit: { ai: 'main' } }, ASK.main, '#/settings/ai'],
  ]) {
    const { p } = await screen(t, more);
    await p.click({ askfor: 'open' });
    const says = panel(p).replaceAll('&#39;', "'").replaceAll('&amp;', '&');
    assert.ok(says.includes(`<p class="afc-off">${ASK.offer} ${words}</p>`), `${words}: ${says}`);
    if (link) {
      assert.ok(says.includes(`href="${link}${link.includes('?') ? '&' : '?'}back=`), `the way there, and back: ${says}`);
      assert.doesNotMatch(says, /data-askfor="on"/, 'a switch that would not help is not offered');
    } else {
      assert.match(says, SWITCH);
      assert.doesNotMatch(says, /href=/);
    }
  }
});

test('switched off in another window meanwhile: the panel offers the switch, and his wish still stands in the box after it', async (t) => {
  const { p } = await screen(t, { aiEdit: { proposals: true } });
  await p.click({ askfor: 'open' });
  p.node('#e-ask-text').value = 'Cut what I say twice';
  p.refuseWrite(1, 404, { code: 'suggest_not_enabled', message: 'Off' });
  await p.click({ askfor: 'send' });
  assert.match(panel(p), SWITCH);
  assert.doesNotMatch(panel(p), /<textarea/);
  await p.click({ askfor: 'on' });
  assert.match(panel(p), /<textarea id="e-ask-text"/);
  assert.equal(p.node('#e-ask-text').value, 'Cut what I say twice');
});

test('on the phone the switch cannot be changed: it says that asking works on the laptop', async (t) => {
  const { p } = await screen(t, { hostname: '192.168.1.20' });
  await p.click({ askfor: 'open' });
  assert.match(panel(p), /Asking works on the laptop, not on the phone\./);
  assert.doesNotMatch(panel(p), /data-askfor="on"|href=|<textarea/);
  assert.equal(reads(p, '/api/secrets'), 0);
});

test('never more than two sentences; until his keys are looked at, only what it does', () => {
  const settings = (ai, freeTier) => ({ aiEdit: { ai }, ai: { gemini: { freeTier } } });
  assert.deepEqual(offerOf({ settings: settings('free'), keys: undefined, laptop: true }), { text: ASK.offer, href: '', can: false });
  for (const ai of ['free', 'local', undefined]) {
    for (const keys of [new Set(['gemini_api_key']), new Set(), null]) {
      const { text } = offerOf({ settings: settings(ai), keys, laptop: true });
      assert.equal(text.match(/[.!?](?=\s|$)/g).length, 2, text);
    }
  }
});
