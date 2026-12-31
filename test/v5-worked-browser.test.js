// The "what worked" line on Ideas in a real browser, at the owner's window, a desktop and a phone: there when a side is clearly
// ahead, nothing at all when it is not, and the stories never wait for it. Made-up stories, videos and numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startKit, skip, click, intercept, count, rectOf, textOf, sleep } from './v5-ui3-browser-kit.mjs';
import { addVideo, ago, at, face, voice } from './results-helpers.js';

const SIZES = [[1280, 580], [1440, 900], [390, 844]];
const READY = `!!document.querySelector('.cut-lead .btn.y')`; // the first story itself: the grey shape of a page still loading is a .cut-lead too
const LINE = '.id-worked';
const HERE = `!!document.querySelector('${LINE}')`;
const SAID = 'On YouTube your own camera videos were seen more: typically 284 views against 35 in the first 3 days (9 and 10 videos). See the numbers';

const STORIES = [
  ['i1', 'ai_use', 'Parrot app now reads restaurant menus aloud in eleven languages', 0.82],
  ['i2', 'ai_trick', 'Lantern translates shop signboards with the internet switched off', 0.74],
  ['i3', 'ai_use', 'Kettle plans a week of meals from what is already in your kitchen', 0.69],
  ['i4', 'ai_trick', 'Compass explains a phone bill line by line', 0.63],
];

function prepare(db) {
  db.run('DELETE FROM metric_observations'); // the seed's own numbers go: the two sides below are then the only ones counted
  const value = (v) => ({ value: v, weight: 0.14, reason: 'r' });
  for (const [id, lane, title, score] of STORIES) {
    db.run('INSERT INTO evidence (id,url,publisher,title,summary,published_at,retrieved_at,claims_json,trust_tier,is_vendor,status) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      `${id}-a`, `https://news.acme.example/${id}`, 'Lantern News', title, 'A made-up story.', ago(5), ago(1), JSON.stringify([{ text: 'It is free on phones.', type: 'confirmed_fact' }]), 'primary', 0, 'active');
    db.run('INSERT INTO topics (id,title,pillar,kind,status,score,score_breakdown_json,demand_json,evidence_ids_json,origin,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, title, 'news', 'time_sensitive', 'candidate', score, JSON.stringify({ channelFit: value(0.9), freshness: value(0.9), evidenceStrength: value(0.8), demand: value(0.4) }),
      JSON.stringify({ fit: { lane } }), JSON.stringify([`${id}-a`]), 'research', ago(-72), ago(5), ago(1));
  }
  const made = (content, from, n) => Array.from({ length: n }, (_, i) => addVideo(db, { platform: 'youtube', content: content(), readings: [at('views', from + i, 72)] }));
  made(face, 280, 9);
  made(voice, 30, 10);
}

test('Ideas: one line about what worked, or none; three windows', { skip, timeout: 240_000 }, async (t) => {
  const { page, db } = await startKit(t, { prepare });
  const size = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  // what he sees without scrolling
  const glance = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    await sleep(450); // the cuttings are laid down
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };

  await t.test('the stories stand while the line is still being read', async () => {
    const line = await intercept(page, '*/api/learning/worked', () => 'hold');
    await size(SIZES[0]);
    await page.go('#/ideas', READY);
    for (let i = 0; i < 100 && !line.held.length; i += 1) await sleep(100);
    assert.equal(line.held.length, 1, 'asked for once');
    assert.equal(await count(page, LINE), 0);
    await line.release();
    await page.wait(HERE);
    await line.off();
  });

  const ends = {}; // where the first button ends with the line, for each window
  await t.test('with a clear side: the line, above the stories, with the way to the numbers', async () => {
    for (const [width, height] of SIZES) {
      await size([width, height]);
      await page.go('#/ideas', READY);
      if (width < 600) {
        // come late, it would push the button from under his finger: a phone shows it from the next visit on
        await page.evalJs(`fetch('/api/learning/worked').then((r) => r.json())`);
        await sleep(450);
        assert.equal(await count(page, LINE), 0, `${width}: nothing moves under his finger`);
        await page.evalJs(`location.hash = '#/videos'`);
        await page.wait(`!document.querySelector('.cut-lead')`);
        await page.evalJs(`location.hash = '#/ideas'`);
      }
      await page.wait(`${HERE} && ${READY} && !document.querySelector('.lay')`); // the cuttings have been laid down
      assert.equal((await textOf(page, LINE)).replace(/\s+/g, ' ').trim(), SAID);
      const [line, lead, main, link] = await Promise.all([LINE, '.cut-lead', '.cut-lead .btn.y', `${LINE} a`].map((s) => rectOf(page, s)));
      assert.ok(line.y + line.h <= lead.y, `${width}: above the first story (${line.y + line.h} over ${lead.y})`);
      ends[width] = Math.round(main.y + main.h);
      t.diagnostic(`${width}x${height}: line ${Math.round(line.w)} by ${Math.round(line.h)} px, the first button ends at ${ends[width]}`);
      if (width < 600) {
        const next = await rectOf(page, '.id-head .btn');
        assert.ok(link.y + link.h <= next.y, `${width}: the link's room for a finger ends above the button (${link.y + link.h} over ${next.y})`);
        assert.ok(link.h >= 44, `${width}: a finger can press the link (${link.h})`);
        const row = await page.evalJs(`parseFloat(getComputedStyle(document.querySelector('${LINE}')).lineHeight)`);
        assert.ok(Math.abs(line.h / row - Math.round(line.h / row)) < 0.1, `${width}: the link does not push its row down (${line.h} px, rows of ${row})`);
      }
      await page.guards(width);
      await glance(`worked-with-${width}`);
    }
    await size(SIZES[0]);
    await page.go('#/ideas', READY);
    await page.wait(HERE);
    await click(page, `${LINE} a`);
    await page.wait(`!!document.querySelector('.ask-slip')`);
    assert.match(await textOf(page, '.ask-slip'), /Your own camera, or a made voice\?[\s\S]*284[\s\S]*9 videos[\s\S]*35[\s\S]*10 videos/);
    await glance('worked-numbers-1280');
  });

  await t.test('with nothing clear: no line and no empty room for one', async () => {
    db('DELETE FROM metric_observations');
    for (const [width, height] of SIZES) {
      await size([width, height]);
      await page.go('#/ideas', READY);
      // the server answers one at a time: after this answer the screen's own has come
      await page.evalJs(`fetch('/api/learning/worked').then((r) => r.json())`);
      await sleep(450);
      assert.equal(await count(page, LINE), 0);
      const main = await rectOf(page, '.cut-lead .btn.y');
      t.diagnostic(`${width}x${height} without: the first button ends at ${Math.round(main.y + main.h)}`);
      if (width >= 600) assert.equal(Math.round(main.y + main.h), ends[width], `${width}: the line moved no story down`);
      await page.guards(width);
      await glance(`worked-without-${width}`);
    }
  });
});
