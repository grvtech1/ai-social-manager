import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { suggestState, suggestHtml, wireSuggest } = await import('../public/v2/features/settings/ai.suggest.js');

function buildSwitchHost(doc, { checked = 'false', disabled = false } = {}) {
  const host = doc.createElement('div');
  const sw = doc.createElement('button');
  sw.id = 'ai-suggest-sw';
  sw.className = 'switch';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', checked);
  if (disabled) sw.setAttribute('aria-disabled', 'true');
  const word = doc.createElement('span');
  word.className = 'sw-word';
  word.textContent = checked === 'true' ? 'On' : 'Off';
  sw.append(word);
  host.append(sw);
  doc.body.append(host);
  return { host, sw, word };
}

test('suggestState matches AI Edit main/free lock rules', () => {
  assert.deepEqual(suggestState({ aiEdit: { ai: 'free', proposals: false } }), { checked: false, disabled: false, reason: '' });
  assert.deepEqual(suggestState({ aiEdit: { ai: 'free', proposals: true } }), { checked: true, disabled: false, reason: '' });
  const mainOff = suggestState({ aiEdit: { ai: 'main', proposals: false } });
  assert.equal(mainOff.checked, false);
  assert.equal(mainOff.disabled, true);
  assert.ok(mainOff.reason.length > 0);
  const mainOn = suggestState({ aiEdit: { ai: 'main', proposals: true } });
  assert.equal(mainOn.checked, true);
  assert.equal(mainOn.disabled, false);
});

test('suggestHtml uses v2 switch accessibility pattern without pp-set-ctl', () => {
  const out = String(suggestHtml({ aiEdit: { ai: 'free', proposals: true } }));
  assert.match(out, /id="ai-suggest-sw"/);
  assert.match(out, /role="switch"/);
  assert.match(out, /aria-checked="true"/);
  assert.match(out, /aria-labelledby="ai-suggest-l"/);
  assert.doesNotMatch(out, /pp-set-ctl/);
});

test('wireSuggest saves { aiEdit: { proposals } } and anchors failures cleanly', async () => {
  const doc = createDocument();
  const { host, sw, word } = buildSwitchHost(doc, { checked: 'false' });
  const calls = [];
  const says = [];
  const problems = [];
  const stop = wireSuggest(host, { onSaved: () => says.push('refresh') }, {
    saveSettings: async (patch) => { calls.push(patch); },
    done: (text) => says.push(text),
    problem: (msg, anchor) => problems.push([msg, anchor]),
  });
  sw.click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [{ aiEdit: { proposals: true } }]);
  assert.equal(sw.getAttribute('aria-checked'), 'true');
  assert.equal(word.textContent, 'On');
  assert.ok(says.includes('refresh'));
  assert.equal(problems.length, 0);
  stop();

  const failRig = buildSwitchHost(doc, { checked: 'false' });
  const stopFail = wireSuggest(failRig.host, {}, {
    saveSettings: async () => { throw new Error('Main AI refuses'); },
    done: () => {},
    problem: (msg, anchor) => problems.push([msg, anchor]),
  });
  failRig.sw.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(failRig.sw.getAttribute('aria-checked'), 'false');
  assert.equal(problems.length, 1);
  assert.equal(problems[0][0], 'Main AI refuses');
  assert.equal(problems[0][1], failRig.sw);
  stopFail();
});
