// App v5 (UI3 Settings slice B1): the Safety panel as markup. Pure: state in, markup out. What this proves: the CURRENT state comes first, each
// control carries its exact scope in one sentence, a phone sees Release and Resume as unavailable with the reason written next to them, the
// confirm has Cancel first, every control has a name the page can find, and nothing carries a style attribute (the CSP blocks it).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { safetyView } from '../public/v5/features/settings/safety.view.js';
import { readOps } from '../public/v5/features/settings/safety.model.js';
import { safety as S } from '../public/v5/strings/en.safety.js';

const ops = (over = {}) => readOps({
  ops: { emergencyStop: over.stopped === true, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...over.paused } },
  worker: over.worker ?? { running: true, current: null, health: { ok: true } },
});
const ready = (over = {}, state = {}) => Object.freeze({ phase: 'ready', ops: ops(over), busy: null, confirm: null, message: null, ...state });
const draw = (state, phone = false) => String(safetyView(state, { phone }));
const tag = (out, attr) => out.match(new RegExp(`<button[^>]*${attr}[^>]*>`))?.[0] ?? null;

test('reading and failed states: a short line, and a Try again button only when it failed (the stop is covered in its own tests below)', () => {
  assert.match(draw({ phase: 'loading', ops: null, busy: null, confirm: null, message: null }), new RegExp(S.loading.slice(0, 20)));
  assert.doesNotMatch(draw({ phase: 'loading', ops: null }), /data-saf="retry"/);
  const failed = draw({ phase: 'failed', ops: null, busy: null, confirm: null, message: { tone: 'error', kind: 'readFailed', text: S.readFailed, retry: true } });
  assert.match(failed, /role="alert"/);
  assert.ok(failed.includes(S.readFailed));
  assert.match(failed, /data-saf="retry"[^>]*>Try again</);
  assert.doesNotMatch(failed, /role="switch"|data-saf="pause"/, 'no pause switch while the state is unknown');
});

const unknown = (over = {}) => Object.freeze({ phase: 'failed', ops: null, busy: null, confirm: null, message: { tone: 'error', kind: 'readFailed', text: S.readFailed, retry: true, reload: false }, ...over });

test('while the state is unknown (unreadable or still being read) the stop is offered and nothing else: no Release, no pause switch, no "Not stopped"', () => {
  for (const state of [unknown(), { phase: 'loading', ops: null, busy: null, confirm: null, message: null }]) {
    const out = draw(state);
    const stop = tag(out, 'data-saf="stop"');
    assert.ok(stop, 'the Stop button is there');
    assert.match(out, new RegExp(`data-saf="stop"[^>]*>${S.estop.stopButton}<`));
    assert.doesNotMatch(stop, /aria-disabled/, 'it can be pressed');
    assert.ok(out.includes(S.estop.scopeUnknown), 'the page says why only the stop is offered');
    assert.ok(out.includes(S.estop.scopeOff), 'and what it does, in one sentence');
    assert.doesNotMatch(out, /role="switch"|data-saf="pause"|data-key=/, 'no pause or resume control');
    assert.ok(!out.includes(S.estop.releaseButton) && !out.includes(S.estop.releaseConfirm), 'no Release');
    assert.ok(!out.includes(S.summary.running) && !out.includes(S.estop.on), 'it does not claim "Stopped" or "Not stopped" while it does not know');
    assert.ok(!out.includes(S.pauses.title) && !out.includes(S.worker.idle), 'no pause card and no worker line');
  }
  assert.match(draw(unknown()), /data-saf="retry"/, 'Try again stays');
  assert.doesNotMatch(draw({ phase: 'loading', ops: null }), /data-saf="retry"/);
});

test('the stop confirm in an unknown state: Cancel first, a stop (never a release), busy and phone as in the known state', () => {
  const out = draw(unknown({ confirm: { kind: 'stop' } }));
  assert.match(out, /role="alertdialog"/);
  assert.ok(out.indexOf('data-saf="cancel"') < out.indexOf('data-saf="confirm"'), 'Cancel comes first');
  assert.ok(out.includes(S.estop.stopTitle));
  assert.doesNotMatch(draw(unknown({ confirm: { kind: 'release' } })), /alertdialog|Release/, 'a release confirm is never drawn without the state');
  assert.match(tag(draw(unknown({ busy: 'stop' })), 'data-saf="stop"'), /aria-busy="true"/);
  const phone = draw(unknown(), true);
  assert.doesNotMatch(tag(phone, 'data-saf="stop"'), /aria-disabled/, 'a phone can stop');
  assert.doesNotMatch(phone, new RegExp(S.onlyLaptop));
});

