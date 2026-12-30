// R5 P5a: the Suggest edits panel in a real browser at 390 and 1440 px, on a stand-in server (fixture answers, no app server,
// no network, no AI). The panel shows only when the server says the feature is on; nothing in it can render, version, approve
// or publish: the only requests it may make are the four proposal routes.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-suggest-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { EDITOR_SUGGEST as S } from '../public/js/strings.js';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { afterCommands, baseContext, baseProject } from './edit-diff-helpers.js';
import { READS, boot, closeAfter, skip, cutDiff, capDiff, ready, error, sleep } from './editor-suggest-browser-helpers.js';

closeAfter(test.after);

const ROUTES = /\/api\/content\/c1\/editor\/(proposal|propose|proposal\/accept|proposal\/skip)$/;

const text = (sel) => `(document.querySelector('${sel}')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;
const calls = (t) => t.evalJs('window.__calls');
const posts = async (t) => (await calls(t)).filter((c) => c.method === 'POST');

async function boot1(opts) {
  const t = await boot();
  await t.open(opts);
  return t;
}

test('flag off: nothing is drawn, no dead button, and no further calls', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { enabled: false } });
  await t.waitFor('window.__calls.length >= 1');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await t.evalJs('document.getElementById("host").hidden'), true);
  assert.equal(await t.evalJs('document.getElementById("host").innerHTML.trim()'), '');
  assert.equal(await t.evalJs('document.querySelectorAll("button, textarea").length'), 0);
  assert.deepEqual((await calls(t)).map((c) => `${c.method} ${c.url.split('/editor/')[1]}`), ['GET proposal'], 'one probe, then silence');
});

test('no proposal yet: a labelled region with the request box, the free label and one Ask button', { skip }, async () => {
  const t = await boot1({ width: 1440 });
  await t.waitFor('!document.getElementById("host").hidden');
  assert.equal(await t.evalJs('document.getElementById("host").tagName'), 'SECTION');
  assert.equal(await t.evalJs('document.getElementById(document.getElementById("host").getAttribute("aria-labelledby")).textContent'), S.heading);
  assert.equal(await t.evalJs('document.querySelector("label[for=" + JSON.stringify(document.querySelector("[data-sg-request]").id) + "]").textContent.trim()'), S.requestLabel);
  assert.equal(await t.evalJs('document.querySelector("[data-sg-request]").maxLength'), 400);
  assert.match(await t.evalJs(text('[data-sg-form]')), new RegExp(S.freeLabel));
  assert.equal(await t.evalJs(text('[data-sg-ask]')), S.askBtn);
  assert.equal(await t.evalJs('document.querySelectorAll("[data-sg-card]").length'), 0);
  assert.equal(await t.evalJs('document.querySelector("[data-sg-status]").getAttribute("role")'), 'status');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-alert]").getAttribute("role")'), 'alert');
});

test('asking: too short is refused in the box, nothing is sent', { skip }, async () => {
  const t = await boot1({ width: 1440 });
  await t.waitFor('!document.getElementById("host").hidden');
  await t.evalJs('document.querySelector("[data-sg-request]").value = "ab"; document.querySelector("[data-sg-ask]").click()');
  await t.waitFor('document.querySelector("[data-sg-alert]").textContent.length > 0');
  assert.equal(await t.evalJs(text('[data-sg-alert]')), S.requestShort);
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-request]")'), true, 'focus goes back to the box');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-request]").getAttribute("aria-invalid")'), 'true');
  assert.equal((await posts(t)).length, 0);
});

test('asking: sends the request once, says it is asking, then shows 3 cards, none ticked, focus on the first card', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { next: ready(), afterPolls: 2 } });
  await t.waitFor('!document.getElementById("host").hidden');
  await t.evalJs('document.querySelector("[data-sg-request]").value = "  cut the slips in point 2  "; document.querySelector("[data-sg-ask]").click()');
  await t.waitFor(`${text('[data-sg-status]')}.includes(${JSON.stringify(S.asking)})`);
  assert.deepEqual((await posts(t)).map((c) => [c.url.split('/editor/')[1], c.body]), [['propose', { request: 'cut the slips in point 2', attempt: 1, ...READS }]]);
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  assert.equal(await t.evalJs(text('[data-sg-status]')), '3 changes suggested, 2 skipped');
  assert.equal(await t.evalJs('[...document.querySelectorAll("[data-sg-pick]")].some((c) => c.checked)'), false, 'nothing is ticked by default');
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-card=\\"0\\"] [data-sg-pick]")'), true, 'focus is on the first card');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-use]").disabled'), true, 'Use selected waits for a tick');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-card=\\"0\\"] [data-sg-pick]").labels[0].textContent.includes("Cut")'), true, 'each box has a text label');
  assert.deepEqual((await calls(t)).filter((c) => !ROUTES.test(c.url)), [], 'only the proposal routes are ever called');
});

test('cards: reason, diff lines with the "about" marker, voice flag, Play old only where an old range exists, skipped reasons', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready() } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  const card0 = await t.evalJs(text('[data-sg-card="0"]'));
  assert.match(card0, /Why:.*The word matlab is said twice/);
  assert.match(card0, /Take time 0:12\.4 to 0:13\.1/);
  assert.match(card0, /about -0\.7 s/, 'new-clock numbers say "about"');
  assert.match(card0, /removed:\s*matlab/, 'removed words are named, not only coloured');
  assert.equal(await t.evalJs('!!document.querySelector("[data-sg-card=\\"0\\"] [data-sg-play]")'), true);
  assert.equal(await t.evalJs('!!document.querySelector("[data-sg-card=\\"2\\"] [data-sg-play]")'), false, 'no old range, no Play old');
  const card1 = await t.evalJs(text('[data-sg-card="1"]'));
  assert.match(card1, /Check against voice/);
  assert.match(card1, /removed:\s*Gemni.*added:\s*Gemini/);
  assert.match(await t.evalJs(text('[data-sg-card="2"]')), /Pace becomes 1\.03x/, 'a card with no diff still says what it does');
  const skippedText = await t.evalJs(text('[data-sg-skipped]'));
  assert.match(skippedText, /Skipped/);
  assert.match(skippedText, /Layout.*Point 9 does not exist/);
  assert.match(skippedText, /Cuts the hook line/);
});

test('Play old: seeks the old render to the old range and stops at its end; no video, no button', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready() } });
  await t.waitFor('document.querySelectorAll("[data-sg-play]").length === 2');
  await t.evalJs('document.querySelector("[data-sg-card=\\"0\\"] [data-sg-play]").click()');
  assert.equal(await t.evalJs('window.__video.currentTime'), 9);
  assert.equal(await t.evalJs('window.__video.playing'), true);
  await t.evalJs('window.__video.currentTime = 9.8; window.__video.handlers.timeupdate?.()');
  assert.equal(await t.evalJs('window.__video.playing'), false, 'it stops at the end of the old range');
  assert.equal(await t.evalJs('Object.keys(window.__video.handlers).length'), 0, 'and lets go of the video');
  assert.deepEqual((await posts(t)), []);
  await t.open({ width: 1440, scenario: { view: ready() }, mountOptions: { noVideo: true } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-sg-play]").length'), 0);
});

test('Use selected: posts exactly the ticked numbers, says it is applied, tells the editor, focus returns to the box', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready() } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  await t.evalJs('document.querySelector("[data-sg-card=\\"2\\"] [data-sg-pick]").click(); document.querySelector("[data-sg-card=\\"0\\"] [data-sg-pick]").click()');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-use]").disabled'), false);
  assert.match(await t.evalJs(text('[data-sg-use]')), /Use selected \(2\)/);
  await t.evalJs('document.querySelector("[data-sg-use]").click()');
  await t.waitFor('window.__applied === 1');
  assert.deepEqual((await posts(t)).map((c) => [c.url.split('/editor/')[1], c.body]), [['proposal/accept', { proposalId: 'job_1', pick: [0, 2] }]]);
  assert.equal(await t.evalJs(text('[data-sg-status]')), S.appliedMessage);
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-request]")'), true);
  assert.equal(await t.evalJs('document.querySelectorAll("[data-sg-card]").length'), 0, 'the used suggestion is gone');
});

test('Skip all: posts the skip, says nothing changed, focus returns to the box', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready() } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  await t.evalJs('document.querySelector("[data-sg-skip]").click()');
  await t.waitFor(`${text('[data-sg-status]')} === ${JSON.stringify(S.skippedMessage)}`);
  assert.deepEqual((await posts(t)).map((c) => [c.url.split('/editor/')[1], c.body]), [['proposal/skip', { proposalId: 'job_1' }]]);
  assert.equal(await t.evalJs('window.__applied'), 0);
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-request]")'), true);
});

test('another request is being worked on: the page says so and shows none of his as sent; his words stay in the box', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: null } } });
  await t.waitFor('document.querySelector("[data-sg-ask]")');
  await t.evalJs(`window.__S.alreadyRunning = true; window.__S.view = { id: 'job_7', status: 'running', request: 'cut the slips', at: 'now' }; document.querySelector('[data-sg-request]').value = 'make it faster'; document.querySelector('[data-sg-ask]').click()`);
  await t.waitFor(`${text('[data-sg-status]')} === ${JSON.stringify(S.otherRuns)}`);
  await sleep(400); // and it still says so after the next looks
  assert.equal(await t.evalJs(text('[data-sg-status]')), S.otherRuns);
  assert.equal(await t.evalJs('document.querySelector("[data-sg-request]").value'), 'make it faster');
  await t.evalJs(`window.__S.view = ${JSON.stringify(ready())}`);
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  assert.equal((await posts(t)).length, 1);
});

test('stale: plain message and an Ask again button that asks with the same words (attempt 2)', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready({ state: 'stale' }) } });
  await t.waitFor('document.querySelector("[data-sg-again]")');
  assert.equal(await t.evalJs(text('[data-sg-status]')), S.staleMessage);
  assert.equal(await t.evalJs('document.querySelectorAll("[data-sg-card]").length'), 0);
  await t.evalJs('document.querySelector("[data-sg-again]").click()');
  await t.waitFor('window.__calls.some((c) => c.method === "POST")');
  assert.deepEqual((await posts(t)).map((c) => c.body), [{ request: 'cut the slips', attempt: 2, ...READS }]);
});

test('accepted and skipped proposals from an earlier visit say so and offer a new ask', { skip }, async () => {
  for (const [state, message] of [['accepted', S.usedMessage], ['skipped', S.usedMessage]]) {
    const t = await boot1({ width: 1440, scenario: { view: ready({ state }) } });
    await t.waitFor(`${text('[data-sg-status]')} === ${JSON.stringify(message)}`);
    assert.equal(await t.evalJs('document.querySelectorAll("[data-sg-card]").length'), 0, state);
    assert.equal(await t.evalJs('!!document.querySelector("[data-sg-ask]")'), true);
  }
});

test('failed job: a plain message in an alert and a Try again that asks again', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: 'job_9', status: 'failed', request: 'tighten it', at: 'x', error: 'The AI said no' } } });
  await t.waitFor('document.querySelector("[data-sg-retry]")');
  assert.match(await t.evalJs(text('[data-sg-alert]')), new RegExp(S.failedMessage));
  assert.equal(await t.evalJs('document.querySelector("[data-sg-alert]").getAttribute("role")'), 'alert');
  await t.evalJs('document.querySelector("[data-sg-retry]").click()');
  await t.waitFor('window.__calls.some((c) => c.method === "POST")');
  assert.deepEqual((await posts(t)).map((c) => c.body), [{ request: 'tighten it', attempt: 2, ...READS }]);
});

test('ask errors: rate limited, no AI, refused, AI failed, each its own plain message', { skip }, async () => {
  const cases = [
    [error(429, 'suggest_rate_limited'), S.errors.suggest_rate_limited], [error(412, 'suggest_no_ai'), S.errors.suggest_no_ai],
    [error(409, 'suggest_refused', 'Made in Stage/3D: change it there and import again'), 'Made in Stage/3D: change it there and import again'], [error(502, 'suggest_ai_failed'), S.errors.suggest_ai_failed],
  ];
  for (const [proposeError, expected] of cases) {
    const t = await boot1({ width: 1440, scenario: { proposeError } });
    await t.waitFor('!document.getElementById("host").hidden');
    await t.evalJs('document.querySelector("[data-sg-request]").value = "tighten the middle"; document.querySelector("[data-sg-ask]").click()');
    await t.waitFor('document.querySelector("[data-sg-alert]").textContent.length > 0');
    assert.equal(await t.evalJs(text('[data-sg-alert]')), expected);
    assert.equal(await t.evalJs('document.querySelector("[data-sg-request]").value'), 'tighten the middle', 'his words stay in the box');
  }
});

test('accept errors by code: the message is shown, nothing is applied, and a stale one turns into the stale state', { skip }, async () => {
  for (const [acceptError, expected] of [[error(409, 'suggest_used'), S.errors.suggest_used], [error(409, 'suggest_unreadable'), S.errors.suggest_unreadable], [error(409, 'suggest_not_ready'), S.errors.suggest_not_ready], [error(502, 'suggest_ai_failed'), S.errors.suggest_ai_failed]]) {
    const t = await boot1({ width: 1440, scenario: { view: ready(), acceptError } });
    await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
    await t.evalJs('document.querySelector("[data-sg-pick]").click(); document.querySelector("[data-sg-use]").click()');
    await t.waitFor('document.querySelector("[data-sg-alert]").textContent.length > 0');
    assert.equal(await t.evalJs(text('[data-sg-alert]')), expected, acceptError.error.code);
    assert.equal(await t.evalJs('window.__applied'), 0);
    assert.equal(await t.evalJs('!!document.querySelector("[data-sg-ask]") && !document.querySelector("[data-sg-ask]").disabled'), true, 'he can still act');
  }
  const t = await boot1({ width: 1440, scenario: { view: ready(), acceptError: error(409, 'suggest_stale') } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  await t.evalJs('document.querySelector("[data-sg-pick]").click(); window.__S.view = { ...window.__S.view, state: "stale" }; document.querySelector("[data-sg-use]").click()');
  await t.waitFor('document.querySelector("[data-sg-again]")');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-sg-card]").length'), 0);
  assert.equal(await t.evalJs(text('[data-sg-alert]')), S.errors.suggest_stale);
});

test('"no longer fits": the reason sits on the card, the ticks stay, nothing is applied', { skip }, async () => {
  const acceptError = error(409, 'suggest_no_longer_fits', 'x', { items: [{ index: 1, reason: 'Caption 5 does not exist any more' }, { index: null, reason: 'Something else' }] });
  const t = await boot1({ width: 1440, scenario: { view: ready(), acceptError } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  await t.evalJs('document.querySelector("[data-sg-card=\\"1\\"] [data-sg-pick]").click(); document.querySelector("[data-sg-card=\\"2\\"] [data-sg-pick]").click(); document.querySelector("[data-sg-use]").click()');
  await t.waitFor('document.querySelector("[data-sg-card=\\"1\\"] [data-sg-fit]")');
  assert.match(await t.evalJs(text('[data-sg-card="1"] [data-sg-fit]')), /No longer fits:.*Caption 5 does not exist any more/);
  assert.equal(await t.evalJs(text('[data-sg-alert]')), S.errors.suggest_no_longer_fits);
  assert.equal(await t.evalJs('document.querySelector("[data-sg-card=\\"1\\"] [data-sg-pick]").checked && document.querySelector("[data-sg-card=\\"2\\"] [data-sg-pick]").checked'), true, 'the ticks stay');
  assert.equal(await t.evalJs('window.__applied'), 0);
});

test('taking longer than usual: after the wait the status says so, and it keeps polling', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: 'job_3', status: 'running', request: 'x y z', at: 'now' } } });
  await t.waitFor(`${text('[data-sg-status]')}.includes(${JSON.stringify(S.asking)})`);
  await t.waitFor(`${text('[data-sg-status]')}.includes(${JSON.stringify(S.slow)})`, 4000);
  const before = (await calls(t)).length;
  await new Promise((r) => setTimeout(r, 400));
  assert.ok((await calls(t)).length > before, 'still polling');
  await t.evalJs('window.__S.view = ' + JSON.stringify(ready()));
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
});

test('polling stops when the panel is left', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: 'job_3', status: 'running', request: 'x y z', at: 'now' } } });
  await t.waitFor('window.__calls.length >= 3');
  await t.evalJs('window.__panel.destroy()');
  const n = (await calls(t)).length;
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await calls(t)).length, n, 'no call after destroy');
});

test('hostile text is shown as text: no markup, script or attribute injection from any server string', { skip }, async () => {
  const evil = ['<img src=x onerror="window.__xss=1">', '"><script>window.__xss=2</script>', "' autofocus onfocus='window.__xss=3", '<svg onload=window.__xss=4>', '&lt;b&gt;'];
  const [a, b, c, d, e] = evil;
  const hostileItems = [
    { index: 0, kind: 'caption.override', why: a, flags: ['check against voice'], command: { type: 'caption.override', cueIndex: 0, text: b }, diff: [{ ...capDiff, words: [{ op: 'removed', text: c }, { op: 'added', text: d }], before: { text: c, startMs: 0, endMs: 1 }, after: { text: d, startMs: 0, endMs: 1 } }] },
    { index: 1, kind: 'pace.set', why: e, flags: [c], command: { type: 'pace.set', speed: 1.03 }, diff: [{ ...cutDiff, before: { status: 'kept', text: a }, after: { status: 'dropped', text: b } }] },
    { index: 2, kind: 'caption.override', why: 'plain', flags: [], command: { type: 'caption.override', cueIndex: 1, text: d } },
  ];
  const view = ready({ request: c, id: '"><x>' }, { items: hostileItems, skipped: [{ index: 2, reason: d, kind: '"><img src=x>', target: null }], reply: a });
  const t = await boot1({ width: 1440, scenario: { view, acceptError: error(409, 'suggest_refused', a) } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  const whole = await t.evalJs('document.getElementById("host").textContent');
  for (const s of [a, b, c, d]) assert.ok(whole.includes(s), `shown as text: ${s}`);
  await t.evalJs('document.querySelector("[data-sg-pick]").click(); document.querySelector("[data-sg-use]").click()');
  await t.waitFor('document.querySelector("[data-sg-alert]").textContent.length > 0');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-alert]").textContent'), a, 'a server sentence is text too');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await t.evalJs('typeof window.__xss'), 'undefined', 'no script ran');
  assert.equal(await t.evalJs('document.querySelectorAll("#host img, #host script, #host svg, #host x, #host iframe").length'), 0);
  assert.equal(await t.evalJs('[...document.querySelectorAll("#host *")].some((el) => [...el.attributes].some((at) => /^on/i.test(at.name) || /autofocus/i.test(at.name)))'), false);
});

test('keyboard only: type, Tab to Ask, Enter, tick with Space, Tab to Use selected, Enter; focus lands where it should', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { next: ready(), afterPolls: 1 } });
  await t.waitFor('!document.getElementById("host").hidden');
  await t.evalJs('document.querySelector("[data-sg-request]").focus()');
  await t.type('cut the slips');
  await t.press('Tab');
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-ask]")'), true, 'Tab from the box reaches Ask');
  await t.press('Enter');
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-card=\\"0\\"] [data-sg-pick]")'), true);
  const order = [];
  for (let i = 0; i < 9; i += 1) {
    order.push(await t.evalJs('(() => { const a = document.activeElement; return a.dataset.sgPick !== undefined ? "pick" + a.closest("[data-sg-card]").dataset.sgCard : a.dataset.sgPlay !== undefined ? "play" + a.closest("[data-sg-card]").dataset.sgCard : Object.keys(a.dataset).find((k) => k.startsWith("sg")) ?? a.tagName; })()'));
    if (order.at(-1) === 'sgSkip') break;
    if (order.at(-1) === 'pick0') await t.press(' ');
    await t.press('Tab');
  }
  assert.deepEqual(order, ['pick0', 'play0', 'pick1', 'play1', 'pick2', 'sgUse', 'sgSkip'], 'a sensible, complete tab order');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-card=\\"0\\"] [data-sg-pick]").checked'), true, 'Space ticks');
  await t.evalJs('document.querySelector("[data-sg-use]").focus()');
  await t.press('Enter');
  await t.waitFor('window.__applied === 1');
  assert.deepEqual((await posts(t)).map((c) => c.body).at(-1), { proposalId: 'job_1', pick: [0] });
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-request]")'), true, 'focus is back in the box');
});

test('1440 and 390: no sideways scroll, targets are at least 44 px high on the phone, the page is not stretched', { skip }, async () => {
  for (const width of [1440, 390]) {
    const t = await boot1({ width, scenario: { view: ready() } });
    await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
    const m = await t.evalJs(`(() => { const r = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect().height);
      return { wide: document.documentElement.scrollWidth, inner: window.innerWidth, high: document.documentElement.scrollHeight,
        btn: r('[data-sg-use], [data-sg-skip], [data-sg-ask], [data-sg-play]'), pick: r('.sg-pick'), cardOverflow: [...document.querySelectorAll('[data-sg-card]')].some((c) => c.scrollWidth > c.clientWidth + 1) }; })()`);
    assert.ok(m.wide <= m.inner, `${width}: no horizontal scroll (${m.wide} > ${m.inner})`);
    assert.equal(m.cardOverflow, false, `${width}: nothing sticks out of a card`);
    assert.ok(m.btn.every((h) => h >= (width === 390 ? 44 : 30)), `${width}: buttons ${m.btn}`);
    assert.ok(m.pick.every((h) => h >= 44), `${width}: tick rows ${m.pick}`);
    assert.ok(m.high < (width === 390 ? 1600 : 1300), `${width}: page height ${m.high}`);
  }
});

test('reduced motion: nothing in the panel animates or transitions', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready() }, reduced: true });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  assert.equal(await t.evalJs('[...document.querySelectorAll("#host *")].every((e) => { const s = getComputedStyle(e); return s.animationName === "none" || e.classList.contains("spin") || s.animationDuration === "0s"; }) && [...document.querySelectorAll("#host .sg-card, #host .btn")].every((e) => parseFloat(getComputedStyle(e).transitionDuration) === 0)'), true);
});

test('caption text edit: whole old and new wording, changed words bold and marked (not colour alone), voice flag visible', { skip }, async () => {
  const words = [{ op: 'same', text: 'We' }, { op: 'same', text: 'are' }, { op: 'removed', text: 'hiring' }, { op: 'added', text: 'firing' }, { op: 'same', text: 'now' }];
  const diff = { ...capDiff, before: { text: 'We are hiring now', startMs: 21000, endMs: 22000 }, after: { text: 'We are firing now', startMs: 21000, endMs: 22000 }, words };
  const item = { index: 0, kind: 'caption.override', why: 'Spelling', flags: ['check against voice'], command: { type: 'caption.override', cueIndex: 4, text: 'We are firing now' }, diff: [diff] };
  const t = await boot1({ width: 390, scenario: { view: ready({}, { items: [item], skipped: [] }) } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 1');
  const card = await t.evalJs(text('[data-sg-card="0"]'));
  assert.match(card, /Before: "We are hiring now"/);
  assert.match(card, /After: "We are firing now"/);
  assert.match(card, /removed:\s*hiring\s*added:\s*firing/);
  const style = await t.evalJs(`(() => { const s = (q) => getComputedStyle(document.querySelector(q)); return { del: [s('.sg-del').textDecorationLine, Number(s('.sg-del').fontWeight)], ins: [s('.sg-ins').textDecorationLine, Number(s('.sg-ins').fontWeight)], flag: document.querySelector('.sg-flag').getBoundingClientRect().height }; })()`);
  assert.match(style.del[0], /line-through/);
  assert.ok(style.del[1] >= 700, 'removed word is bold');
  assert.match(style.ins[0], /underline/);
  assert.ok(style.ins[1] >= 700, 'added word is bold');
  assert.ok(style.flag > 0, 'the voice flag is on screen');
});

test('a caption edit with no old wording from the server says so, and still shows the flag', { skip }, async () => {
  const item = { index: 0, kind: 'caption.override', why: 'Spelling', flags: ['check against voice'], command: { type: 'caption.override', cueIndex: 0, text: 'We are firing now' } };
  const t = await boot1({ width: 1440, scenario: { view: ready({}, { items: [item], skipped: [] }) } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 1');
  const card = await t.evalJs(text('[data-sg-card="0"]'));
  assert.ok(card.includes(S.captionNoOld));
  assert.ok(card.includes(S.checkVoice));
});

test('no attribute anywhere holds markup from the server (why, reply, request, words, reasons)', { skip }, async () => {
  const evil = '<img src=x onerror="window.__xss=9">';
  const item = { index: 0, kind: 'caption.override', why: evil, flags: [], command: { type: 'caption.override', cueIndex: 0, text: evil } };
  const view = ready({ request: evil }, { items: [item], skipped: [{ index: 1, reason: evil, kind: null, target: null }], reply: evil });
  const t = await boot1({ width: 1440, scenario: { view } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 1');
  assert.equal(await t.evalJs('[...document.querySelectorAll("#host *")].some((el) => [...el.attributes].some((a) => a.value.includes("<") || a.value.includes("onerror")))'), false);
  assert.equal(await t.evalJs('document.querySelector("[data-sg-request]").value'), '', 'the stored request is never pasted into the page as markup');
  assert.ok((await t.evalJs('document.getElementById("host").textContent')).includes(evil), 'but it is shown as text');
});

// ---- no "not set to not set": cards built from the real diffProjects output of a project that was never rendered ----------
const cuesFixture = [{ start: 0.2, end: 1.0, text: 'Seeds need water' }, { start: 1.0, end: 2.4, text: 'Gemni is a name' }];
const realDiff = (...commands) => { const b = baseProject(); return diffProjects(b, afterCommands(b, ...commands), { cues: cuesFixture }); };
const REAL_CARDS = [
  ['pace', { type: 'pace.set', speed: 1.03 }],
  ['cut', { type: 'line.decision', lineId: 's2:1', decision: 'drop' }],
  ['layout', { type: 'scene.layout', sceneId: 's4', layout: 'split' }],
  ['audio', { type: 'music.set', volumeDb: -26 }],
  ['caption', [{ type: 'caption.override', cueIndex: 1, startMs: 1000, endMs: 2400, text: 'Gemini is a name' }, { cues: cuesFixture, duration: 48, captionSource: 'srt' }]],
].map(([name, command], index) => ({ index, kind: name, why: `why ${name}`, flags: [], command: { type: 'pace.set', speed: 1.03 }, diff: realDiff(command) }));

test('cards from real diff items with no render clock: no "not set" and no Video line, the words and the pace still show', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready({}, { items: REAL_CARDS, skipped: [] }) } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 5');
  for (let i = 0; i < 5; i += 1) {
    const card = await t.evalJs(text(`[data-sg-card="${i}"]`));
    assert.doesNotMatch(card, /not set|undefined|NaN|null/, `card ${i}: ${card}`);
  }
  assert.match(await t.evalJs(text('[data-sg-card="0"]')), /Pace: 1\.00x to 1\.03x/);
  assert.doesNotMatch(await t.evalJs(text('[data-sg-card="0"]')), /Video:/);
  assert.match(await t.evalJs(text('[data-sg-card="4"]')), /removed:\s*Gemni.*added:\s*Gemini/, 'the caption words are still before and after');
  assert.match(await t.evalJs(text('[data-sg-card="2"]')), /Half screen|split/i);
  assert.match(await t.evalJs(text('[data-sg-card="3"]')), /Music level.*%.*to.*%/);
});
