// The Ideas screen in a real browser, against the throw-away server (no worker, offline). Every story, site and channel is invented.
// Answers that would read a page or start a job are given here at the network layer, so nothing leaves the laptop.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startKit, skip, click, answer, intercept, okJson, errorJson, textOf, count, rectOf, sleep, type } from './v5-ui3-browser-kit.mjs';
import { ownIdea } from '../public/v5/features/ideas/forms.model.js';
import { defaultSettings } from '../src/core/settings.js';

const HOUR = 3_600_000;
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
const q = (v) => JSON.stringify(v);

const STORIES = [
  { id: 'i1', lane: 'ai_use', title: 'Parrot app now reads restaurant menus aloud in eleven languages', score: 0.82, what: 'Point the camera at a menu and the phone reads each dish aloud. It works without signing in.', by: 'Acme Blog', hours: 5,
    facts: ['The reader works in eleven languages.', 'It needs no account.', 'It is free on phones.'], more: [['Lantern News', 'reputable', 0]] },
  { id: 'i2', lane: 'ai_trick', title: 'Lantern translates shop signboards with the internet switched off', score: 0.74, what: 'The translation model is small enough to stay on the phone.', by: 'Lantern Labs', hours: 9, facts: ['Signboards are translated on the phone itself.'], more: [['Field Notes', 'reputable', 0]] },
  { id: 'i3', lane: 'ai_use', title: 'Kettle plans a week of meals from what is already in your kitchen', score: 0.69, what: 'You type what you have and get seven dinners and one shopping list.', by: 'Kettle Weekly', hours: 14, facts: ['Seven dinners are planned at a time.'], tier: 'community' },
  { id: 'i4', lane: 'ai_trick', title: 'Compass explains a phone bill line by line', score: 0.63, what: 'Upload a bill and each charge is put in plain words.', by: 'Compass Company', hours: 20, facts: ['Each charge gets a plain explanation.'], vendor: 1 },
  { id: 'i5', lane: 'ai_safety', title: 'हार्बर अब स्पैम कॉल को फोन बजने से पहले रोक देता है', score: 0.58, what: 'कॉल आने से पहले ही जाँच होती है।', by: 'Harbor Hindi', hours: 26, facts: ['कॉल फोन बजने से पहले जाँची जाती है।'] },
  { id: 'i6', lane: 'ai_use', title: 'Meadow sorts ten years of school photos by child, by class and by the trip they were taken on, without anyone having to tag a single picture first', score: 0.55, what: 'A very long headline has to wrap without pushing anything off the page.', by: 'Meadow Journal', hours: 31, facts: ['Photos are grouped without tags.'] },
  { id: 'i7', lane: 'ai_trick', title: 'Quill turns a voice note into a polite email', score: 0.52, what: 'Speak the gist and get a draft you can edit.', by: 'Quill Blog', hours: 60, facts: ['A voice note becomes an email draft.'], disputed: true },
  { id: 'i8', lane: 'ai_impact', title: 'Orbit reminds you before a free trial starts charging', score: 0.41, what: 'It reads the date from the confirmation mail you forward.', by: 'Orbit Desk', hours: 8, facts: ['A reminder comes before the trial ends.'], tier: 'community' },
];

