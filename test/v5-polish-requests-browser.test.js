// Polish round (27 Dec): which answers each main page asks the server for when it opens cold. It prints the list (compare it
// with the same file run on the base branch) and holds the one rule: looking at a page writes nothing. All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startKit, skip } from './v5-ui3-browser-kit.mjs';

const PAGES = ['home', 'results', 'videos', 'calendar', 'comments', 'pictures'];
const ASKED = `performance.getEntriesByType('resource').filter((e) => e.initiatorType === 'fetch')
  .map((e) => new URL(e.name).pathname).filter((p) => p.startsWith('/api/')).sort()`;

test('the requests of each page, opened cold', { skip, timeout: 240_000 }, async (t) => {
  const { page } = await startKit(t);
  await page.size(1280);
  for (const name of PAGES) {
    await page.evalJs(`window.__old = 1; location.hash = '#/${name}'; location.reload()`); // the mark is gone in the new page
    await page.wait(`!window.__old && document.readyState === 'complete' && location.hash === '#/${name}' && document.querySelector('h1') !== null`);
    await new Promise((done) => setTimeout(done, 3000));
    const asked = await page.evalJs(ASKED);
    t.diagnostic(`REQUESTS ${name}: ${asked.length} ${asked.join(' ')}`);
  }
  assert.deepEqual(page.writes(), [], 'looking writes nothing');
});
