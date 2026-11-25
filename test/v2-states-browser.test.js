// v2 state coverage in a real browser (Edge/Chrome through v2-shell-browser-util.mjs, the real server on a throw-away data folder):
//  - a save the server refuses: the typed value stays, the Save bar stays, the reason is next to the Save button and is said through the
//    role=alert region; Save pressed again works;
//  - a save that never answers: the shared 30 s limit fires (the page's clock is sped up here, not the code), the specific sentence is shown and
//    said through role=alert, the typed value and the Save bar stay, and Save pressed again works (the retry);
//  - a failed "Start your own video": the sheet stays open with the typed title, and the reason is said through role=alert;
//  - a page still loading says "Loading…" once through the polite role=status region.
// The page's fetch is wrapped from the test (the app code is the real one); every test puts the page back before it ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootShell, shellSkip } from './v2-shell-browser-util.mjs';
import { STRINGS } from '../public/v2/strings/en.js';

const skip = shellSkip;
let shell = null;
const need = async (t) => {
  if (skip) { t.skip(skip); return null; }
  shell ??= await bootShell();
  return shell;
};
test.after(async () => { if (shell) await shell.close(); });

// Wraps window.fetch: __mode 'refuse' answers the matching write with a refusal, 'hang' never answers (but honours the abort signal), 'pass' is the real thing.
const FETCH_WRAP = (matchSource) => `(() => {
  window.__realFetch ??= window.fetch.bind(window);
  window.__mode = 'refuse';
  window.__hits = 0;
  window.fetch = (url, opts = {}) => {
    const hit = (${matchSource})(String(url), opts);
    if (!hit) return window.__realFetch(url, opts);
    window.__hits += 1;
    if (window.__mode === 'refuse') return Promise.resolve(new Response(JSON.stringify({ ok: false, error: { code: 'invalid', message: 'The server said no.' } }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
    if (window.__mode === 'hang') return new Promise((_, reject) => opts.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    return window.__realFetch(url, opts);
  };
})()`;
const FAST_CLOCK = `(() => {
  window.__realSetTimeout ??= window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...rest) => window.__realSetTimeout(fn, ms === 30000 || ms === 15000 ? 120 : ms, ...rest);
})()`;
const RESTORE = `(() => {
  if (window.__realFetch) window.fetch = window.__realFetch;
  if (window.__realSetTimeout) window.setTimeout = window.__realSetTimeout;
})()`;
const SETTINGS_PUT = "(url, o) => (o.method || 'GET') === 'PUT' && url.startsWith('/api/settings')";

async function typeIntoBrandName(s, suffix) {
  await s.open('#/settings/brand?tab=creator');
  await s.wait('document.getElementById("pps-brand-name") !== null');
  const original = await s.evalJs('document.getElementById("pps-brand-name").value');
  await s.evalJs('document.getElementById("pps-brand-name").focus(); document.getElementById("pps-brand-name").select()');
  await s.type(`${original}${suffix}`);
  await s.wait('document.querySelector("#view .savebar") !== null');
  return { original, typed: `${original}${suffix}` };
}

const alertText = 'document.getElementById("alert-region").textContent';
const FAILED = /^Settings were not saved\. /;

test('browser: a refused save keeps the typed value and the Save bar, shows the reason next to Save and says it through role=alert', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  const { original, typed } = await typeIntoBrandName(s, ' 2');
  await s.evalJs(FETCH_WRAP(SETTINGS_PUT));
  try {
    assert.equal(await s.evalJs('document.getElementById("alert-region").getAttribute("role")'), 'alert');
    await s.press('s', { ctrl: true });
    await s.wait('window.__hits >= 1 && document.getElementById("pps-status").textContent.length > 0');
    const status = await s.evalJs('document.getElementById("pps-status").textContent');
    assert.match(status, FAILED);
    assert.match(status, /The server said no\./, 'the server\'s own plain sentence');
    assert.match(status, /Your changes are still here\.$/);
    assert.equal(await s.evalJs('document.getElementById("pps-brand-name").value'), typed, 'the typed value is still in the field');
    assert.equal(await s.evalJs('document.querySelector("#view .savebar [data-action=save]") !== null'), true, 'the Save button is still there');
    assert.equal(await s.evalJs('document.getElementById("pps-status").parentElement.contains(document.querySelector("#view .savebar"))'), true, 'the reason sits in the same bar as Save');
    await s.wait(`${alertText} === document.getElementById("pps-status").textContent`);
    assert.equal(await s.evalJs('document.getElementById("pps-status").hidden'), false);
    // the retry: the same Save, answered this time, saves what was typed
    await s.evalJs('window.__mode = "pass"');
    await s.press('s', { ctrl: true });
    await s.wait('document.querySelector("#view .savebar") === null');
    assert.equal(await s.evalJs('document.getElementById("pps-status").textContent'), 'Saved 1 change.');
  } finally {
    await s.evalJs(RESTORE);
    // leave the data as it was found
    await s.evalJs('document.getElementById("pps-brand-name").focus(); document.getElementById("pps-brand-name").select()').catch(() => {});
    await s.type(original).catch(() => {});
    await s.press('s', { ctrl: true }).catch(() => {});
    await s.wait('document.querySelector("#view .savebar") === null', 8000).catch(() => {});
  }
});

