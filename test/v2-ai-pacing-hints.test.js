// P10 E2: the "Pacing hints" card in v2 Settings > AI, beside "Suggest edits": off by default, one click saves { aiEdit: { pacingHints } }
// alone, and the card is not tied to the AI choice (it never calls an AI). Built like test/v2-ai-suggest.test.js.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { pacingState, pacingHtml, wirePacing } = await import('../public/v2/features/settings/ai.pacing.js');
const { aiHtml } = await import('../public/v2/features/settings/ai.view.js');
const { STRINGS } = await import('../public/v2/strings/en.js');

function buildSwitchHost(doc, { checked = 'false' } = {}) {
  const host = doc.createElement('div');
  const sw = doc.createElement('button');
  sw.id = 'ai-pacing-sw';
  sw.className = 'switch';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', checked);
  const word = doc.createElement('span');
  word.className = 'sw-word';
  word.textContent = checked === 'true' ? 'On' : 'Off';
  sw.append(word);
  host.append(sw);
  doc.body.append(host);
  return { host, sw, word };
}

test('the switch is off unless the setting is exactly true, and the AI choice never disables it', () => {
  assert.deepEqual(pacingState({}), { checked: false, disabled: false });
  assert.deepEqual(pacingState({ aiEdit: { ai: 'free', pacingHints: false } }), { checked: false, disabled: false });
  assert.deepEqual(pacingState({ aiEdit: { ai: 'free' } }), { checked: false, disabled: false }, 'an old settings file');
  assert.deepEqual(pacingState({ aiEdit: { ai: 'main', pacingHints: true } }), { checked: true, disabled: false });
  assert.equal(pacingState({ aiEdit: { ai: 'main', pacingHints: false } }).disabled, false);
});

test('the card: title "Pacing hints", label "Show pacing hints in the editor", the help, the v2 switch pattern', () => {
  const off = String(pacingHtml({ aiEdit: { ai: 'free', pacingHints: false } }));
  assert.match(off, /aria-labelledby="ai-pacing-h"/);
  assert.ok(off.includes('Pacing hints'));
  assert.ok(off.includes('Show pacing hints in the editor'));
  assert.ok(off.includes('Short tips where a picture stays the same for a long time. They never change your video.'));
  assert.match(off, /id="ai-pacing-sw"/);
  assert.match(off, /role="switch"/);
  assert.match(off, /aria-checked="false"/);
  assert.match(off, /aria-labelledby="ai-pacing-l"/);
  assert.match(off, /aria-describedby="ai-pacing-hint"/);
  assert.doesNotMatch(off, /pp-set-ctl/);
  assert.match(String(pacingHtml({ aiEdit: { pacingHints: true } })), /aria-checked="true"/);
});

test('read-only (a phone): the switch is disabled and the card says the laptop changes it', () => {
  const out = String(pacingHtml({ aiEdit: { pacingHints: false } }, { readOnly: true }));
  assert.match(out, /aria-disabled="true"|disabled/);
  assert.ok(out.includes(STRINGS.settingsA.readOnly.short));
});

test('a click saves { aiEdit: { pacingHints } } alone, flips the switch, refreshes and says so; a failure stays on the switch', async () => {
  const doc = createDocument();
  const { host, sw, word } = buildSwitchHost(doc, { checked: 'false' });
  const calls = [];
  const says = [];
  const problems = [];
  const stop = wirePacing(host, { onSaved: () => says.push('refresh') }, {
    saveSettings: async (patch) => { calls.push(patch); },
    done: (text) => says.push(text),
    problem: (msg, anchor) => problems.push([msg, anchor]),
  });
  sw.click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [{ aiEdit: { pacingHints: true } }]);
  assert.equal(sw.getAttribute('aria-checked'), 'true');
  assert.equal(word.textContent, 'On');
  assert.deepEqual(says, ['refresh', 'Pacing hints are on.']);
  assert.equal(problems.length, 0);
  sw.click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.at(-1), { aiEdit: { pacingHints: false } });
  assert.equal(says.at(-1), 'Pacing hints are off.');
  stop();

  const failRig = buildSwitchHost(doc, { checked: 'false' });
  const stopFail = wirePacing(failRig.host, {}, {
    saveSettings: async () => { throw new Error('Could not reach the app'); },
    done: () => {},
    problem: (msg, anchor) => problems.push([msg, anchor]),
  });
  failRig.sw.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(failRig.sw.getAttribute('aria-checked'), 'false');
  assert.equal(problems.length, 1);
  assert.equal(problems[0][0], 'Could not reach the app');
  assert.equal(problems[0][1], failRig.sw);
  stopFail();
});

test('the AI tab draws the pacing card right after the Suggest edits card, and the other cards are as before', () => {
  const stored = JSON.parse(fs.readFileSync(new URL('../config/default-settings.json', import.meta.url), 'utf8'));
  const data = { settings: { ...stored, aiEdit: { ...stored.aiEdit, pacingHints: false } }, aiPause: null, problems: [], secrets: { groups: [] }, legBudgets: [], tools: null };
  const out = String(aiHtml(data));
  const suggest = out.indexOf('data-slot="suggest"');
  const pacing = out.indexOf('data-slot="pacing"');
  assert.ok(suggest > -1 && pacing > suggest, 'the pacing slot follows the suggest slot');
  assert.ok(pacing < out.indexOf('data-slot="form"'), 'and comes before the form');
  assert.match(out, /data-slot="pacing">[\s\S]*id="ai-pacing-sw"/);
});

test('the card strings are simple English and make no promise of views, reach or watch time', () => {
  const text = JSON.stringify(STRINGS.settingsA.ai.pacing);
  assert.doesNotMatch(text, /\b(views?|reach|watch(ing)?|boost|score)\b/i);
  assert.doesNotMatch(text, /\p{Extended_Pictographic}/u);
});
