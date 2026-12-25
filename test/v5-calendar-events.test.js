// App v5 Calendar: the page's listeners sit on the shared #view, which outlives the page. Leaving removes them, so a second visit never doubles a press.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { listen } from '../public/v5/features/calendar/calendar.events.js';

/** One visit: listens on the shared view and counts what its handlers get. Leaving aborts. */
function visit(view, log, name) {
  const control = new AbortController();
  let alive = true;
  listen(view, { click: () => log.push(`${name}:click`), submit: () => log.push(`${name}:submit`), keydown: () => log.push(`${name}:key`), input: () => log.push(`${name}:input`) }, { signal: control.signal, alive: () => alive });
  return { leave() { alive = false; control.abort(); }, stop() { alive = false; } };
}
const fire = (view, type) => view.dispatchEvent(new Event(type));

test('mount, leave, mount again: one press is one request', () => {
  const view = new EventTarget();
  const log = [];
  const first = visit(view, log, 'one');
  first.leave();
  visit(view, log, 'two');
  for (const type of ['click', 'submit', 'keydown', 'input']) fire(view, type);
  assert.deepEqual(log, ['two:click', 'two:submit', 'two:key', 'two:input']);
});

test('a handler that is already queued when the page is left does nothing', () => {
  const view = new EventTarget();
  const log = [];
  const v = visit(view, log, 'one');
  v.stop(); // alive is false before the abort reaches the listener
  fire(view, 'click');
  assert.deepEqual(log, []);
});

test('the route registers every listener of the shared view through listen() with an AbortController, and aborts it on leave', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/calendar/calendar.route.js', import.meta.url), 'utf8');
  assert.match(src, /new AbortController\(\)/);
  assert.match(src, /listen\(view, \{/);
  assert.match(src, /control\.abort\(\)/);
  assert.doesNotMatch(src, /view\.addEventListener\(/);
  assert.match(src, /window\.addEventListener\('hashchange', followAddress, \{ signal/);
});

test('the route asks before an unsaved edit is lost: on a week or day change, on another plan\'s button and on leaving the page; and a refresh that fails never throws', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/calendar/calendar.route.js', import.meta.url), 'utf8');
  assert.match(src, /async function goTo\([^)]*\) \{\n    if \(!\(await mayLeave\(\)\)/);
  assert.match(src, /async function openDay\([^)]*\) \{\n    if \(!\(await mayLeave\(\)\)/);
  assert.match(src, /guardUnsaved\(\{ register: leaveGuard\.set/);
  assert.match(src, /ui\.editing !== id && !\(await mayLeave\(\)\)/);
  assert.match(src, /async function reload\(\) \{\n    try \{/);
  assert.match(src, /unguard\(\);/);
});
