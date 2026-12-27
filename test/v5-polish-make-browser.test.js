// Polish round: Make with nothing made and in its other states, in a real browser on the seeded throw-away server
// (test/v5-ui3-browser-kit.mjs). The states the seed does not hold are made by changing the server's /make answer at the browser's
// network layer (made-up data only). No voice service is ever asked: the voice options are answered in the browser.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-polish-make-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves polish-make-<state>-<width>.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, okJson, textOf, count, rectOf } from './v5-ui3-browser-kit.mjs';

const engine = (id, ready, estimate = { minutes: 10 }) => ({ id, label: id, ownVoice: id !== 'kokoro', ready, missing: [], estimate: { chars: 640, ...estimate } });
const OPTIONS = { engines: [engine('elevenlabs', true, { credits: 1640, minutes: 1 }), engine('kokoro', true), engine('zonos', true)],
  elevenlabsCredits: { left: 12000, limit: 30000 }, humanOnly: false, status: { started: false, steps: [] }, voiceRun: null };

/** Every line gets `look`; the first `ready` of them have their shot. A text card or his face is made at once; a Real screen is not. */
const withShots = (d, ready, look) => {
  const lines = d.lines.map((l) => ({ ...l, look }));
  return { ...d, lines, unplanned: 0, shots: lines.map((l, i) => ({ lineId: l.lineId, look, state: i < ready ? 'ready' : 'none' })) };
};
const noFace = (d) => ({ ...d, presenter: 'none', madeAs: 'ai', editable: false });
const STATES = {
  face: (d) => d,
  noface: noFace,
  held: (d) => d, // its record says it keeps a finished reel (DETAILS)
  part: (d) => withShots(noFace(d), 2, 'screen'),
  own: (d) => ({ ...withShots(d, d.lines.length, 'face'), presenter: 'camera', madeAs: 'face', editable: true, availability: { ...d.availability, face: { available: true } }, voice: { ...d.voice, clip: 'camera' } }),
  ai: (d) => ({ ...withShots(noFace(d), d.lines.length, 'text'), voice: { assetId: 'ast_madeup1', matches: true, measured: true } }),
};

/** The video's own record says the same as the Make answer in the state where a start is held. */
const DETAILS = { held: (d) => ({ ...d, keepsFinishedReel: true }) };

/** One Fetch setting for the whole test: the /make and video answers are changed by the state in use, the voice options are answered here. */
async function standIn(page, id) {
  let name = 'face';
  await page.send('Fetch.enable', { patterns: [{ urlPattern: `*/api/content/${id}/make`, requestStage: 'Response' }, { urlPattern: `*/api/content/${id}`, requestStage: 'Response' }, { urlPattern: `*/api/content/${id}/full-ai`, requestStage: 'Request' }] });
  const stop = page.on('Fetch.requestPaused', async (p) => {
    const fulfill = (status, json) => page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(json)).toString('base64') });
    try {
      if (p.request.url.endsWith('/full-ai')) {
        if (p.request.method === 'GET') await fulfill(200, okJson(OPTIONS).json);
        else await fulfill(409, { ok: false, data: null, error: { code: 'conflict', message: 'Not in this test' } });
        return;
      }
      const { body, base64Encoded } = await page.send('Fetch.getResponseBody', { requestId: p.requestId });
      const json = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
      const change = p.request.url.endsWith('/make') ? STATES[name] : DETAILS[name] ?? ((d) => d);
      await fulfill(p.responseStatusCode, { ...json, data: change(json.data) });
    } catch {
      await page.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    }
  });
  return { use(next) { name = next; }, async off() { stop(); await page.send('Fetch.disable').catch(() => {}); } };
}

const SHOWN = '[...document.querySelectorAll("#view .btn.k, #view .btn.y")].filter((e) => !e.disabled && e.getClientRects().length)';
/** The black buttons a person sees before any scroll. */
const firstViewBlack = (page) => page.evalJs(`${SHOWN}.filter((e) => e.getBoundingClientRect().top < innerHeight).map((e) => ({ text: e.innerText.trim(), bottom: e.getBoundingClientRect().bottom, view: innerHeight }))`);

async function oneBlack(page, label) {
  const black = await firstViewBlack(page);
  assert.equal(black.length, 1, `${label}: one black button in the first view, got ${JSON.stringify(black)}`);
  assert.ok(black[0].bottom <= black[0].view, `${label}: the whole button is in the first view (${black[0].bottom} of ${black[0].view})`);
  return black[0].text;
}

