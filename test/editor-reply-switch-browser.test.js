// R5 P5b in a real browser at 390 and 1440 px: the AI Edit chat reply card (new shape = a card with links; the old shape draws exactly
// the line it always did) and the Settings switch "Suggest edits (beta)" (default off, one-field save, disabled on the Main AI).
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-reply-switch-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { EDITOR_CHAT as T, SUGGEST_SWITCH as W } from '../public/js/strings.js';
import { closeAfter, skip, openChat, openSwitch } from './editor-changes-browser-helpers.js';

closeAfter(test.after);

const text = (sel) => `(document.querySelector('${sel}')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;
const draw = (t, chat, id) => t.evalJs(`window.__draw(${JSON.stringify(chat)}${id ? `, ${JSON.stringify(id)}` : ''})`);

const applied = { text: 'point 3 full screen', status: 'succeeded', result: { by: 'rules', reply: 'Point 3 shown full screen: added to your draft. You can undo it in the editor under Changes.', changed: [3], errors: [], draftRev: 5 } };
const proposal = { text: 'make it punchier', status: 'succeeded', result: { by: 'ai', reply: 'Preparing suggestions. Suggestions will appear in the editor under Changes. Nothing changes until you tick the ones you want.', changed: [], errors: [], proposal: { jobId: 'j1', status: 'queued', alreadyRunning: false } } };

test('flag off: every old-shape answer draws exactly the line the tab drew before (identity)', { skip }, async () => {
  const t = await openChat();
  const olds = [
    null,
    { text: 'point 3 full screen', status: 'running' },
    { text: 'x', status: 'failed', error: 'The AI could not answer' },
    { text: 'make it shorter', status: 'succeeded', result: { by: 'ai:gemini/m', reply: 'Changed points 2, 3.', changed: [2, 3], errors: [], versionNo: 4, queued: true } },
    { text: 'point 9 face', status: 'succeeded', result: { by: 'rules', reply: 'Nothing was changed.', changed: [], errors: ['point 9 does not exist', 'try another'] } },
    { text: 'point 2 full', status: 'succeeded', result: { by: 'rules', reply: 'Point 2 is already shown full screen.', changed: [], errors: [] } },
    { text: '<b>hostile</b>', status: 'succeeded', result: { by: 'rules', reply: '<img src=x onerror=alert(1)>', changed: [], errors: [] } },
  ];
  for (const chat of olds) {
    const now = await draw(t, chat);
    const before = await t.evalJs(`window.__old(${JSON.stringify(chat)})`);
    assert.equal(now, before, `identical markup for ${JSON.stringify(chat)?.slice(0, 80)}`);
  }
  assert.equal(await t.evalJs('document.querySelectorAll(".chat-card").length'), 0);
});

test('a draft answer is a card: what happened, See changes, the storyboard note; no suggestions link', { skip }, async () => {
  const t = await openChat();
  await draw(t, applied);
  assert.equal(await t.evalJs('document.querySelector(".chat-card").tagName'), 'SECTION');
  assert.equal(await t.evalJs('document.querySelector(".chat-card").getAttribute("aria-label")'), T.cardLabel);
  const card = await t.evalJs(text('.chat-card'));
  assert.ok(card.includes('point 3 full screen'));
  assert.ok(card.includes(applied.result.reply));
  assert.ok(card.includes(T.storyboardNote));
  assert.deepEqual(await t.evalJs('[...document.querySelectorAll(".chat-card a")].map((a) => [a.textContent, a.getAttribute("href")])'), [[T.seeChanges, '#/editor/c1?changes=1']]);
});

test('a proposal answer is a card with See suggestions; nothing changed, so no storyboard note and no changes link', { skip }, async () => {
  const t = await openChat();
  await draw(t, proposal, 'c 1/2');
  const card = await t.evalJs(text('.chat-card'));
  assert.ok(card.includes(proposal.result.reply));
  assert.ok(!card.includes(T.storyboardNote));
  assert.deepEqual(await t.evalJs('[...document.querySelectorAll(".chat-card a")].map((a) => [a.textContent, a.getAttribute("href")])'), [[T.seeSuggestions, '#/editor/c%201%2F2?suggest=1']], 'the video id is encoded in the link');
});

test('a refusal inside a draft answer lists what was not done, as text', { skip }, async () => {
  const t = await openChat();
  await draw(t, { ...applied, result: { ...applied.result, reply: 'Nothing was changed.', changed: [], draftRev: 5, errors: ['point 9 does not exist'] } });
  assert.match(await t.evalJs(text('.chat-card')), new RegExp(`${T.notDone}\\s*point 9 does not exist`));
  assert.equal(await t.evalJs('document.querySelectorAll(".chat-card-errors li").length'), 1);
});

test('hostile request, reply, errors and video id: text only, no markup, no attribute holds markup', { skip }, async () => {
  const evil = '<img src=x onerror="window.__xss=9">';
  const t = await openChat();
  await draw(t, { text: evil, status: 'succeeded', result: { by: 'rules', reply: evil, changed: [], errors: [evil], draftRev: 2, proposal: { jobId: 'j' } } }, evil);
  assert.equal(await t.evalJs('document.querySelectorAll("#host img, #host script").length'), 0);
  assert.equal(await t.evalJs('typeof window.__xss'), 'undefined');
  assert.equal(await t.evalJs('[...document.querySelectorAll("#host *")].some((el) => [...el.attributes].some((a) => /^on/i.test(a.name) || a.value.includes("<")))'), false);
  assert.ok((await t.evalJs('document.getElementById("host").textContent')).includes(evil));
});

test('1440 and 390: the card never makes the page scroll sideways; its links are 44 px high on the phone', { skip }, async () => {
  for (const width of [1440, 390]) {
    const t = await openChat({ width });
    await draw(t, { ...applied, text: 'w'.repeat(200), result: { ...applied.result, reply: `${'r'.repeat(120)} ${'x'.repeat(300)}`, errors: ['e'.repeat(250)], proposal: { jobId: 'j' } } });
    const m = await t.evalJs(`(() => ({ wide: document.documentElement.scrollWidth, inner: window.innerWidth, links: [...document.querySelectorAll('.chat-card a')].map((a) => a.getBoundingClientRect().height), out: document.querySelector('.chat-card').scrollWidth > document.querySelector('.chat-card').clientWidth + 1 }))()`);
    assert.ok(m.wide <= m.inner, `${width}: no horizontal scroll (${m.wide} > ${m.inner})`);
    assert.equal(m.out, false);
    assert.equal(m.links.length, 2);
    assert.ok(m.links.every((h) => h >= (width === 390 ? 44 : 28)), `${width}: links ${m.links}`);
  }
});

const putBodies = async (t) => (await t.evalJs('window.__calls')).filter((c) => c.method === 'PUT').map((c) => [c.url, c.body]);

test('the switch: labelled, the owner\'s help text, off by default, no name attribute', { skip }, async () => {
  const t = await openSwitch({ settings: { aiEdit: { ai: 'free' } } });
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").checked'), false);
  assert.equal(await t.evalJs('document.querySelector("label[for=suggest-switch]").textContent.includes(' + JSON.stringify(W.label) + ')'), true);
  assert.equal(await t.evalJs(text('#suggest-switch-help')), W.help);
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").getAttribute("aria-describedby")'), 'suggest-switch-help');
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").hasAttribute("name")'), false);
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").disabled'), false);
  assert.equal(await t.evalJs('!!document.querySelector("[data-suggest-reason]")'), false);
  assert.deepEqual(await putBodies(t), [], 'drawing it saves nothing');
});

test('turning it on and off sends only { aiEdit: { proposals } } to /api/settings, once each, and says so', { skip }, async () => {
  const t = await openSwitch();
  await t.evalJs('document.querySelector("#suggest-switch").click()');
  await t.waitFor('window.__calls.length === 1 && !document.querySelector("#suggest-switch").disabled');
  assert.deepEqual(await putBodies(t), [['/api/settings', { aiEdit: { proposals: true } }]]);
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").checked'), true);
  assert.equal(await t.evalJs(text('#toasts .toast')), W.savedOn);
  assert.equal(await t.evalJs('window.__changedEvents'), 1, 'the app is told the settings changed');
  await t.evalJs('document.querySelector("#suggest-switch").click()');
  await t.waitFor('window.__calls.length === 2 && !document.querySelector("#suggest-switch").disabled');
  assert.deepEqual((await putBodies(t)).at(-1), ['/api/settings', { aiEdit: { proposals: false } }]);
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").checked'), false);
});

test('keyboard only: Space on the focused box turns it on and saves', { skip }, async () => {
  const t = await openSwitch();
  await t.evalJs('document.querySelector("#suggest-switch").focus()');
  await t.press(' ');
  await t.waitFor('window.__calls.length === 1');
  assert.deepEqual(await putBodies(t), [['/api/settings', { aiEdit: { proposals: true } }]]);
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("#suggest-switch")'), true, 'focus stays on the switch');
});

test('keyboard only: after the save finishes the focus is still on the switch (it is disabled only while saving); a refused save keeps it there too', { skip }, async () => {
  const t = await openSwitch();
  await t.evalJs('document.querySelector("#suggest-switch").focus()');
  await t.press(' ');
  await t.waitFor('window.__calls.length === 1 && !document.querySelector("#suggest-switch").disabled');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("#suggest-switch")'), true, 'focus is back after a good save');
  await t.press(' '); // the keyboard still reaches the box: a second Space is a second save
  await t.waitFor('window.__calls.length === 2 && !document.querySelector("#suggest-switch").disabled');
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").checked'), false);
  await t.press(' ');
  await t.waitFor('window.__calls.length === 3 && !document.querySelector("#suggest-switch").disabled');
  await new Promise((r) => setTimeout(r, 100));
  await t.evalJs('window.__S.fail = true');
  await t.press(' ');
  await t.waitFor('document.querySelector("#alert-region").textContent.length > 0 && !document.querySelector("#suggest-switch").disabled');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("#suggest-switch")'), true, 'focus is back after a refused save');
});

test('AI Edit on the Main AI: disabled, the reason is on screen and tied to the box, a click saves nothing', { skip }, async () => {
  const t = await openSwitch({ settings: { aiEdit: { ai: 'main', proposals: false } } });
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").disabled'), true);
  assert.equal(await t.evalJs(text('[data-suggest-reason]')), W.needsFree);
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").getAttribute("aria-describedby")'), 'suggest-switch-help suggest-switch-reason');
  await t.evalJs('document.querySelector("#suggest-switch").click()');
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(await putBodies(t), []);
});

test('a refused save puts the box back and says so in the alert region', { skip }, async () => {
  const t = await openSwitch();
  await t.evalJs('window.__S.fail = true; document.querySelector("#suggest-switch").click()');
  await t.waitFor('document.querySelector("#alert-region").textContent.length > 0');
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").checked'), false, 'back to what is saved');
  assert.equal(await t.evalJs('document.querySelector("#suggest-switch").disabled'), false);
  assert.equal(await t.evalJs(text('#alert-region')), `${W.failed} AI Edit must use the free AI for suggestions`);
  assert.equal(await t.evalJs('window.__changedEvents ?? 0'), 0);
});

test('1440 and 390: the switch card does not scroll sideways and its row is at least 44 px high', { skip }, async () => {
  for (const width of [1440, 390]) {
    const t = await openSwitch({ width, settings: { aiEdit: { ai: 'main', proposals: false } } });
    const m = await t.evalJs('(() => ({ wide: document.documentElement.scrollWidth, inner: window.innerWidth, row: document.querySelector("label[for=suggest-switch]").getBoundingClientRect().height }))()');
    assert.ok(m.wide <= m.inner, `${width}: no horizontal scroll`);
    assert.ok(m.row >= 44, `${width}: row ${m.row}`);
  }
});
