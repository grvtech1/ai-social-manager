// "Try another opening" (?ui=3) against the app's own routes: the openings, their plans, the change and its Undo come from the server, nothing is answered by a
// stand-in. One made-up recording whose tone sounds exactly where a word is said, so what is heard can be told from the seconds of the file.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-openings-real-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { savedTranscript } from '../src/media/transcript.js';
import { takesOf } from '../src/content/takes-job.js';
import { focused, skip, sleep, startKit } from './v5-ui3-browser-kit.mjs';
import { click, key, shot, sideways } from './v5-edit-first-browser-kit.js';
import { recordedVideo, saidAs, sentences, takeFile } from './real-clock-helpers.js';
import { OPENINGS as O } from '../public/v5/strings/en.openings.js';

const TALK = ['Namaste dosto, meri dukaan ka hisaab roz gadbad hota tha', 'printer subah chalta hi nahi tha', 'maine purani machine ko saaf kiya', 'yeh dekho poora hisaab ek minute mein ban gaya', 'chai garam rakhna mat bhoolo', 'naya board kal yahan laga diya'];
const RESULT = 3;
const SLIP = '#e-opening';
const on = (name) => `${SLIP} [data-opening="${name}"]`;

/** A video from these takes with their real files, before the server starts. */
async function recorded(db, takes) {
  const said = takes.map((list) => saidAs(sentences(list, 1.2)));
  const files = [];
  for (const s of said) files.push(await takeFile(s));
  const { id } = recordedVideo(said, { db, files });
  return { id, takes: takesOf(db, id).map((t) => ({ id: t.id, words: savedTranscript(t).words })) };
}
async function prepare(db) {
  const one = await recorded(db, [TALK]);
  const two = await recorded(db, [TALK.slice(0, 3), TALK.slice(3)]);
  return { id: one.id, words: one.takes[0].words, two };
}