function prepare(db) {
  const value = (v) => ({ value: v, weight: 0.14, reason: 'r' });
  for (const s of STORIES) {
    const rows = [[`${s.id}-a`, s.by, s.tier ?? 'primary', s.vendor ?? 0, s.facts], ...(s.more ?? []).map(([publisher, tier, vendor], i) => [`${s.id}-b${i}`, publisher, tier, vendor, [s.facts[0]]])];
    for (const [id, publisher, tier, vendor, facts] of rows) {
      db.run('INSERT INTO evidence (id,url,publisher,title,summary,published_at,retrieved_at,claims_json,trust_tier,is_vendor,status,check_note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        id, `https://news.acme.example/${id}`, publisher, s.title, s.what, ago(s.hours), ago(1), JSON.stringify(facts.map((text) => ({ text, type: 'confirmed_fact' }))), tier, vendor,
        s.disputed ? 'disputed' : 'active', s.disputed ? 'Another site gives a different number.' : null);
    }
    db.run('INSERT INTO topics (id,title,pillar,kind,status,score,score_breakdown_json,demand_json,evidence_ids_json,origin,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      s.id, s.title, 'news', 'time_sensitive', 'candidate', s.score,
      JSON.stringify({ channelFit: value(0.9), freshness: value(s.hours > 40 ? 0.2 : 0.9), evidenceStrength: value(s.tier === 'community' ? 0.2 : 0.8), demand: value(0.4) }),
      JSON.stringify({ fit: { lane: s.lane } }), JSON.stringify(rows.map((r) => r[0])), 'research', ago(-72), ago(s.hours), ago(1));
  }
  const source = (id, name, last, status, enabled) => db.run('INSERT INTO sources (id,name,kind,url,publisher,trust_tier,enabled,last_fetched_at,last_status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, name, 'rss', `https://feeds.acme.example/${id}.xml`, name, 'primary', enabled, last, status, ago(200));
  source('s1', 'Acme Blog feed', ago(3), 'ok (12 items)', 1);
  source('s2', 'Lantern News feed', ago(3), 'error: HTTP 404', 1);
  source('s3', 'Kettle Weekly feed', null, null, 0);
  const draft = (id, title, question, takeaway) => db.run('INSERT INTO idea_drafts (id,idea_json,verification_json,status,origin,created_at) VALUES (?,?,?,?,?,?)', id, JSON.stringify(ownIdea({ title, first: question, points: [takeaway] }, defaultSettings()).idea), '{}', 'pending', 'refill', ago(4));
  draft('d1', 'Three phone settings that stop surprise charges', 'Why did my bill go up?', 'Turn off auto renew before the trial ends.');
  draft('d2', 'Make a shopping list from a photo of your fridge', 'What can I cook tonight?', 'Ask for dinners from what you already have.');
  const video = (id, channel, title, hours, views) => db.run('INSERT INTO competitor_videos (id,channel,video_id,title,published_at,views,fetched_at) VALUES (?,?,?,?,?,?,?)', id, channel, `vid-${id}`, title, ago(hours), views, ago(1));
  video('c1', 'Tinker Desk', 'I let a free app answer my spam calls for a week', 30, 84_000);
  video('c2', 'Tinker Desk', 'The photo trick nobody showed me', 70, 9_000);
  video('c3', 'Tinker Desk', 'Offline translation, tested on real signs', 100, 11_000);
  video('c4', 'Tinker Desk', 'A shopping list from one photo', 130, 8_000);
  video('c5', 'Small Bytes', 'Stop paying for trials you forgot', 50, 22_000);
  const snapshot = { fetchedAt: ago(2),
    google: { ok: true, items: [{ query: 'free trial reminder', trafficLabel: '20K+', startedAt: ago(6), news: [{ url: 'https://news.acme.example/g1', source: 'Acme Blog', title: 'Why trials catch people out' }] }, { query: 'menu translator', trafficLabel: '5K+', startedAt: ago(9), news: [] }] },
    gnews: { ok: true, items: [{ title: 'Phone makers add call screening for more languages', url: 'https://news.acme.example/n1', source: 'Lantern News', sites: 4, publishedAt: ago(3) }] },
    youtube: { ok: true, items: [{ title: 'Five offline tools I use daily', url: 'https://video.acme.example/y1', channel: 'Tinker Desk', views: 120_000, publishedAt: ago(20) }] } };
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)', 'trending_snapshot', JSON.stringify(snapshot), ago(2));
  db.run('INSERT INTO research_runs (id,started_at,finished_at,status,stats_json) VALUES (?,?,?,?,?)', 'run-1', ago(3), ago(3), 'succeeded', JSON.stringify({ topicsCreated: 4, failedSources: ['Lantern News feed'] }));
}

const CUT = (id) => `[data-story="${id}"]`;
const READY = `!!document.querySelector('.cut-lead')`;

