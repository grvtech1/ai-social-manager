// Settings > AI says in one sentence that a newer free model is there, and his press only marks the change. The model
// list is made up and answered in the browser: no AI is asked, nothing leaves the throw-away server.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-settings-ai-newer-browser.test.js
import assert from 'node:assert/strict';
import test from 'node:test';
import { skip, startKit, click, intercept, okJson, textOf, count, focused } from './v5-ui3-browser-kit.mjs';

const free = { inputPerMTok: 0, outputPerMTok: 0, freeTier: true };
const LIST = {
  provider: 'gemini', keySet: true, source: 'live', note: 'made up',
  models: [{ id: 'gemini-helium', price: free, newest: true }, { id: 'gemini-4-hydrogen', price: free }, { id: 'gemini-3.8-flash', price: free }],
};
const chosen = '(() => document.querySelector("#ai-model")?.value)()';

test('the newer free model: said, pressed, marked as not saved; nothing is written', { skip }, async (t) => {
  const { page, shot } = await startKit(t);
  await intercept(page, '*/api/ai/models*', () => okJson(LIST));
  // the second width leaves the page with the change still marked: Chrome asks before it goes, and this test says yes
  page.on('Page.javascriptDialogOpening', () => { page.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
  for (const width of [1440, 390]) {
    await page.size(width);
    await page.go('#/settings/ai', '!!document.querySelector(\'[data-ai="choice"]\')');
    if (!(await page.evalJs('document.querySelector(\'[data-ai="choice"][value="gemini"]\')?.checked'))) await click(page, '[data-ai="choice"][value="gemini"]');
    await page.wait('!!document.querySelector(\'[data-ai="newer"]\')');
    assert.match(await textOf(page, '.ai-model'), /A newer free model is ready: Gemini Helium/);
    assert.notEqual(await page.evalJs(chosen), 'gemini-helium', 'listing it changes nothing');
    await page.evalJs('document.querySelector(".ai-model").scrollIntoView({ block: "center" })');
    await shot(`settings-ai-newer-${width}`);

    await click(page, '[data-ai="newer"]');
    await page.wait('!document.querySelector(\'[data-ai="newer"]\')');
    assert.equal(await page.evalJs(chosen), 'gemini-helium');
    assert.equal(await count(page, '.ai-staged'), 1, 'it says the change is not saved yet');
    assert.match(await focused(page), /^select#ai-model/, 'focus stays by the choice');
    await shot(`settings-ai-newer-pressed-${width}`);
    await page.guards(width);
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.wait('location.href === "about:blank"'); // the question of leaving is answered before the next width opens
  }
  assert.deepEqual(page.writes(), [], 'nothing was saved without Save');
});