test('other openings with the real server: heard, used, a word of the moved sentence cut, undone, and his own sentence', { skip: skip || (!locateFfmpeg() && 'no ffmpeg'), timeout: 300_000 }, async (t) => {
  const { seed: { id, words, two }, page, db } = await startKit(t, { prepare });
  const { evalJs } = page;
  const text = (sel) => evalJs(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const until = async (js, what, ms = 25_000) => { for (let n = 0; n < ms / 50; n += 1) { if (await evalJs(`Boolean(${js})`)) return; await sleep(50); } assert.fail(`${what}: ${await text(SLIP)} / ${await text('#e-top')}`); };
  const lines = () => evalJs('[...document.querySelectorAll("#e-doc .ln")].map((l) => [...l.querySelectorAll(".w")].map((w) => w.textContent.trim()).join(" ")).filter(Boolean)');
  const starts = TALK.map((s, n) => words.findIndex((w, i) => i === TALK.slice(0, n).join(' ').split(' ').filter(Boolean).length));
  const second = (n) => words[starts[n]].start;
  const saidOf = (n) => words.slice(starts[n], starts[n + 1] ?? words.length).map((w) => w.text).join(' ');
  const plays = () => until('!document.querySelector("#e-video").paused', 'it plays');
  const now = () => evalJs('document.querySelector("#e-video").currentTime');
  const written = () => page.writes().filter(([, url]) => /editor\/(command|undo|redo)/.test(url)).map(([, url, body]) => [url.split('/').at(-1), JSON.parse(body ?? '{}').command]);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 580, deviceScaleFactor: 1, mobile: false });
  await page.go(`#/edit/${id}`, 'document.querySelector("#e-video")?.readyState >= 1 && document.querySelector("#e-op-open")');
  await sleep(1200);
  const before = await lines();
  const versions = () => db('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id)[0].n;
  const made = versions();

  await t.test('the server finds the result and the greeting', async () => {
    await click(page, '#e-op-open');
    await until(`document.querySelector('${on('hear:result')}')`, 'the openings');
    await sleep(400);
    await shot(page, 'real-1280-open');
    assert.match(await text(`${SLIP} [data-key="asis"]`), /^As it is NOW “Namaste dosto, .*It starts with a greeting\./i);
    assert.match(await text(`${SLIP} [data-key="result"]`), /“yeh dekho poora hisaab/i);
    assert.match(await text(`${SLIP} [data-key="straight"]`), /“meri dukaan ka hisaab/i);
  });

  await t.test('each is heard from its own first word, and his video is back where it stood', async () => {
    await evalJs('document.querySelector("#e-video").currentTime = 5');
    await sleep(300);
    const names = [['result', second(RESULT)], ['straight', words[2].start], ['asis', words[0].start]];
    for (const [name, from] of names) {
      await click(page, on(`hear:${name}`));
      await plays();
      const at = await now();
      assert.ok(at > from - 0.4 && at < from + 1.6, `${name} starts at ${at}, its first word is at ${from}`);
      if (name === 'result') { await sleep(700); await shot(page, 'real-1280-hear'); assert.match(await evalJs('document.querySelector("#e-cap").textContent'), /yeh|dekho|poora|hisaab/i); }
      await click(page, on(`hear:${name}`));
      await sleep(200);
      assert.ok(Math.abs(await now() - 5) < 0.05, `after ${name} it stands at ${await now()}`);
    }
    await click(page, on('left:result'));
    await plays();
    const at = await now();
    assert.ok(at > second(RESULT - 1) - 0.5 && at < second(RESULT), `the place it leaves starts at ${at}`);
    await click(page, on('left:result'));
    assert.deepEqual(written(), []);
  });

  await t.test('Use this opening is one change; a word cut in the moved sentence is that word; two Undo bring all back', async () => {
    await click(page, on('use:result'));
    await until('document.querySelector("#e-op-done")', 'used');
    await sleep(500);
    await shot(page, 'real-1280-used');
    assert.equal(await text('#e-op-done'), O.used);
    assert.equal((await lines())[0], saidOf(RESULT));
    assert.deepEqual((await lines()).slice().sort(), before.slice().sort(), 'no sentence is lost');
    await click(page, '#e-doc .ln .w:nth-of-type(3)');
    await until('document.querySelector("#e-doc .ln .w.cut")', 'the word is cut');
    await sleep(500);
    const [use, cut] = written();
    assert.equal(use[1].type, 'opening.use');
    assert.equal(words[cut[1].ranges[0].firstWord].text, await text('#e-doc .ln .w.cut'));
    assert.ok(cut[1].ranges[0].firstWord > starts[RESULT] && cut[1].ranges[0].firstWord < starts[RESULT + 1], 'counted in his recording');
    await click(page, '[data-chg="toggle"]');
    await until('document.querySelectorAll(".chg-row").length === 2', 'the list of changes');
    assert.match(await text('.chg-row:nth-child(2)'), /^Took another opening.*yeh dekho/i, 'the list names the sentence');
    await click(page, '.chg-row:nth-child(2) .chg-open');
    await sleep(700);
    await shot(page, 'real-1280-changes');
    await click(page, '[data-chg="close"]');
    await click(page, '#e-undo');
    await until('!document.querySelector("#e-doc .ln .w.cut")', 'the word is back');
    await click(page, '#e-undo');
    await sleep(700);
    assert.deepEqual(await lines(), before);
    assert.equal(versions(), made, 'no new version of the video');
  });

  await t.test('his own sentence, with the keyboard', async () => {
    await click(page, '#e-op-open');
    await until(`document.querySelector('${on('pick')}')`, 'the openings');
    await click(page, on('pick'));
    await click(page, `.tx .w[data-w="${starts[4] + 1}"]`);
    await until(`document.querySelector('${on('hear:own')}')`, 'his own');
    await sleep(400);
    await shot(page, 'real-1280-own');
    assert.match(await focused(page), /hear:own/);
    await key(page, 'Enter');
    await plays();
    const at = await now();
    assert.ok(at > second(4) - 0.4 && at < second(4) + 1.6, `it starts at ${at}`);
    await key(page, 'Escape');
    assert.equal(await text(SLIP), '');
    assert.equal(await sideways(page), 0);
  });
  await t.test('a video of two takes: the sentence of the second one is heard first, used, and taken back', async () => {
    await page.go(`#/edit/${two.id}`, 'document.querySelector("#e-video")?.readyState >= 1 && document.querySelector("#e-op-open")');
    await sleep(1000);
    const old = await lines();
    const { roll } = await evalJs(`fetch('/api/content/${two.id}/takes').then((r) => r.json()).then((r) => r.data)`);
    const take = two.takes.find((x) => /yeh/i.test(x.words[0].text));
    const from = roll.takes.find((x) => x.id === take.id).from + take.words[0].start; // in the joined light copies
    await click(page, '#e-op-open');
    await until(`document.querySelector('${on('hear:result')}')`, 'the openings');
    await click(page, on('hear:result'));
    await plays();
    const at = await now();
    assert.ok(at > from - 0.4 && at < from + 1.6, `it starts at ${at}, the sentence is at ${from}`);
    await sleep(600);
    await shot(page, 'real-1280-two-takes');
    assert.match(await evalJs('document.querySelector("#e-cap").textContent'), /yeh|dekho|poora|hisaab/i);
    await until('document.querySelector("#e-video").paused', 'it ends by itself');
    await click(page, on('use:result'));
    await until('document.querySelector("#e-op-done")', 'used');
    await sleep(600);
    assert.match((await lines())[0], /^yeh dekho/i);
    assert.match((await lines())[1], /^namaste/i);
    await click(page, '#e-undo');
    await sleep(700);
    assert.deepEqual(await lines(), old);
  });
  await page.guards(1280);
});
