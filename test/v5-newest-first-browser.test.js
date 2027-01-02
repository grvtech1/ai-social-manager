// His words, 2 January: a film that came in as a draft was not seen under "Needs you", only by searching. Here the page is open in a window of his
// size, many old failures wait, and a finished film comes in from outside: it is the first row, in sight, and the card of Home.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateBrowser } from '../src/media/cdp.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const V = STRINGS.videos;

test('a finished film that comes in is the first row of "Needs you", in sight, and the card of Home', { skip, timeout: 180_000 }, async (t) => {
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const { paths } = await import('../src/config.js');
  const { openDatabase } = await import('../src/db/database.js');
  const { getSettings } = await import('../src/core/settings.js');
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { transition } = await import('../src/content/states.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  await seedW32();
  const inDb = (work) => { const db = openDatabase(paths.db); try { return work(db); } finally { db.close(); } };
  inDb((db) => { // all of it weeks old, the failures last
    for (const table of ['content_items', 'posts']) db.run(`UPDATE ${table} SET updated_at = '2026-11-05T10:00:00.000Z'`);
    db.run("UPDATE posts SET updated_at = '2026-12-01T10:00:00.000Z' WHERE state IN ('failed', 'missed')");
  });

  const server = await startW32Server(t);
  const page = await openBrowser(t, server);
  const window = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const first = (what) => page.evalJs(`(() => { const row = document.querySelector('.vgrid .vc'); return ${what}; })()`);
  await window(1280, 580);
  await page.go('#/videos', 'document.querySelectorAll(".vgrid .vc.vq").length > 3');
  assert.match(await first('row.querySelector(".chip").className'), /bad/, 'an old failure is first before the film comes in');

  // The same steps as the importer (src/riso/file/import-finished.js), from another process' place: the page is not told.
  const film = inDb((db) => {
    const title = 'The film of last night';
    const pkg = packageFromIdea(getIdea('agents-explained'), getSettings(db));
    const { id } = createContentItem(db, { title, series: 'fixture', pillar: 'news' });
    addVersion(db, id, { ...pkg, topic: { ...pkg.topic, title } }, { createdBy: 'test' });
    for (const state of ['scripted', 'rendered', 'review_required']) transition(db, id, state, { actor: 'test' });
    return id;
  });
  const isFilm = `document.querySelector('.vgrid .vc .vl')?.getAttribute('href') === '#/review/${film}'`;
  await page.wait(isFilm, 40_000);
  assert.equal(await first('row.querySelector(".chip").textContent'), V.note.review);
  assert.equal(await first('row.classList.contains("vq")'), false, 'it stands out');
  for (const [width, height] of [[1280, 580], [1440, 900], [390, 844]]) {
    await window(width, height);
    await page.evalJs('window.scrollTo(0, 0)');
    const inSight = await first('[".vname", ".chip", ".vl"].map((sel) => { const r = row.querySelector(sel).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })');
    assert.deepEqual(inSight, [true, true, true], `its name, its state and its button are in the window at ${width} x ${height}`);
    await page.guards(width);
    if (process.env.ASM_SHOTS_DIR) {
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      (await import('node:fs')).writeFileSync(`${process.env.ASM_SHOTS_DIR}/newest-videos-${width}.png`, Buffer.from(data, 'base64'));
    }
  }

  await window(1280, 580);
  await page.go('#/home', 'document.querySelector(".hnow .btn.y") !== null');
  assert.equal(await page.evalJs('document.querySelector(".hnow .btn.y").getAttribute("href")'), `#/review/${film}`);
  assert.equal(await page.evalJs('document.querySelector(".hnow .btn.y").getBoundingClientRect().bottom <= innerHeight'), true, 'its button is in the window');
  if (process.env.ASM_SHOTS_DIR) {
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    (await import('node:fs')).writeFileSync(`${process.env.ASM_SHOTS_DIR}/newest-home-1280.png`, Buffer.from(data, 'base64'));
  }
  assert.deepEqual(page.writes(), [], 'looking changes nothing');
});