test('Ideas in a real browser: the board, the open story, the other views, keyboard, four widths', { skip, timeout: 300_000 }, async (t) => {
  const { page, shot, server } = await startKit(t, { prepare });
  const settle = () => sleep(450);
  const open = async (view, ready) => { await page.go(view === 'today' ? '#/ideas' : `#/ideas?view=${view}`, ready); await settle(); };
  const posts = (path) => page.writes().filter(([, url]) => url.includes(path));
  // what he sees without scrolling (the open story is a sheet over the window, so a whole-page picture would not show it truly)
  const glance = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };

  await t.test('1440: the board, one main button in sight, names for a screen reader', async () => {
    await page.size(1440);
    await open('today', READY);
    const main = await rectOf(page, '.cut-lead .btn.y');
    assert.ok(main && main.y + main.h < 900, `the main button is in sight (${main?.y})`);
    assert.equal(await count(page, '.id-page .btn.y'), 1, 'one main action');
    const box = await rectOf(page, '[data-focus="paste:url"]');
    assert.ok(box && box.y + box.h < 900, `"Paste a link" is in sight (${box?.y})`);
    assert.equal(await count(page, '.id-fold[aria-expanded="false"]'), 1, 'the weak stories are folded');
    assert.deepEqual(await page.evalJs(`[...document.querySelectorAll('.id-page button, .id-page a, .id-page input, .id-page select')].filter((e) => e.getClientRects().length && !(e.getAttribute('aria-label') || e.textContent.trim() || e.labels?.length || e.getAttribute('placeholder'))).map((e) => e.outerHTML.slice(0, 90))`), [], 'every control has a name');
    await page.guards(1440);
    await shot('today-1440');
    await page.size(1280);
    await settle();
    await page.guards(1280);
    await shot('today-1280');
    await page.size(1440);
  });

  await t.test('Later and Undo, then Not for me: nothing is sent while Undo is open', async () => {
    await open('today', READY);
    await page.evalJs(`document.querySelector(${q(CUT('i6'))}).focus()`);
    await click(page, `${CUT('i6')} [data-act="later"]`);
    await page.wait(`!document.querySelector(${q(CUT('i6'))}) && !!document.querySelector('[data-act="undo"]')`);
    await shot('later-undo-1440');
    await click(page, '[data-act="undo"]');
    await page.wait(`!!document.querySelector(${q(CUT('i6'))})`);
    await click(page, `${CUT('i2')} [data-act="nfm"]`);
    await page.wait(`!!document.querySelector('[data-act="drop"]')`);
    await shot('not-for-me-1440');
    await click(page, `[data-act="drop"][data-reason="Old news"]`);
    await page.wait(`!document.querySelector(${q(CUT('i2'))})`);
    assert.equal(posts('/dismiss').length, 0);
    await click(page, '[data-act="undo"]');
    await page.wait(`!!document.querySelector(${q(CUT('i2'))})`);
    assert.equal(posts('/dismiss').length, 0, 'undone: never sent');
  });

  await t.test('the open story: its own address, facts with their state, flag one, check them, close with Escape', async () => {
    await open('today', READY);
    await click(page, '.cut-lead h2 a');
    await page.wait(`location.hash.includes('id=i1') && !!document.querySelector('dialog.id-sheet[open] #sheet-h')`);
    assert.equal(await page.evalJs(`document.activeElement?.id`), 'sheet-h');
    await settle();
    await glance('story-1440');
    await click(page, '.id-sheet [data-act="flag"]');
    await page.wait(`!!document.querySelector('.id-sheet form[data-form="flag"]')`);
    await page.evalJs(`(() => { const f = document.querySelector('.id-sheet form[data-form="flag"]'); for (const el of f.querySelectorAll('input[type="text"], textarea, input:not([type])')) { el.value = 'The number differs elsewhere.'; el.dispatchEvent(new Event('input', { bubbles: true })); } f.scrollIntoView({ block: 'center' }); })()`);
    await glance('story-flag-1440');
    await answer(page, '.id-sheet form[data-form="flag"] button[type="submit"]'); // the button stands where the one before it was pressed: he writes first
    await page.wait(`!document.querySelector('.id-sheet form[data-form="flag"]')`);
    assert.equal(posts('/status').length, 1);
    const pack = await intercept(page, '*/factpack', () => okJson({ facts: [{ text: 'The reader works in eleven languages.', usable: true, sources: ['Acme Blog'] }], numberDisagreements: [{ context: 'languages', values: ['11', '9'] }], doNotUse: [{ url: 'https://news.acme.example/x', reason: 'could not be read' }] }));
    try {
      await click(page, '.id-sheet [data-act="check"]');
      await page.wait(`document.querySelector('.id-sheet')?.innerText.includes('could not be read')`);
      await page.evalJs(`document.querySelector('.id-sheet .sheet-body').scrollTop = 9999`);
      await glance('story-checked-1440');
      const stay = await rectOf(page, '.id-sheet .sheet-foot .btn.y');
      assert.ok(stay && stay.y > 0 && stay.y + stay.h <= 900, 'the main button stays in view while the sources scroll');
    } finally {
      await pack.off(); // also after a failure: the next part must not get these answers
    }
    await page.key('Escape', 'Escape', 27);
    await page.wait(`!document.querySelector('dialog.id-sheet[open]') && !location.hash.includes('id=')`);
    await page.guards(1440);
  });

  await t.test('keyboard alone: J moves, Enter opens, L puts it in Later', async () => {
    await open('today', READY);
    await page.evalJs('document.activeElement?.blur()');
    await page.key('j', 'KeyJ', 74);
    const first = await page.evalJs(`document.activeElement?.dataset.story`);
    assert.ok(first, 'a story has focus');
    await page.key('j', 'KeyJ', 74);
    const second = await page.evalJs(`document.activeElement?.dataset.story`);
    assert.notEqual(second, first);
    await shot('keyboard-1440');
    await page.key('Enter', 'Enter', 13);
    await page.wait(`location.hash.includes('id=${second}') && !!document.querySelector('dialog.id-sheet[open]')`);
    await page.key('Escape', 'Escape', 27);
    await page.wait(`!document.querySelector('dialog.id-sheet[open]')`);
    await page.evalJs(`document.querySelector('[data-story="${second}"]').focus()`);
    await page.key('l', 'KeyL', 76);
    await page.wait(`!document.querySelector('[data-story="${second}"]')`);
  });

  await t.test('Later view holds it and puts it back; the other views read and draw', async () => {
    await open('later', `!!document.querySelector('[data-act="putback"]')`);
    await page.guards(1440);
    await shot('later-1440');
    await click(page, '[data-act="putback"]');
    await page.wait(`!document.querySelector('[data-act="putback"]')`);
    await shot('later-empty-1440');
    for (const [view, ready] of [['drafts', `!!document.querySelector('[data-act="approve"]')`], ['trending', `!!document.querySelector('[data-act="topic"]')`], ['channels', `!!document.querySelector('[data-act="use"]')`], ['topics', `!!document.querySelector('[data-act="filter"]')`], ['sources', `!!document.querySelector('[data-act="toggle"]')`]]) {
      await open(view, ready);
      await page.guards(1440);
      await shot(`${view}-1440`);
    }
  });

  await t.test('drafts and sources: his own card beside the drafts, approve one, ask before removing', async () => {
    await open('drafts', `!!document.querySelector('[data-act="approve"]')`);
    const [mine, list] = [await rectOf(page, '.id-drafts .own'), await rectOf(page, '.id-drafts .slips')];
    assert.ok(mine.x >= list.x + list.w, 'the blank card stands to the right of the drafts');
    await click(page, '[data-act="approve"][data-id="d1"]');
    await page.wait(`!document.querySelector('[data-act="approve"][data-id="d1"]')`);
    await open('sources', `!!document.querySelector('[data-act="remove"]')`);
    await click(page, '[data-act="remove"]');
    await page.wait(`!!document.querySelector('[data-act="remove-yes"]')`);
    await shot('sources-remove-1440');
    await click(page, '[data-act="remove-no"]');
    assert.equal(page.writes().filter(([m]) => m === 'DELETE').length, 0);
  });

  const tabLink = (view) => (view === 'today' ? '.id-tabs a[href="#/ideas"]' : `.id-tabs a[href="#/ideas?view=${view}"]`);
  const search = 'input[name="q"]';

  await t.test('by real clicks: the four other tabs, and Back keeps the typed search and the Undo', async () => {
    await open('today', READY);
    await click(page, `${CUT('i4')} [data-act="nfm"]`);
    await page.wait(`!!document.querySelector('[data-act="drop"]')`);
    await click(page, '[data-act="drop"][data-reason="Old news"]');
    await page.wait(`!!document.querySelector('[data-act="undo"]')`);
    await click(page, tabLink('topics'));
    await page.wait(`!!document.querySelector('.row-topic')`);
    const all = await count(page, '.row-topic');
    await click(page, search);
    await type(page, 'Kettle');
    await page.wait(`document.querySelectorAll('.row-topic').length < ${all}`);
    await click(page, tabLink('trending'));
    await page.wait(`!!document.querySelector('[data-act="look"]') && !!document.querySelector('[data-act="topic"]')`);
    await page.evalJs('history.back()');
    await page.wait(`!!document.querySelector('.row-topic')`);
    assert.equal(await page.evalJs(`document.querySelector('${search}').value`), 'Kettle', 'the search is still typed');
    assert.equal(await count(page, '.row-topic'), 1, 'and still applied');
    await click(page, '[data-act="undo"]');
    await page.wait(`!document.querySelector('[data-act="undo"]')`);
    assert.equal(posts('/dismiss').length, 0, 'undone: never sent');
    await click(page, tabLink('sources'));
    await page.wait(`!!document.querySelector('.row-src')`);
    await click(page, tabLink('channels'));
    await page.wait(`!!document.querySelector('[data-act="use"]')`);
  });

  await t.test('All topics: after a row is removed the focus is on the next row', async () => {
    await open('topics', `!!document.querySelector('.row-topic')`);
    await click(page, '.row-topic[data-story="i7"] [data-act="nfm"]');
    await page.wait(`!!document.querySelector('[data-act="drop"]')`);
    await click(page, '[data-act="drop"][data-reason="Old news"]');
    await page.wait(`!document.querySelector('.row-topic[data-story="i7"]')`);
    assert.ok(await page.evalJs(`Boolean(document.activeElement?.closest('[data-story]'))`), 'the focus stays in the list');
    await click(page, '[data-act="undo"]');
    await page.wait(`!!document.querySelector('.row-topic[data-story="i7"]')`);
  });

  await t.test('a double click acts once, and from story to story Close goes back to the list', async () => {
    await open('today', READY);
    const kept = () => page.evalJs(`JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /later/i.test(k))) ?? '[]').length`);
    const before = await kept().catch(() => 0);
    const selector = `${CUT('i3')} [data-act="later"]`;
    await page.evalJs(`document.querySelector(${q(selector)}).scrollIntoView({ block: 'center' })`);
    await settle();
    const box = await rectOf(page, selector);
    const at = { x: box.x + box.w / 2, y: box.y + box.h / 2, button: 'left', clickCount: 1 };
    for (const type of ['mousePressed', 'mouseReleased', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at });
    await settle();
    assert.equal(await kept(), before + 1);
    await open('today', READY);
    await click(page, '.cut-lead h2 a');
    await page.wait(`!!document.querySelector('dialog.id-sheet[open] #sheet-h')`);
    // a link to another story, as "Other stories" has
    await page.evalJs(`document.querySelector('.id-sheet .sheet-body').insertAdjacentHTML('afterbegin', '<a class="link" id="to-other" href="#/ideas?id=i2">other</a>')`);
    await click(page, '#to-other');
    await page.wait(`location.hash.includes('id=i2')`);
    await settle();
    await click(page, '.id-sheet [data-act="close"]');
    await page.wait(`!document.querySelector('dialog.id-sheet[open]') && !location.hash.includes('id=')`);
  });

  await t.test('while the app is looking for stories, a press on the button asks for nothing', async () => {
    const runs = await intercept(page, '*/api/research/runs', () => okJson([{ id: 'r9', status: 'running', started_at: new Date().toISOString() }]));
    try {
      await open('today', `!!document.querySelector('[data-act="research"][aria-disabled="true"]')`);
      await click(page, '[data-act="research"]');
      await settle();
      assert.equal(posts('/research/run').length, 0);
    } finally {
      await runs.off(); // also after a failure: the next part must not get these answers
    }
  });

  await t.test('the weak stories open from their one line', async () => {
    await open('today', READY);
    const before = await count(page, '.cut-thin');
    await click(page, '.id-fold');
    await page.wait(`document.querySelectorAll('.cut-thin').length > ${before}`);
    await page.evalJs(`document.querySelector('.id-rest').scrollIntoView()`);
    await glance('weak-open-1440');
  });

  await t.test('paste a link that cannot be read: it says why', async () => {
    await open('today', READY);
    const answer = await intercept(page, '*/api/evidence', (r) => (r.method === 'POST' ? errorJson(400, 'invalid', 'The page could not be read automatically') : null));
    try {
      await page.evalJs(`(() => { const e = document.querySelector('form[data-form="paste"] [name="url"]'); e.value = 'https://news.acme.example/closed'; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await click(page, 'form[data-form="paste"] button[type="submit"]');
      await page.wait(`!!document.querySelector('.paste-say.bad')`);
      await page.evalJs(`document.querySelector('form[data-form="paste"]').scrollIntoView({ block: 'center' })`);
      await shot('paste-failed-1440');
    } finally {
      await answer.off(); // also after a failure: the next part must not get these answers
    }
  });

  await t.test('390 and 320: no sideways scroll, 44 px targets, actions always shown', async () => {
    for (const width of [390, 320]) {
      await page.size(width);
      await open('today', READY);
      await page.guards(width);
      assert.deepEqual(await page.evalJs(`[...document.querySelectorAll('.id-page button, .id-tabs a, .id-page input:not([type="checkbox"]), .id-page select')].filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.height < 43.5; }).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().height) + ' ' + e.textContent.trim().slice(0, 30))`), [], 'targets');
      assert.ok(await page.evalJs(`[...document.querySelectorAll('.cut:not(.cut-thin) [data-act="later"]')].every((e) => e.getClientRects().length > 0)`), 'the big and middle cuttings show Later');
      assert.equal(await page.evalJs(`[...document.querySelectorAll('.cut-thin [data-act="later"], .cut-thin [data-act="nfm"]')].filter((e) => e.getClientRects().length).length`), 0, 'a thin row has one button on a phone');
      assert.ok(await page.evalJs(`[...document.querySelectorAll('.cut-thin [data-act="make"]')].every((e) => e.getClientRects().length > 0)`), 'and that button is Make');
      const [mids, paste, rest] = [await rectOf(page, '.id-side'), await rectOf(page, '.id-paste'), await rectOf(page, '.id-rest')];
      assert.ok(mids.y < paste.y && paste.y < rest.y, '"Paste a link" comes after the first four stories');
      await shot(`today-${width}`);
    }
    await page.size(390);
    await open('today', READY);
    await click(page, '.cut-lead h2 a');
    await page.wait(`!!document.querySelector('dialog.id-sheet[open] #sheet-h')`);
    await settle();
    await page.guards(390);
    assert.ok(await page.evalJs(`['later', 'nfm'].every((act) => document.querySelector(\`.id-sheet [data-act="\${act}"]\`)?.getClientRects().length > 0)`), 'Later and Not for me are inside the open story');
    await glance('story-390');
    for (const [view, ready] of [['later', `!!document.querySelector('#view-h')`], ['drafts', `!!document.querySelector('[data-act="approve"]')`], ['trending', `!!document.querySelector('[data-act="topic"]')`], ['channels', `!!document.querySelector('[data-act="use"]')`], ['topics', `!!document.querySelector('[data-act="filter"]')`], ['sources', `!!document.querySelector('[data-act="toggle"]')`]]) {
      await open(view, ready);
      await page.guards(390);
      assert.ok(await page.evalJs(`(() => { const row = document.querySelector('.id-tabs-row').getBoundingClientRect(); const tab = document.querySelector('.id-tabs a[aria-current="page"]').getBoundingClientRect(); return tab.left >= row.left && tab.right <= row.right - 26 && window.scrollX === 0 && window.scrollY === 0; })()`), `${view}: the open tab is in sight, and the page has not moved`);
      if (view === 'drafts') assert.equal(await page.evalJs(`getComputedStyle(document.querySelector('.id-drafts .own')).backgroundImage`), 'none', 'no ruled lines through his words');
      await shot(`${view}-390`);
    }
  });

  await t.test('the states of the board: loading, nothing today, one story, could not load, the last look failed', async () => {
    const states = [
      ['loading', '*/api/topics?*', () => 'hold', `!!document.querySelector('.cut-ghost')`],
      ['nothing', '*/api/topics?*', () => okJson([]), `!!document.querySelector('.id-none h2')`],
      ['failed', '*/api/topics?*', () => errorJson(500, 'internal', 'The database is busy'), `!!document.querySelector('.id-none[role="alert"]')`],
      ['research-failed', '*/api/research/runs', () => okJson([{ id: 'r', status: 'failed', started_at: ago(1), finished_at: ago(1), error: 'No source could be reached' }]), `!!document.querySelector('.id-research.bad') && !!document.querySelector('.cut-lead')`],
    ];
    for (const width of [1440, 390]) {
      await page.size(width);
      for (const [name, pattern, decide, ready] of states) {
        const answer = await intercept(page, pattern, decide);
        try {
          await open('today', ready);
          assert.ok(await page.evalJs('document.documentElement.scrollWidth') <= width, `${name}: no sideways scroll`);
          await shot(`state-${name}-${width}`);
        } finally {
          await answer.off(); // also after a failure: the next part must not get these answers
        }
      }
      const one = await intercept(page, '*/api/topics?*', () => okJson([{ id: 'one', title: STORIES[0].title, status: 'candidate', score: 0.8, pillar: 'news', kind: 'time_sensitive', origin: 'research', breakdown: {}, demand: {}, evidence: [], evidenceIds: [], created_at: ago(2), updated_at: ago(2) }]));
      try {
        await open('today', READY);
        await shot(`state-one-story-${width}`);
      } finally {
        await one.off(); // also after a failure: the next part must not get these answers
      }
    }
  });

  await t.test('Make this video: pressed twice, one request, then the new video’s Script screen', async () => {
    await page.size(1440);
    await open('today', READY);
    const hold = await intercept(page, '*/produce', () => 'hold');
    try {
      await click(page, '.cut-lead .btn.y');
      await page.evalJs(`document.querySelector('.cut-lead .btn.y')?.click()`);
      await sleep(600);
      await shot('making-1440');
      assert.equal(posts('/produce').length, 1, 'one request');
      await hold.release(okJson({ item: { id: 'cnt-made' }, existing: false }));
      await page.wait(`location.hash.startsWith('#/script/cnt-made')`);
    } finally {
      await hold.off(); // also after a failure: the next part must not get these answers
    }
  });

  await t.test('a title and one line make an idea of his own', async () => {
    await open('drafts', `!!document.querySelector('form[data-form="own"]')`);
    await click(page, '[name="title"]');
    await type(page, 'Ask your phone to read a menu');
    await click(page, '[name="first"]');
    await type(page, 'Can your phone read this menu to you?');
    await shot('drafts-own-1440');
    await click(page, 'form[data-form="own"] button[type="submit"]');
    await page.wait(`/Added/.test(document.querySelector('.id-drafts')?.innerText ?? '')`);
    assert.equal(await page.evalJs(`document.querySelector('[name="title"]').value`), '', 'the card is blank again');
    assert.equal(posts('/api/ideas').filter(([, url]) => url.endsWith('/api/ideas')).length, 1);
  });

  const outside = page.calls.filter(([, url]) => !url.startsWith(server.base) && !/^(about|data|blob):/.test(url));
  assert.deepEqual(outside, [], 'no request leaves the laptop');
  assert.equal(page.writes().filter(([, url]) => /\/(research\/run$|refresh$|refill$)/.test(url)).length, 0, 'no research or refill job was asked for');
});
