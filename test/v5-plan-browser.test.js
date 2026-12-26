// UI3 step 11: the picture plan in a real browser, on the seeded throw-away server with no worker (jobs stay queued, so they
// can be counted; nothing is rendered or sent). All videos, pages and words are made up. Each of the ten states at 1440 and
// 390; approving by keyboard and with a double press starts exactly one run; a change takes the approval back and starts none.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { paths } from '../src/config.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { planHash, sceneMarks } from '../src/content/plan-approval.js';
import { enqueue } from '../src/jobs/queue.js';
import { nowIso } from '../src/core/util.js';
import { fmt } from '../public/v5/strings/en.js';
import { PLAN } from '../public/v5/strings/en.plan.js';
import { startKit, skip, click, answer, intercept, sleep } from './v5-ui3-browser-kit.mjs';
import { planVideo } from './plan-hold-helpers.js';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: every job this test causes stays queued

/** A made-up web page picture: a white sheet with grey lines of "text" and one marked line. */
function pagePicture(file) {
  const [w, h] = [360, 640];
  const bar = (x, y, top, left, width, height) => x >= left && x < left + width && y >= top && y < top + height;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let c = [255, 255, 255];
      if (y < 44) c = [233, 236, 240];
      if (bar(x, y, 80, 28, 250, 26) || bar(x, y, 116, 28, 190, 26)) c = [40, 44, 52];
      for (let i = 0; i < 16; i += 1) if (bar(x, y, 180 + i * 26, 28, i % 3 === 2 ? 210 : 300, 9)) c = [168, 172, 180];
      if (bar(x, y, 274, 24, 312, 24)) c = [255, 232, 90];
      if (bar(x, y, 282, 30, 280, 8)) c = [90, 80, 30];
      raw.set(c, y * (w * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

function addPage(db, contentId, assetId, looked) {
  const file = path.join(paths.media, 'plan-test', `${assetId}.png`);
  pagePicture(file);
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, privacy_checked, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'tokens-explained.png', 'own', 'own', ?, ?, ?, ?)",
    assetId, file, looked ? 1 : 0, contentId, nowIso(), JSON.stringify({ words: [] }));
}

const LINES = [
  'Token kya hota hai, ek minute mein samjho.',
  'AI tumhare words ko chote pieces mein todta hai, aur har piece ka ek number hota hai.',
  'Ek token lagbhag chaar letters ka hota hai.',
  'Try it.',
  'Isliye lambi chat mein AI purani baatein bhool sakta hai, kyunki jagah khatam ho jaati hai.',
];

/** One made-up AI-voice video with a picture plan of five scenes: your card, a real page, two made cards, a short line. */
function makeVideo(db, title, { looked = true, plan = true, edit = null } = {}) {
  const v = planVideo({ db, fullAi: true });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', title, v.id);
  const stored = v.pkg();
  const assetId = `ast_${v.id}`;
  addPage(db, v.id, assetId, looked);
  const page = { sourceId: stored.sources[0]?.id, marks: [{ text: 'one token is about four letters' }], stamps: [], blurImages: true, coverFields: true };
  const pictures = [null, { kind: 'page', assetId, page }, { kind: 'motion', motion: { type: 'big', value: '4 letters', sub: 'about one token' } }, null,
    { kind: 'motion', motion: { type: 'rules', title: 'Why it forgets', items: [{ text: 'The chat gets long', missing: false }, { text: 'Old words drop out', missing: false }] } }];
  const scenes = stored.scenes.slice(0, 5).map((s, i) => ({ ...s, narration: LINES[i], ...(pictures[i] ? { broll: pictures[i], shot: 'cutaway' } : {}) }));
  const chosen = scenes.map((s, i) => ({ sceneId: s.id, kind: pictures[i]?.kind === 'motion' ? pictures[i].motion.type : pictures[i]?.kind ?? 'face', by: i === 2 ? 'owner' : 'rules', why: ['The hook needs your words big.', 'The source page says it.', 'One number to remember.', 'A short push to try.', 'Two reasons, side by side.'][i], notes: [] }));
  const pkg = { ...stored, scenes, storyboard: plan ? { ...stored.storyboard, scenes: chosen } : undefined };
  if (!plan) delete pkg.storyboard;
  addVersion(db, v.id, edit ? edit(pkg) : pkg, { createdBy: 'test' });
  return v.id;
}

/** The plan as it looks after his OK. */
const approved = (pkg) => ({ ...pkg, storyboard: { ...pkg.storyboard, approvedAt: nowIso(), approvedHash: planHash(pkg), approvedScenes: sceneMarks(pkg) } });
const thenChanged = (pkg) => {
  const before = approved(pkg);
  return { ...before, scenes: before.scenes.map((s, i) => (i === 2 ? { ...s, layout: 'split', shot: undefined } : s)) };
};

async function prepare(db) {
  const job = (type, contentId, status, error = null) => {
    const made = enqueue(db, { type, payload: { contentId } });
    db.run('UPDATE jobs SET status = ?, last_error = ?, finished_at = ? WHERE id = ?', status, error, status === 'failed' ? nowIso() : null, made.id);
  };
  const ids = {
    none: makeVideo(db, 'Tokens: no plan yet', { plan: false }),
    making: makeVideo(db, 'Tokens: plan on the way', { plan: false }),
    failed: makeVideo(db, 'Tokens: the plan failed', { plan: false }),
    ready: makeVideo(db, 'Token kya hota hai'),
    changed: makeVideo(db, 'Tokens: changed after OK', { edit: thenChanged }),
    look: makeVideo(db, 'Tokens: a page to check', { looked: false }),
    approved: makeVideo(db, 'Tokens: approved', { edit: approved }),
    working: makeVideo(db, 'Tokens: being made'),
    locked: makeVideo(db, 'Tokens: already approved video'),
    finished: makeVideo(db, 'Tokens: a finished file'),
    double: makeVideo(db, 'Tokens: double press'),
    lost: makeVideo(db, 'Tokens: lost reply'),
  };
  job('content.storyboard', ids.making, 'running');
  job('content.storyboard', ids.failed, 'failed', 'The AI did not answer. Try again in a few minutes.');
  job('content.render', ids.working, 'queued');
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", ids.locked);
  db.run("INSERT INTO renders (id, content_id, version_id, status, timings_json, created_at) VALUES ('rnd_plan_done', ?, ?, 'succeeded', ?, ?)",
    ids.finished, currentVersion(db, ids.finished).id, JSON.stringify({ imported: { by: 'test' } }), nowIso());
  return { ids };
}

const BUTTON = Object.freeze({
  none: PLAN.button.none, making: PLAN.button.making, failed: PLAN.button.failed, ready: PLAN.button.approve, changed: PLAN.button.approve,
  look: PLAN.button.look, approved: PLAN.button.approved, working: PLAN.button.approve, locked: PLAN.button.approve, finished: PLAN.button.approve,
});

const q = JSON.stringify;
const textOf = (page, selector) => page.evalJs(`document.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
const RUNS = "SELECT COUNT(*) AS n FROM jobs WHERE type IN ('content.render', 'voice.run', 'aiclips.dispatch')";

test('the picture plan: every state, approving once, changing a scene', { skip, timeout: 600_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page, shot } = kit;
  const { ids } = kit.seed;
  const runs = () => kit.db(RUNS)[0].n;
  const open = (id) => page.go(`#/plan/${id}`, "!!document.querySelector('.pl-body') && !!document.querySelector('.vt')?.textContent");
  const mainInView = () => page.evalJs("(() => { const r = document.querySelector('.pl-dock .btn.y').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; })()");

  for (const width of [1440, 390]) {
    await page.size(width);
    for (const [state, label] of Object.entries(BUTTON)) {
      await open(ids[state]);
      assert.equal(await page.evalJs("document.querySelector('.pl-body').dataset.state"), state, `${state} at ${width}`);
      assert.equal(await textOf(page, '.pl-dock .btn.y'), label, `${state} button at ${width}`);
      assert.ok((await textOf(page, '.pl-note')).length > 10, `${state} says what is going on`);
      assert.ok(await mainInView(), `${state}: the main button is in view without scrolling at ${width}`);
      if (width === 390 && state === 'ready') assert.ok(await page.evalJs("document.querySelector('.pl-shot.first .pl-say').getBoundingClientRect().bottom <= document.querySelector('.pl-dock').getBoundingClientRect().top"), 'scene 1 and its words are in sight above the bar');
      await page.guards(width);
      await shot(`state-${state}-${width}`);
    }
  }
  const nothingStarted = runs();
  assert.equal(nothingStarted, 1, 'only the render the test put there for the "working" state');

  // Wide: the check, or the open scene, stands beside the prints with the button under it, and nothing lies on anything.
  const apart = () => page.evalJs("(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(); return box('.pl-dock').top >= box('.pl-panel').bottom - 1 && box('.pl-side').left >= box('.pl-board').right - 1; })()");
  for (const width of [1440, 1280]) {
    await page.size(width);
    await open(ids.ready);
    assert.ok(await apart(), `side column at ${width}`);
    await page.guards(width);
    await shot(`ready-first-screen-${width}`);
  }

  // The chosen scene opens beside the prints (wide) or right under its print (phone); Escape closes it and the focus goes back.
  for (const width of [1440, 390]) {
    await page.size(width);
    await open(ids.ready);
    const third = await page.evalJs("document.querySelectorAll('.pl-strip .pl-print')[1].dataset.scene");
    await click(page, `[data-scene="${third}"]`);
    await page.wait("!!document.querySelector('.pl-sheet')");
    if (width === 390) assert.ok(await page.evalJs("document.querySelector('.pl-sheet').getBoundingClientRect().top >= document.querySelector('.pl-strip .pl-shot.on').getBoundingClientRect().bottom"), 'the sheet is under its print');
    else {
      assert.ok(await apart(), 'the button does not lie on the sheet');
      assert.equal(await page.evalJs('document.activeElement.dataset.plan'), 'close', 'the keyboard goes to the sheet');
      assert.ok(await mainInView());
    }
    await page.guards(width);
    await shot(`sheet-card-${width}`);
    await sleep(500);
    await click(page, '[data-tool="out"]');
    await page.wait("!!document.querySelector('[data-plan-ask=\"go\"]')");
    await shot(`take-out-ask-${width}`);
    await answer(page, '[data-plan-ask="no"]');
    await page.key('Escape', 'Escape', 27);
    await page.wait("!document.querySelector('.pl-sheet')");
    assert.equal(await page.evalJs('document.activeElement.dataset.scene'), third);
  }
  await page.size(1440);
  await open(ids.ready);
  await click(page, '.pl-one [data-scene]');
  await page.wait("!!document.querySelector('.pl-sheet')");
  await shot('sheet-scene1-1440');

  // Words on a card: typed, saved, shown after the redraw.
  await open(ids.ready);
  await sleep(500);
  await click(page, '.pl-strip li:nth-child(2) .pl-print');
  await page.wait("!!document.querySelector('input[name=\"value\"]')");
  await page.evalJs("(() => { const i = document.querySelector('input[name=\"value\"]'); i.focus(); i.select(); })()");
  await page.send('Input.insertText', { text: 'Four letters' });
  await sleep(500);
  // Typed, not saved, then Approve: no question, the words are asked for first.
  await click(page, '.pl-dock [data-plan="approve"]');
  await page.wait(`document.querySelector('.pl-said')?.textContent === ${q(fmt(PLAN.tools.unsaved, { n: 3 }))}`);
  assert.equal(await page.evalJs("!!document.querySelector('[data-plan-ask]')"), false);
  assert.equal(await page.evalJs('document.activeElement?.dataset.focus'), 'save-words');
  await shot('unsaved-words-1440');
  await sleep(500);
  await click(page, '[data-tool="save"]');
  await page.wait(`document.querySelector('.pl-said')?.textContent === ${q(PLAN.saved)}`);
  assert.equal(await page.evalJs("document.querySelector('input[name=\"value\"]').value"), 'Four letters');
  assert.equal(runs(), nothingStarted, 'a change starts nothing before his OK');
  // The same words again: nothing is saved, and the page says so.
  await sleep(500);
  await click(page, '[data-tool="save"]');
  await page.wait(`document.querySelector('.pl-said')?.textContent === ${q(PLAN.nothing)}`);

  // A change on an approved plan: a new version, the stamp is gone, the line names the scene, nothing is made.
  await open(ids.approved);
  assert.equal(await page.evalJs("!!document.querySelector('.pl-stamp')"), true);
  await sleep(500);
  await click(page, '.pl-strip li:nth-child(1) .pl-print');
  await page.wait("!!document.querySelector('[data-tool=\"place\"]') || !!document.querySelector('[data-tool=\"down\"]')");
  await sleep(500);
  await click(page, '[data-tool="down"]');
  await page.wait("document.querySelector('.pl-body').dataset.state === 'changed'");
  assert.equal(await page.evalJs("!!document.querySelector('.pl-stamp')"), false);
  assert.match(await textOf(page, '.pl-note'), /order of the scenes changed|changed/);
  assert.equal(runs(), nothingStarted, 'no render after a change');
  await shot('after-change-1440');

  // Keyboard alone, from My videos to the approval: one run, and a second Enter adds none.
  await page.go('#/videos', `!!document.querySelector('a[href="#/plan/${ids.ready}"]')`);
  await page.evalJs(`document.querySelector('a[href="#/plan/${ids.ready}"]').focus()`);
  await page.key('Enter', 'Enter', 13);
  await page.wait("!!document.querySelector('.pl-dock [data-plan=\"approve\"]')");
  for (let i = 0; i < 40 && !(await page.evalJs("document.activeElement?.dataset?.plan === 'approve'")); i += 1) await page.key('Tab', 'Tab', 9);
  assert.equal(await page.evalJs('document.activeElement.dataset.plan'), 'approve', 'Tab reaches the main button');
  await sleep(500);
  await page.key('Enter', 'Enter', 13);
  await page.wait("document.activeElement?.dataset?.planAsk === 'no'");
  await shot('approve-ask-1440');
  await sleep(500);
  await page.key('Tab', 'Tab', 9);
  assert.equal(await page.evalJs('document.activeElement.dataset.planAsk'), 'go');
  await page.key('Enter', 'Enter', 13);
  await page.key('Enter', 'Enter', 13);
  await page.wait("document.querySelector('.pl-body').dataset.state !== 'ready' || !!document.querySelector('.pl-said')");
  await sleep(1500);
  assert.equal(runs(), nothingStarted + 1, 'exactly one run for one approval');
  await shot('after-approve-1440');

  // A double press on a phone, then a second tab with the old version: still one.
  await page.size(390);
  await open(ids.double);
  const version = kit.db('SELECT current_version_id AS v FROM content_items WHERE id = ?', ids.double)[0].v;
  await sleep(500);
  await click(page, '[data-plan="approve"]');
  await page.wait("!!document.querySelector('[data-plan-ask=\"go\"]')");
  await shot('approve-ask-390');
  await answer(page, '[data-plan-ask="go"]');
  await page.evalJs("document.querySelector('[data-plan-ask=\"go\"]')?.click()");
  await page.wait("!document.querySelector('[data-plan-ask]')");
  await sleep(1500);
  assert.equal(runs(), nothingStarted + 2);
  await page.evalJs(`fetch('/api/content/${ids.double}/storyboard/approve', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]').content }, body: JSON.stringify({ versionId: ${q(version)} }) }).then((r) => r.status)`);
  assert.equal(runs(), nothingStarted + 2, 'the second tab starts nothing');
  await shot('after-approve-390');

  // The page's privacy look sits at its scene and unlocks the button.
  await page.size(1440);
  await open(ids.look);
  await shot('privacy-before-1440');
  await sleep(500);
  await click(page, '[data-plan="looked"]');
  await page.wait("document.querySelector('.pl-body').dataset.state === 'ready'");
  assert.equal(await textOf(page, '.pl-dock .btn.y'), PLAN.button.approve);

  // A lost reply: the plan is read again, the words say so, and nothing is sent again.
  await open(ids.lost);
  const sent = [];
  await intercept(page, '*storyboard/approve', (request) => { sent.push(request.url); return { status: 500, json: { ok: false, error: {} } }; });
  await sleep(500);
  await click(page, '[data-plan="approve"]');
  await page.wait("!!document.querySelector('[data-plan-ask=\"go\"]')");
  await answer(page, '[data-plan-ask="go"]');
  await page.wait(`document.querySelector('.pl-said')?.textContent === ${q(PLAN.lost)}`);
  await sleep(1500);
  assert.equal(sent.length, 1);
  assert.equal(await textOf(page, '.pl-dock .btn.y'), PLAN.button.approve);
  await shot('lost-reply-1440');
});
