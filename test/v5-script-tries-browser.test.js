// UI3, Script screen in a real browser at 1440 and 390 px: earlier versions, other ways to say a line, "What was wrong?" and two new scripts beside his
// own. The seeded throw-away server (test/v5-ui3-browser-kit.mjs) answers everything itself; only who may be asked and what the two AIs write are made up
// here (it has no keys and no worker), and they go through the app's own compare job. All data is synthetic, nothing reaches a network.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-script-tries-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves tries-<state>-<width>.jpg. Expected time: about 90 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, startKit, answer, click, count, focused, intercept, okJson, textOf } from './v5-ui3-browser-kit.mjs';
import { fakeSecrets, json, routedFetch } from './ai-leg-helpers.js';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { openDatabase } from '../src/db/database.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { comparePlanFor, runCompareJob, startCompare } from '../src/jobs/compare-job.js';
import { newId, nowIso } from '../src/core/util.js';
import { OLD as O, TWO as T, WAYS as W } from '../public/v5/strings/en.script-tries.js';

const WIDTHS = [1440, 390];
const PLANNED = 'document.querySelectorAll(".ln").length > 1 && [...document.querySelectorAll(".ln [data-tag]")].every((b) => b.dataset.look || b.disabled) && !document.querySelector(".pick-note[role=status]")?.textContent.includes("Picking")';
const flat = (s) => String(s).replace(/\s+/g, ' ').trim();

// a made-up tool and a made-up script about it
const NOW = ['Lambi PDF padhne ka time nahi hai?', 'PageBuddy mein file daalo, 2 minute mein chhote notes ban jaate hain.', 'Har note ke saath page number aata hai, taaki aap khud check kar sako.',
  'Galat lage to us line par tap karo, asli page khul jaata hai.', 'Free plan mein roz 3 files milti hain, card nahi lagta.', 'Exam ke liye wahi notes quiz ban jaate hain.', 'Save kar lo, agli lambi PDF par kaam aayega.'];
const FIRST = [NOW[0], 'Is tool mein file daalo aur notes le lo.', NOW[2], 'Free plan mein roz 3 files milti hain.', 'Yeh sach mein bahut powerful tool hai.', NOW[6]];
const ANSWER = JSON.parse(fs.readFileSync(new URL('./fixtures/php2shell-script.json', import.meta.url), 'utf8'));
const whole = (title, lines) => ({ ...ANSWER, claims: [{ id: 'c1', text: 'PageBuddy makes notes in 2 minutes.', type: 'confirmed_fact', sourceIds: ['s2'] }], scenes: ANSWER.scenes.map((s, i) => ({ ...s, narration: lines[i], claimIds: i === 1 ? ['c1'] : [] })), youtube: { ...ANSWER.youtube, title } });
const SCRIPTS = [whole('80 page ki PDF, 2 minute ke notes', ['Kal exam hai aur 80 page ki PDF baaki hai?', NOW[1], 'Har note ke neeche page number likha hota hai, to aap khud check kar lo.', NOW[4], NOW[6]]),
  whole('PDF se quiz kaise banaye', ['PDF kholte hi neend aa jaati hai?', 'Ek tool hai jo lambi file ko chhoti list bana deta hai.', 'Aap sawaal poochho, jawab page number ke saath milta hai.', 'Phir usi list se quiz bana lo aur khud ko test karo.', 'Kis subject ke notes sabse lambe hain? Comment mein likho.'])];
const LINE = (narration) => ({ narration, visual: { type: 'title', headline: 'Notes in minutes' }, claimIds: [], why: 'x' });
const WAYS = [LINE('File daalo PageBuddy mein, 2 minute mein chhote notes taiyaar.'), LINE('PageBuddy mein file daalo aur 5 minute mein poore notes le lo.')];

const withLines = (pkg, lines) => ({ ...pkg, presenter: { mode: 'none' }, voice: { engine: 'kokoro' }, scenes: lines.map((narration, i) => ({ ...(pkg.scenes[i] ?? pkg.scenes.at(-1)), id: `l${i + 1}`, narration, claimIds: [] })) });