test('browser: a save that never answers hits the shared limit, says it plainly with role=alert, keeps the typed value, and Save again works', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  const { original, typed } = await typeIntoBrandName(s, ' 3');
  await s.evalJs(FETCH_WRAP(SETTINGS_PUT));
  await s.evalJs(FAST_CLOCK);
  try {
    await s.evalJs('window.__mode = "hang"');
    await s.press('s', { ctrl: true });
    await s.wait('document.getElementById("pps-status").textContent.length > 0', 10_000);
    const status = await s.evalJs('document.getElementById("pps-status").textContent');
    assert.match(status, FAILED);
    assert.ok(status.includes(STRINGS.errors.timeout), `the specific timeout sentence is shown: ${status}`);
    assert.doesNotMatch(status, /abort|fetch|exception/i, 'no raw browser text');
    await s.wait(`${alertText}.includes(${JSON.stringify(STRINGS.errors.timeout)})`);
    assert.equal(await s.evalJs('document.getElementById("pps-brand-name").value'), typed);
    assert.equal(await s.evalJs('document.querySelector("#view .savebar [data-action=save]") !== null'), true);
    assert.match(await s.evalJs('document.querySelector("#view .savebar").textContent'), /1 unsaved change/);
    // retry: nothing hangs now
    await s.evalJs('window.__mode = "pass"');
    await s.press('s', { ctrl: true });
    await s.wait('document.querySelector("#view .savebar") === null');
    assert.equal(await s.evalJs('document.getElementById("pps-status").textContent'), 'Saved 1 change.');
  } finally {
    await s.evalJs(RESTORE);
    await s.evalJs('document.getElementById("pps-brand-name").focus(); document.getElementById("pps-brand-name").select()').catch(() => {});
    await s.type(original).catch(() => {});
    await s.press('s', { ctrl: true }).catch(() => {});
    await s.wait('document.querySelector("#view .savebar") === null', 8000).catch(() => {});
  }
});

test('browser: a failed "Start your own video" keeps the sheet open with the typed title and says why through role=alert', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/ideas');
  await s.wait('document.querySelector("#view [data-action=own]") !== null');
  await s.evalJs(FETCH_WRAP("(url, o) => (o.method || 'GET') === 'POST' && url.startsWith('/api/topics')"));
  try {
    await s.evalJs('document.querySelector("#view [data-action=own]").click()');
    await s.wait('document.getElementById("own-title") !== null');
    await s.evalJs('document.getElementById("own-title").focus()');
    await s.type('A video about one useful trick');
    await s.press('Enter');
    await s.wait('window.__hits >= 1 && document.querySelector("#own-title-err, #own-title ~ .err, .err") !== null');
    assert.equal(await s.evalJs('document.getElementById("own-title").value'), 'A video about one useful trick', 'the typed title is still in the field');
    assert.equal(await s.evalJs('document.querySelector("dialog[open]") !== null'), true, 'the sheet stays open');
    await s.wait(`${alertText}.startsWith("Could not start the video: ")`);
    assert.match(await s.evalJs(alertText), /The server said no\./);
  } finally {
    await s.evalJs(RESTORE);
  }
});

test('browser: a page whose load never answers shows the timeout sentence with Try again, says it through role=alert, and Try again loads it', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/today');
  await s.wait('document.querySelector("#view .tday-stack, #view .errbox") !== null');
  await s.evalJs(FETCH_WRAP("(url, o) => url.startsWith('/api/analytics') && (o.method || 'GET') === 'GET'"));
  await s.evalJs(FAST_CLOCK);
  try {
    await s.evalJs('window.__mode = "hang"; location.hash = "#/stats"');
    await s.wait('document.querySelector("#view .errbox-what") !== null', 12_000);
    assert.equal(await s.evalJs('document.querySelector("#view .errbox-what").textContent'), STRINGS.errors.timeout);
    assert.equal(await s.evalJs('document.querySelector("#view .errbox [data-action=retry]") !== null'), true, 'Try again is offered');
    await s.wait(`${alertText} === ${JSON.stringify(STRINGS.errors.timeout)}`);
    await s.evalJs(RESTORE);
    await s.evalJs('document.querySelector("#view .errbox [data-action=retry]").click()');
    await s.wait('document.querySelector("#view .errbox") === null && document.querySelector("#view .sk-wrap") === null', 12_000);
    assert.equal(await s.evalJs('document.querySelector("#view h1") !== null'), true);
  } finally {
    await s.evalJs(RESTORE);
  }
});

test('browser: a page that is still loading says "Loading…" once through the polite role=status region', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/today');
  await s.wait('document.querySelector("#view .tday-stack, #view .errbox") !== null');
  assert.equal(await s.evalJs('document.getElementById("announce-polite").getAttribute("role")'), 'status');
  await s.evalJs(FETCH_WRAP("(url, o) => url.startsWith('/api/') && (o.method || 'GET') === 'GET'"));
  try {
    await s.evalJs('window.__mode = "hang"; window.__realSetTimeout ??= window.setTimeout.bind(window); location.hash = "#/stats"');
    await s.wait('document.getElementById("announce-polite").textContent === "Loading…"', 12_000);
  } finally {
    await s.evalJs(RESTORE);
  }
});
