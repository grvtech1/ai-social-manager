// App v5 (UI3 Settings B3 fix round, LOW-5): the address of the AI on this PC (ai.local.baseUrl) is one of the settings the app only lets the laptop's
// own file change (the server's local-only list, src/core/local-tools.js): every edit over the web is refused. So it is drawn as words with one plain
// note, never as a box, and it can never be in a Save patch. It is still one of the 32 AI definitions and still reachable by its deep link.
// (The older AI screen draws it as a box too, and meets the same refusal; this look does not copy that.) No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CARDS, GROUPS, defOf, fieldHref, resolveTarget, openModel } from '../public/v5/features/settings/settings.model.js';
import { AI_DEFS } from '../public/v5/features/settings/ai.model.js';
import { controlView, pageView, idFor } from '../public/v5/features/settings/settings.view.js';
import { ai as A } from '../public/v5/strings/en.ai.js';
import { LOCAL_ONLY_SETTINGS } from '../src/core/local-tools.js';

const HOSTILE = '"><img src=x onerror=alert(1)>';
const PATH = 'ai.local.baseUrl';
const NOTE = 'This is set on the laptop, in a file. It cannot be changed here.';
const localOnly = new Set(LOCAL_ONLY_SETTINGS.map((segments) => segments.join('.')));

test('the AI group still has its 32 definitions and this one is among them, marked as file-only because the server lists it as local-only', () => {
  assert.equal(AI_DEFS.length, 32);
  assert.ok(localOnly.has(PATH), 'the server lists it as local-only');
  assert.ok(AI_DEFS.some((d) => d.path === PATH));
  assert.equal(defOf(PATH)?.fileOnly, true);
  assert.deepEqual(AI_DEFS.filter((d) => d.fileOnly).map((d) => d.path), [PATH], 'no other AI definition is marked');
  // Every definition the screen draws, in any group, that the server lists as local-only is marked (so no box is drawn for a setting every edit of which is refused).
  const drawnLocal = CARDS.flatMap((c) => c.defs).filter((d) => localOnly.has(d.path));
  assert.deepEqual(drawnLocal.map((d) => d.path), [PATH]);
  assert.ok(drawnLocal.every((d) => d.fileOnly === true));
  assert.equal(CARDS.flatMap((c) => c.defs).filter((d) => d.fileOnly).length, 1, 'only the local-only one is marked, in any group');
});

test('it is still reachable by its deep link and still in the AI group', () => {
  assert.equal(fieldHref(PATH), `#/settings/ai?field=${encodeURIComponent(PATH)}`);
  assert.deepEqual(resolveTarget([], { field: PATH }), { group: 'ai', field: PATH });
  assert.ok(GROUPS.find((g) => g.id === 'ai').cards.some((c) => c.defs.some((d) => d.path === PATH)));
});

test('it is drawn as words with the plain note: no box, no length limit, no control of any kind, the value escaped', () => {
  const markup = String(controlView(defOf(PATH), 'http://127.0.0.1:11434'));
  assert.doesNotMatch(markup, /<(input|textarea|select|button)\b/);
  assert.match(markup, /class="set-ro"/);
  assert.doesNotMatch(markup, /class="set-ctl"/);
  assert.match(markup, /Address of the AI on this PC \(Ollama\)/);
  assert.ok(markup.includes('http://127.0.0.1:11434'));
  assert.ok(markup.includes(NOTE));
  assert.equal(A.fileOnly, NOTE);
  const hostile = String(controlView(defOf(PATH), HOSTILE));
  assert.doesNotMatch(hostile, /<img/);
  assert.ok(hostile.includes('&lt;img') || hostile.includes('&gt;'), 'escaped');
  assert.match(String(controlView(defOf(PATH), undefined)), /—/, 'an unset address reads as a dash, not as "undefined"');
  assert.doesNotMatch(String(controlView(defOf(PATH), undefined)), /undefined|null/);
});

test('on the page, a laptop and a phone both get words for it; every other AI text box is still a box on a laptop', () => {
  const data = { settings: { ai: { local: { baseUrl: 'http://127.0.0.1:11434', threads: 2 }, openaiCompatible: { baseUrl: 'https://api.example.test/v1' } } }, memory: {} };
  for (const hostname of ['localhost', 'phone.example.test']) {
    const model = openModel({ data, hostname });
    const html = String(pageView(model, { current: 'ai' }));
    assert.doesNotMatch(html, new RegExp(`id="${idFor(PATH)}"`), `${hostname}: no box with this field's id`);
    assert.ok(html.includes(NOTE), hostname);
    assert.ok(html.includes('http://127.0.0.1:11434'), hostname);
  }
  const laptop = String(pageView(openModel({ data, hostname: 'localhost' }), { current: 'ai' }));
  assert.match(laptop, new RegExp(`<input[^>]*id="${idFor('ai.openaiCompatible.baseUrl')}"`), 'the other address is still a box (it can be changed here)');
  assert.match(laptop, new RegExp(`<input[^>]*id="${idFor('ai.local.threads')}"`));
});