/** For each width one video with four versions (the third one had his OK), and one with an OK and a waiting post. */
function prepare(db, seed) {
  const ids = [seed.review.narration.shut, seed.review.clone.shut];
  for (const id of ids) {
    const { package: pkg } = currentVersion(db, id);
    const add = (lines, by, note) => addVersion(db, id, withLines(pkg, lines), { createdBy: by, note });
    add(FIRST, 'ai:gemini/made-up', 'Script drafted by AI');
    const ok = add([...FIRST.slice(0, 4), NOW[4], NOW[5], NOW[6]], 'owner', 'One line changed by hand');
    const render = db.get('SELECT id, video_sha256 FROM renders WHERE content_id = ? LIMIT 1', id);
    db.run('INSERT INTO approvals (id,content_id,version_id,render_id,content_hash,video_sha256,decision,reviewer,created_at) VALUES (?,?,?,?,?,?,?,?,?)', newId('apr'), id, ok.id, render.id, ok.content_hash, render.video_sha256, 'approved', 'fixture', nowIso());
    db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', ok.id, id);
    add(NOW, 'ai:gemini/made-up', 'Regenerated: Easy words, please.');
  }
  const waiting = db.get('SELECT content_id AS id FROM posts WHERE id = ?', seed.states.scheduled).id;
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(withLines(currentVersion(db, waiting).package, NOW)), currentVersion(db, waiting).id);
  return { ids, waiting };
}

