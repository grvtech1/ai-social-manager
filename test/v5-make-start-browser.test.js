// UI3 step 5b: Make, in a real browser on the seeded throw-away server (test/v5-ui3-browser-kit.mjs): the ways to begin a whole video (AI voice,
// animated) and the quiet list of looks that are not ready. The voice options are synthetic and answered at the browser's network layer: no
// voice service is ever asked, and a start is held there and refused, so nothing is made.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-make-start-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves make-start-<state>-<width>.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, focused, intercept, okJson, errorJson, textOf, count, rectOf } from './v5-ui3-browser-kit.mjs';

const voice = (id, ready, estimate = { minutes: 10 }) => ({ id, label: id, ownVoice: id !== 'kokoro', ready, missing: [], estimate: { chars: 640, ...estimate } });
const OPTIONS = { engines: [voice('elevenlabs', true, { credits: 1640, minutes: 1 }), voice('indicf5', false), voice('kokoro', true), voice('voxcpm2', false), voice('zonos', true)],
  elevenlabsCredits: { left: 12000, limit: 30000 }, humanOnly: false, status: { started: false, steps: [] }, voiceRun: null };
// The seeded video has no shot yet, so the ways are the three cards (features/make/choose.view.js); the panel they open is the same.
const BOX = 'document.querySelector(".mk-way") !== null';

test('Make: another way to make the whole video, in a real browser', { skip, timeout: 240_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t);
  const id = seed.noRender; // a script with nothing made: a video that was rendered shows its own page, not the three cards
  const sent = [];
  const net = await intercept(page, `*/api/content/${id}/full-ai`, (r) => {
    if (r.method === 'GET') return okJson(OPTIONS);
    sent.push(JSON.parse(r.postData));
    return errorJson(409, 'conflict', 'Not in this test');
  });
  t.after(() => net.off());

  for (const width of [1280, 390]) {
    await t.test(`${width}: three cards; open, the free voice is chosen, and a paid one says its credits before the click`, async () => {
      await page.size(width);
      await page.go(`#/make/${id}`, BOX);
      assert.equal(await count(page, '[data-startvoice]'), 0);
      await shot(`make-start-closed-${width}`);
      await click(page, '[data-start="voice"]');
      await page.wait('document.querySelectorAll("[data-startvoice]").length === 3');
      assert.equal(await page.evalJs('document.querySelector("[data-startvoice]:checked").value'), 'kokoro');
      assert.match(await textOf(page, '.ms-voices'), /Paid\. About 1,640 credits/);
      for (const h of await page.evalJs('[...document.querySelectorAll(".ms-voice")].map((e) => e.getBoundingClientRect().height)')) assert.ok(h >= 44, `voice row ${h}`);
      await page.guards(width);
      await shot(`make-start-voice-${width}`);
    });

    await t.test(`${width}: the question comes first, the focus is on Not now, and Not now sends nothing`, async () => {
      await click(page, '[data-startvoice="elevenlabs"]');
      await click(page, '[data-start="ask"]');
      assert.match(await textOf(page, '.ms-ask'), /1,640 paid ElevenLabs credits/);
      assert.equal(await focused(page), 'button[data-startask=no]');
      await shot(`make-start-paid-question-${width}`);
      await page.key('Escape', 'Escape', 27);
      assert.equal(await count(page, '.ms-ask'), 0);
      assert.equal(await focused(page), 'button[data-start=ask]');
      assert.deepEqual(sent, []);
    });
  }

  await t.test('Start sends the free voice once; a refusal is said in plain words', async () => {
    await click(page, '[data-startvoice="kokoro"]');
    await click(page, '[data-start="ask"]');
    await new Promise((r) => { setTimeout(r, 700); }); // past the double-press guard
    await click(page, '[data-startask="go"]');
    await page.wait('document.querySelector("#ms-say").textContent !== ""');
    assert.deepEqual(sent, [{ voice: { engine: 'kokoro' }, aiClips: { engine: null } }]);
    assert.equal(await textOf(page, '#ms-say'), 'Not started: Not in this test');
  });

  await t.test('animated: a video that was not written for it says why on its card and has no button that starts it', async () => {
    await page.size(1280);
    await page.go(`#/make/${id}`, 'document.querySelector(".w-animated .mk-way-stop") !== null');
    assert.equal(await count(page, '[data-start="animated"], [data-start="ask"]'), 0);
    await shot('make-start-animated-1280');
  });

  await t.test('the looks: the ones he can use come first, the others wait in one list with what is missing', async () => {
    for (const width of [1280, 390]) {
      await page.size(width);
      await page.go(`#/make/${id}`, 'document.querySelector(".mk-fold") !== null');
      await click(page, '.mk-fold'); // nothing made: the shots and their looks wait under "Or go shot by shot"
      await page.wait('document.querySelector(".mk-opt") !== null');
      assert.equal(await count(page, '.mk-opts .mk-tile[disabled]'), 0, 'no dead tile among the looks he can use');
      const list = await rectOf(page, '.mk-opts + .mk-notready');
      if (list) assert.ok(list.y > (await rectOf(page, '.mk-opts .mk-opt')).y, 'the list comes after');
      await page.guards(width);
      await shot(`make-start-looks-${width}`);
    }
  });
});