test('Make: nothing made, partly made and all made, in a real browser', { skip, timeout: 420_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t);
  const id = seed.noRender; // a script with nothing made yet
  const net = await standIn(page, id);
  t.after(() => net.off());
  const open = async (name, width, ready) => {
    net.use(name);
    await page.size(width);
    await page.go(`#/make/${id}`, `document.querySelector(${JSON.stringify(ready)}) !== null`);
  };

  for (const width of [1440, 1280, 390]) {
    await t.test(`${width}: nothing made, written for a face: the question, three cards, record first and black`, async () => {
      await open('face', width, '.mk-way');
      assert.equal(await textOf(page, '.mk-how h2'), 'How do you want to make it?');
      assert.equal(await count(page, '.mk-way'), 3);
      assert.equal(await count(page, '.mk-way:first-child.w-record.fits'), 1);
      await oneBlack(page, `face ${width}`);
      assert.equal(await count(page, '[data-act="next"]'), 0);
      assert.equal(await count(page, '.mk-or [data-act="play"]'), 0, 'nothing to play yet');
      await page.wait('[...document.querySelectorAll(".mk-way-pic img")].every((i) => i.complete && i.naturalWidth > 0)');
      await page.guards(width);
      await shot(`polish-make-nothing-face-${width}`);
      assert.equal(await count(page, '.mk-shot'), 0, 'the shot board waits under "Or go shot by shot"');
      assert.match(await textOf(page, '.mk-fold[aria-expanded="false"]'), /Or go shot by shot.*\d+ lines, /s);
      assert.ok((await rectOf(page, '.mk-fold')).h >= 44, 'the folded line is a full target');
      await click(page, '.mk-fold');
      await page.wait('document.querySelector(".mk-shot") !== null');
      assert.equal(await count(page, '.mk-fold[aria-expanded="true"]'), 1);
      await page.guards(width);
      await shot(`polish-make-nothing-opened-${width}`);
    });

    await t.test(`${width}: nothing made, no face in the script: the AI voice stands first`, async () => {
      await open('noface', width, '.mk-way');
      assert.equal(await count(page, '.mk-way:first-child.w-voice.fits'), 1);
      await oneBlack(page, `noface ${width}`);
      await page.guards(width);
      await shot(`polish-make-nothing-noface-${width}`);
    });

    await t.test(`${width}: a way that cannot start says what is missing and leads there`, async () => {
      await open('held', width, '.mk-way-stop');
      assert.ok(await count(page, '.w-voice .mk-way-stop') === 1, 'a video that keeps a finished reel starts no new one');
      assert.equal(await count(page, '.w-voice a.btn[href^="#/script/"]'), 1, 'and the card leads to where it can be changed');
      assert.doesNotMatch(await textOf(page, '.mk-how'), /Nothing is made/);
      await oneBlack(page, `held ${width}`);
      await page.guards(width);
      await shot(`polish-make-nothing-held-${width}`);
    });

    await t.test(`${width}: two shots ready: the board's own page, one black button`, async () => {
      await open('part', width, '.mk-opt');
      assert.equal(await count(page, '.mk-way'), 0);
      assert.match(await textOf(page, '.mk-rt'), /^2 of \d+ ready/);
      await oneBlack(page, `part ${width}`);
      const [board, looks] = [await rectOf(page, '.mk-board'), await rectOf(page, '.mk-looks')];
      assert.ok(looks.y - (board.y + board.h) >= 12, `the looks bar stands clear of the board (${looks.y - (board.y + board.h)} px)`);
      await page.guards(width);
      await shot(`polish-make-part-${width}`);
    });

    await t.test(`${width}: all ready with his own recording: his voice needs no button, Next goes to Edit`, async () => {
      await open('own', width, '.mk-vclip');
      assert.match(await textOf(page, '.mk-vclip'), /Your own voice, from your recording/);
      assert.equal(await count(page, '.mk-vclip button'), 0);
      assert.equal(await oneBlack(page, `own ${width}`), 'Next: Edit');
      const frame = await rectOf(page, '.mk-shot .mk-fr');
      const view = await page.evalJs('innerHeight');
      assert.ok(frame.y + frame.h <= view, `the first shot is whole in the first screen (${frame.y} + ${frame.h} of ${view})`);
      assert.equal(await count(page, '.mk-startbox:not([open])'), 1, 'the other ways wait under the shots');
      await page.guards(width);
      await shot(`polish-make-all-own-${width}`);
    });

    await t.test(`${width}: all ready with an AI voice: Next goes to Check and Edit is said to be optional`, async () => {
      await open('ai', width, '[data-act="next"]');
      assert.equal(await oneBlack(page, `ai ${width}`), 'Next: Check');
      assert.equal(await count(page, '.st.next.soft'), 1);
      await page.guards(width);
      await shot(`polish-make-all-ai-${width}`);
    });
  }

  await t.test('a short laptop window (1366 by 650) still shows the first card with its button', async () => {
    net.use('face');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 650, deviceScaleFactor: 1, mobile: false });
    await page.go(`#/make/${id}`, 'document.querySelector(".mk-way") !== null');
    await oneBlack(page, '1366x650');
    await shot('polish-make-nothing-face-1366');
  });

  await t.test('the first card is reached by the keyboard', async () => {
    await open('noface', 1280, '.mk-way');
    let reached = false;
    for (let i = 0; i < 30 && !reached; i++) {
      await page.key('Tab', 'Tab', 9);
      reached = await page.evalJs('Boolean(document.activeElement?.closest(".mk-way:first-child .mk-way-go"))');
    }
    assert.ok(reached, 'Tab reaches the first card button');
  });

  await t.test('the voice card opens the same panel as before, and it holds the one black button', async () => {
    for (const width of [1280, 390]) {
      await open('noface', width, '.mk-way');
      await click(page, '[data-start="voice"]');
      await page.wait('document.querySelectorAll("[data-startvoice]").length > 0');
      assert.equal(await count(page, '.mk-way.on.w-voice'), 1);
      assert.equal(await count(page, '.mk-way-go .btn.k'), 0, 'no card stays black while a way is open');
      assert.equal(await count(page, '.mk-slip .btn.k, .mk-slip .btn.y'), 1);
      await page.guards(width);
      await shot(`polish-make-open-voice-${width}`);
    }
  });

  await t.test('320 px: no sideways scroll, and the phone targets are 44 px', async () => {
    await open('face', 320, '.mk-way');
    await page.guards(320);
    const card = await rectOf(page, '.mk-way-go .btn');
    assert.ok(card.h >= 44, `card button ${card.h}`);
    await click(page, '.mk-fold');
    await page.wait('document.querySelector(".mk-or a.cd-way") !== null');
    await page.guards(320);
    const captions = await rectOf(page, '.mk-or a.cd-way');
    if (captions) assert.ok(captions.h >= 44, `captions link ${captions.h}`);
    await shot('polish-make-nothing-face-320');
  });
});