test('a stale page is offered Reload page and no Try again, in an unknown state and in a known one', () => {
  const stale = { tone: 'error', kind: 'stale', text: S.errors.stale, retry: false, reload: true };
  for (const out of [draw(unknown({ message: stale })), draw(ready({}, { message: stale }))]) {
    assert.match(out, /data-saf="reload"[^>]*>Reload page</);
    assert.doesNotMatch(out, /data-saf="retry"|Try again/);
    assert.ok(out.includes(S.errors.stale));
  }
});

test('the current state comes first: the summary and the stop state are written before any button', () => {
  const out = draw(ready({ stopped: true, paused: { scheduler: true } }));
  const firstButton = out.indexOf('<button');
  assert.ok(out.indexOf(S.summary.stopped) >= 0 && out.indexOf(S.summary.stopped) < firstButton);
  assert.ok(out.indexOf(S.estop.on) >= 0 && out.indexOf(S.estop.on) < firstButton, 'Stopped is written before the button');
  assert.match(draw(ready()), new RegExp(S.summary.running.replace('.', '\\.')));
  assert.doesNotMatch(draw(ready()), /set-stamp/, 'nothing stopped is said once, in the line on top');
});

test('every control says its exact scope in one plain sentence', () => {
  const out = draw(ready());
  assert.ok(out.includes(S.estop.scopeOff));
  for (const key of ['worker', 'scheduler', 'paidGeneration', 'publishing']) {
    assert.ok(out.includes(S.pauses.names[key]), `${key} has a name`);
    assert.ok(out.includes(S.pauses.scope[key]), `${key} has its scope`);
  }
  assert.ok(draw(ready({ stopped: true })).includes(S.estop.scopeOn), 'while stopped the sentence says what is stopped and how to carry on');
});

test('the four pause switches are real switches: on = running, off = paused, named, and tied to their scope', () => {
  const out = draw(ready({ paused: { scheduler: true } }));
  const switches = [...out.matchAll(/<button[^>]*role="switch"[^>]*>/g)].map((m) => m[0]);
  assert.equal(switches.length, 4);
  const by = Object.fromEntries(switches.map((s) => [s.match(/data-key="(\w+)"/)[1], s]));
  assert.deepEqual(Object.keys(by).sort(), ['paidGeneration', 'publishing', 'scheduler', 'worker']);
  assert.match(by.worker, /aria-checked="true"/);
  assert.match(by.scheduler, /aria-checked="false"/);
  for (const [key, s] of Object.entries(by)) {
    assert.match(s, /data-saf="pause"/);
    assert.match(s, new RegExp(`aria-labelledby="saf-${key}-l"`));
    assert.match(s, new RegExp(`aria-describedby="[^"]*saf-${key}-h`));
    assert.ok(out.includes(`id="saf-${key}-l"`) && out.includes(`id="saf-${key}-h"`));
  }
});

test('the stop button says Stop while running and Release while stopped, and is tied to its scope sentence', () => {
  const run = tag(draw(ready()), 'data-saf="stop"');
  assert.ok(run && /aria-describedby="[^"]*saf-stop-scope/.test(run));
  assert.ok(draw(ready()).includes(`>${S.estop.stopButton}<`));
  assert.ok(draw(ready({ stopped: true })).includes(`>${S.estop.releaseButton}<`));
});

test('a phone: Stop and Pause are open; Release and Resume are unavailable with "Only on the laptop" written beside them', () => {
  const open = draw(ready({ paused: { scheduler: true } }), true);
  assert.doesNotMatch(tag(open, 'data-saf="stop"'), /aria-disabled/, 'a phone may stop');
  assert.doesNotMatch(tag(open, 'data-key="worker"'), /aria-disabled/, 'a phone may pause a running part');
  const resume = tag(open, 'data-key="scheduler"');
  assert.match(resume, /aria-disabled="true"/);
  assert.match(resume, /aria-describedby="[^"]*saf-scheduler-why/);
  assert.match(open, /id="saf-scheduler-why"[^>]*>Only on the laptop</);
  assert.ok(open.includes(S.phoneLine));
  const stopped = draw(ready({ stopped: true }), true);
  const release = tag(stopped, 'data-saf="stop"');
  assert.match(release, /aria-disabled="true"/);
  assert.match(release, /aria-describedby="[^"]*saf-stop-why/);
  assert.match(stopped, /id="saf-stop-why"[^>]*>Only on the laptop</);
  assert.doesNotMatch(draw(ready({ stopped: true, paused: { scheduler: true } }), false), /Only on the laptop|aria-disabled/, 'on the laptop nothing is locked');
});