/** One JPG of the part of the page that `selector` names (with a margin), only when ASM_SHOTS_DIR is set. */
async function shoot(page, name, selector) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  const at = await page.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { y: r.top + scrollY, h: r.height, w: innerWidth }; })()`);
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: true, clip: { x: 0, y: Math.max(0, at.y - 60), width: at.w, height: at.h + 110, scale: 1 } });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `tries-${name}.jpg`), Buffer.from(image.data, 'base64'));
}

test('Script: earlier versions, other ways, what was wrong, and two new scripts, in a real browser', { skip, timeout: 420_000 }, async (t) => {
  const { seed, page } = await startKit(t, { prepare });
  const db = openDatabase(paths.db);
  t.after(() => db.close());
  const ai = { db, settings: getSettings(db), secrets: fakeSecrets(['gemini_api_key', 'openrouter_api_key']) };
  const started = [];
  const web = await intercept(page, '*/api/ai/compare*', (request) => {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname.endsWith('/plan')) return okJson(comparePlanFor({ ...ai, ...Object.fromEntries(url.searchParams) }));
    if (request.method !== 'POST' || !url.pathname.endsWith('/compare')) return null; // the runs, a run and his pick: the app itself
    const { runId, job, plan } = startCompare({ ...ai, ...JSON.parse(request.postData) });
    started.push({ runId, jobId: job.id });
    return { ...okJson({ runId, jobId: job.id, plan }), status: 202 };
  });
  t.after(() => web.off());
  const jobsDone = () => db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running')");
  /** The two AIs answer: the app's own job, with a made-up network. */
  async function aisAnswer(replies) {
    const reply = (data) => () => json(200, { model: 'x', choices: [{ message: { content: JSON.stringify(data) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    const real = globalThis.fetch;
    globalThis.fetch = routedFetch([['generativelanguage.googleapis.com', reply(replies[0])], ['openrouter.ai', reply(replies[1])]]);
    try { await runCompareJob({ ...ai, runId: started.at(-1).runId, order: (list) => list }); } finally { globalThis.fetch = real; }
    jobsDone();
  }
  const openScript = async (id, width) => {
    await page.size(width);
    await page.go(`#/script/${id}`, `!document.getElementById("view").hasAttribute("aria-busy") && (${PLANNED})`);
  };
  const tidy = async (width, inside) => {
    assert.equal(await page.evalJs('document.documentElement.scrollWidth <= innerWidth'), true, `no sideways scroll at ${width}`);
    // rounded: a button that still slides back from its hover place is 43.99999 px high
    const small = await page.evalJs(`[...document.querySelectorAll('${inside} button, ${inside} input')].filter((e) => e.getClientRects().length && Math.round(e.getBoundingClientRect().height) < ${width < 640 ? 44 : 40}).map((e) => e.outerHTML.slice(0, 90))`);
    assert.deepEqual(small, [], `every control is high enough at ${width}`);
  };
  const words = (id) => currentVersion(db, id).package.scenes.map((s) => s.narration);

  for (const [i, width] of WIDTHS.entries()) {
    const id = seed.ids[i];

    await t.test(`${width}: other ways to say a line`, async () => {
      await openScript(id, width);
      await shoot(page, `page-${width}`, '.script-page');
      const asked = started.length;
      await click(page, '[data-ways-open="l2"]');
      await page.wait('document.querySelector("[data-ways=ask]") !== null');
      assert.equal(await focused(page), 'div[data-hold=waysp]');
      assert.match(flat(await textOf(page, '.ways')), /Gemini and OpenRouter/);
      await click(page, '[data-ways-pick="short"]');
      await tidy(width, '.ways');
      await shoot(page, `ways-ready-${width}`, '.ways');
      assert.equal(started.length, asked, 'nothing is asked before the press');
      await click(page, '[data-ways="ask"]');
      await page.wait('document.querySelector(".ways-busy") !== null');
      assert.equal(started.length, asked + 1);
      await shoot(page, `ways-writing-${width}`, '.ways');
      await aisAnswer(WAYS);
      await page.wait('document.querySelectorAll(".ways-strip").length === 2', 15_000);
      assert.match(flat(await textOf(page, '.ways-fact')), /5 minute/, 'the changed figure is named');
      await tidy(width, '.ways');
      await shoot(page, `ways-results-${width}`, '.ways');
      await click(page, '[data-ways-take="B"]');
      await page.wait('document.querySelector(".confirm[data-hold=ways]") !== null');
      await shoot(page, `ways-question-${width}`, '.ways');
      await answer(page, '[data-ways="cancel"]');
      assert.deepEqual(words(id), NOW, 'nothing changed');
      await answer(page, '[data-ways-take="A"]');
      await page.wait('document.querySelector(".ways-done") !== null');
      assert.equal(words(id)[1], WAYS[0].narration);
      await page.wait('document.querySelector("[data-line=l2] [data-tag]").dataset.look'); // its look is there again, he need not pick one
    });

    await t.test(`${width}: what was wrong, and the rule only after "Yes, remember"`, async () => {
      jobsDone();
      const page0 = '.tell';
      await page.wait('document.querySelector(".tell") !== null');
      await tidy(width, page0);
      await shoot(page, `tell-ask-${width}`, '[data-line="l2"]');
      const rules = () => db.all("SELECT key FROM learned_rules WHERE status = 'confirmed'").length;
      const before = rules();
      await click(page, '[data-tell-tag="length"]');
      await page.wait('document.querySelector("[data-tell-yes]") !== null');
      assert.equal(rules(), before, 'shown in words first');
      await tidy(width, page0);
      await shoot(page, `tell-rule-${width}`, page0);
      await answer(page, '[data-tell-yes]');
      await page.wait('document.querySelector("[data-tell-undo]") !== null');
      assert.equal(rules(), before + 1);
      await shoot(page, `tell-kept-${width}`, page0);
      await answer(page, '[data-tell-undo]');
      await page.wait('document.querySelector("[data-tell-undo]") === null');
      assert.equal(rules(), before);
      await answer(page, '[data-ways="undo"]');
      await page.wait(`document.querySelector(".ways-done")?.innerText.includes(${JSON.stringify(W.undone.slice(0, 18))})`);
      assert.deepEqual(words(id), NOW);
    });

    await t.test(`${width}: two new scripts beside his own`, async () => {
      jobsDone();
      await openScript(id, width);
      await click(page, '[data-two="open"]');
      await page.wait('document.querySelector("[data-two=ask]") !== null');
      await tidy(width, '.two');
      await shoot(page, `two-ready-${width}`, '.two');
      const asked = started.length;
      await click(page, '[data-two="ask"]');
      await page.wait('document.querySelector(".two .ways-busy") !== null');
      assert.equal(started.length, asked + 1);
      await shoot(page, `two-writing-${width}`, '.two');
      await aisAnswer(SCRIPTS);
      await page.wait('document.querySelectorAll(".two-sheet").length === 3', 15_000);
      assert.ok(!/Gemini|OpenRouter/.test(await textOf(page, '.two')), 'the names are hidden');
      const boxes = await page.evalJs('[...document.querySelectorAll(".two-sheet")].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; })');
      assert.equal(new Set(boxes.map(([, top]) => top)).size, width > 640 ? 1 : 3, 'side by side, and one under the other on a phone');
      await tidy(width, '.two');
      await shoot(page, `two-results-${width}`, '.two');
      await click(page, '[data-two-take="A"]');
      await page.wait('document.querySelector(".confirm[data-hold=two]") !== null');
      await shoot(page, `two-question-${width}`, '.two');
      await page.evalJs('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
      await page.wait('document.querySelector(".confirm[data-hold=two]") === null');
      assert.equal(await focused(page), 'button[data-twoTake=A]');
      assert.deepEqual(words(id), NOW);
      if (i === 0) {
        await answer(page, '[data-two-take="A"]');
        await answer(page, '[data-two="confirm"]');
        await page.wait('document.querySelector(".two-page .say") !== null');
        assert.deepEqual(words(id), SCRIPTS[0].scenes.map((s) => s.narration));
        assert.match(await textOf(page, '.two-page .say'), /Gemini wrote it/);
      } else {
        await answer(page, '[data-two="none"]');
        await page.wait('document.querySelector(".two .tell") !== null');
        assert.equal(await textOf(page, '.two-page .say'), T.doneNone);
        assert.deepEqual(words(id), NOW);
      }
      await tidy(width, '.two');
      await shoot(page, `two-done-${width}`, '.two');
    });

    await t.test(`${width}: earlier versions, one laid open, and brought back`, async () => {
      jobsDone();
      await openScript(id, width);
      await click(page, '[data-old="toggle"]');
      await page.wait('document.querySelectorAll(".oldv-row").length > 2');
      await tidy(width, '.oldv');
      await shoot(page, `old-list-${width}`, '.oldv');
      const look = await page.evalJs('[...document.querySelectorAll("[data-old-look]")].at(-1).dataset.oldLook');
      await click(page, `[data-old-look="${look}"]`);
      await page.wait('document.querySelector(".oldv-sheet") !== null');
      await tidy(width, '.oldv');
      await shoot(page, `old-look-${width}`, '.oldv');
      await click(page, '[data-old="back"]');
      await page.wait('document.querySelector(".confirm[data-hold=old]") !== null');
      await shoot(page, `old-question-${width}`, '.oldv');
      const kept = words(id);
      await answer(page, '[data-old="confirm"]');
      await page.wait('document.querySelector(".oldv-page > .say") !== null');
      assert.notDeepEqual(words(id), kept);
      await tidy(width, '.oldv');
      await shoot(page, `old-back-${width}`, '.oldv');
    });
  }

  await t.test('a video with an OK and a waiting post: every way to change the words says so first', async () => {
    await openScript(seed.waiting, 1440);
    await click(page, '[data-two="open"]');
    await page.wait('document.querySelector("[data-two=ask]") !== null');
    await click(page, '[data-two="ask"]');
    await page.wait('document.querySelector(".two .ways-busy") !== null');
    await aisAnswer(SCRIPTS);
    await page.wait('document.querySelectorAll(".two-sheet").length === 3', 15_000);
    await click(page, '[data-two-take="B"]');
    await page.wait('document.querySelector(".confirm[data-hold=two]") !== null');
    const said = flat(await textOf(page, '.confirm[data-hold=two]'));
    assert.ok(said.includes(O.confirm.approved.trim()) && said.includes(O.confirm.scheduled.trim()), said);
    await answer(page, '[data-two="confirm"]');
    await page.wait('document.querySelector(".two-page .say") !== null');
    assert.ok(flat(await textOf(page, '.two-page .say')).includes(O.postStopped.trim()));
    await shoot(page, 'two-post-stopped-1440', '.two');
  });

  assert.equal(await count(page, '.ln'), 5);
});
