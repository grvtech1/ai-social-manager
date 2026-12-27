// Picture plan, "Split in two" and "Say it again" (row 5.7), in a real browser: asked before anything is sent, both halves shown,
// the change saved. Made-up video. Pictures for the eyes when ASM_SHOTS_DIR is set.
import './helpers.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { startKit, skip, click, answer, textOf, sleep } from './v5-ui3-browser-kit.mjs';
import { planVideo } from './plan-hold-helpers.js';

const WORDS = 'Open the notes app, then press the share button.';

async function prepare(db) {
  const v = planVideo({ db, fullAi: true });
  const pkg = v.pkg();
  const { addVersion } = await import('../src/content/store.js');
  addVersion(db, v.id, { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 1 ? { ...s, narration: WORDS, beats: [] } : s)) }, { createdBy: 'test' });
  return { videoId: v.id };
}

test('split a line in two and say one again, on a wide window and on a phone', { skip, timeout: 600_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page, shot } = kit;
  const { videoId } = kit.seed;
  let count; // the prints of the strip before anything is changed (the first scene stands apart from it)
  const prints = () => page.evalJs("document.querySelectorAll('.pl-strip .pl-print').length");
  const open = async (n) => {
    await page.go(`#/plan/${videoId}`, "!!document.querySelector('.pl-strip .pl-print')");
    await click(page, `[data-scene="${await page.evalJs(`document.querySelectorAll('.pl-strip .pl-print')[${n}].dataset.scene`)}"]`);
    await page.wait("!!document.querySelector('.pl-sheet')");
    await page.evalJs("document.querySelector('.pl-sheet [data-tool=split]').scrollIntoView({ block: 'center' })");
    await sleep(600);
  };

  for (const width of [1440, 390]) {
    await page.size(width);
    await open(0);
    count ??= await prints();
    await page.guards(width);
    await shot(`plan-tools-${width}`);
    await click(page, '[data-tool="split"]');
    await page.wait("!!document.querySelector('.pl-split')");
    await page.evalJs("document.querySelector('.pl-ask').scrollIntoView({ block: 'center' })");
    await shot(`plan-split-ask-${width}`);
    await sleep(600);
    await click(page, '[data-tool="word"][data-value="4"]');
    await page.wait("!!document.querySelector('.pl-halves')");
    await page.evalJs("document.querySelector('.pl-ask').scrollIntoView({ block: 'center' })");
    await page.guards(width);
    await shot(`plan-split-halves-${width}`);
    assert.match(await textOf(page, '.pl-halves'), /First line.*Open the notes app,.*Second line.*then press the share button\./s);
    await answer(page, '[data-plan-ask="no"]');
    await page.wait("!document.querySelector('.pl-split')");
  }
  assert.equal(await prints(), count, 'looking and saying no changes nothing');

  await page.size(1440);
  await open(0);
  await click(page, '[data-tool="split"]');
  await page.wait("!!document.querySelector('.pl-split')");
  await sleep(600);
  await click(page, '[data-tool="word"][data-value="4"]');
  await page.wait("!!document.querySelector('.pl-halves')");
  await sleep(600);
  await click(page, '[data-plan-ask="go"]');
  await page.wait(`document.querySelectorAll('.pl-strip .pl-print').length === ${count + 1}`);
  await shot('plan-split-done-1440');

  await open(0);
  await click(page, '[data-tool="twice"]');
  await page.wait("!!document.querySelector('[data-plan-ask=\"go\"]')");
  await page.evalJs("document.querySelector('.pl-ask').scrollIntoView({ block: 'center' })");
  await shot('plan-twice-ask-1440');
  await sleep(600);
  await click(page, '[data-plan-ask="go"]');
  await page.wait(`document.querySelectorAll('.pl-strip .pl-print').length === ${count + 2}`);
  await shot('plan-twice-done-1440');
});