test('the confirm: Cancel comes first, the words say what happens, and a stop is styled as a danger', () => {
  const stop = draw(ready({}, { confirm: { kind: 'stop' } }));
  assert.match(stop, /role="alertdialog"[^>]*aria-labelledby="saf-cf-t"[^>]*aria-describedby="saf-cf-d"/);
  assert.ok(stop.includes(S.estop.stopTitle) && stop.includes(S.estop.stopBody));
  assert.ok(stop.indexOf('data-saf="cancel"') > 0 && stop.indexOf('data-saf="cancel"') < stop.indexOf('data-saf="confirm"'), 'Cancel is first in the order');
  assert.match(stop, /data-saf="confirm"[^>]*>Stop all posting</);
  assert.match(stop, /data-saf-confirm="stop"/);
  const release = draw(ready({ stopped: true }, { confirm: { kind: 'release' } }));
  assert.ok(release.includes(S.estop.releaseTitle) && release.includes(S.estop.releaseBody), 'the impact of a release is said before it');
  assert.match(release, /data-saf="confirm"[^>]*>Release the stop</);
  assert.doesNotMatch(draw(ready()), /alertdialog|data-saf="cancel"/, 'no confirm until something asks for it');
});

test('while a request runs every control is unavailable and the one pressed says it is busy; no second press can be taken', () => {
  const out = draw(ready({}, { busy: 'scheduler' }));
  for (const m of out.matchAll(/<button[^>]*data-saf="(?:stop|pause)"[^>]*>/g)) assert.match(m[0], /aria-disabled="true"/);
  assert.match(tag(out, 'data-key="scheduler"'), /aria-busy="true"/);
  assert.doesNotMatch(tag(out, 'data-key="worker"'), /aria-busy/);
  const stopBusy = draw(ready({}, { busy: 'stop' }));
  assert.match(tag(stopBusy, 'data-saf="stop"'), /aria-busy="true"/);
});

test('the message: an error is an alert with its tone and a Try again only when trying again can help; a success is a quiet status', () => {
  const bad = draw(ready({}, { message: { tone: 'error', kind: 'other', text: S.errors.other, retry: true } }));
  assert.match(bad, /<p[^>]*id="saf-msg"[^>]*role="alert"[^>]*data-tone="error"|<p[^>]*id="saf-msg"[^>]*data-tone="error"[^>]*role="alert"/);
  assert.ok(bad.includes(S.errors.other));
  assert.match(bad, /data-saf="retry"/);
  const phone = draw(ready({ stopped: true }, { message: { tone: 'error', kind: 'laptop', text: S.errors.laptop, retry: false } }), true);
  assert.ok(phone.includes(S.errors.laptop));
  assert.doesNotMatch(phone, /data-saf="retry"/);
  const ok = draw(ready({}, { message: { tone: 'ok', kind: 'stop', text: S.said.stopped, retry: false } }));
  assert.match(ok, /id="saf-msg"[^>]*role="status"|role="status"[^>]*id="saf-msg"/);
  assert.doesNotMatch(draw(ready()), /id="saf-msg"/, 'no empty message line');
});

test('the worker line is shown in its own card', () => {
  assert.ok(draw(ready()).includes(S.worker.idle));
  assert.ok(draw(ready({ paused: { worker: true } })).includes(S.worker.paused));
  assert.ok(draw(ready({ worker: { running: true, current: { type: 'publish.post' } } })).includes('Working on a post now.'));
});

test('the markup has no style attribute, no inline handler and nothing from the app\'s own raw words', () => {
  for (const state of [ready(), ready({ stopped: true }, { confirm: { kind: 'release' } }), ready({}, { busy: 'stop' })]) {
    const out = draw(state, true);
    assert.doesNotMatch(out, /\sstyle=|\son[a-z]+=|<script|<style/i);
    assert.doesNotMatch(out, /csrf|app\.db|[A-Za-z]:\\/i);
  }
  assert.doesNotMatch(draw({ phase: 'failed', ops: null, message: { tone: 'error', kind: 'x', text: '<img src=x onerror=1>', retry: true } }), /<img/);
});

test('the Try again, Reload page and Stop buttons of the unknown state and of the message line are at least 44 px high (a rule in the stylesheet)', () => {
  const css = fs.readFileSync(new URL('../public/v5/css/settings.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].split(',').map((s) => s.trim().replace(/^\/\*[\s\S]*?\*\/\s*/, '')), body: m[2] }));
  for (const selector of ['.saf-msg .btn', '.saf-state .btn', '.saf-act .btn']) {
    assert.ok(rules.some((r) => r.selectors.includes(selector) && /min-height:\s*44px/.test(r.body)), `${selector} is 44 px high`);
  }
});
