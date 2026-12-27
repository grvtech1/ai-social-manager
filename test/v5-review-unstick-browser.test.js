// "Get a video unstuck" in a real browser, on a phone (390) and a laptop (1440): a changed source is confirmed on Review, and a video that
// was not made says why. The real offline server answers; this page's fetch only changes what the seed has no example of, and keeps the one
// write (the source confirmation) in the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateBrowser } from '../src/media/cdp.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const FAKE = (id) => `(() => {
  const real = window.fetch;
  window.__sent = [];
  window.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    const method = init?.method ?? input?.method ?? 'GET';
    if (method === 'POST' && url.includes('/sources/')) {
      window.__sent.push(new URL(url, location.href).pathname);
      return new Response(JSON.stringify({ ok: true, data: { job: { id: 'job_x' } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const reply = await real(input, init);
    if (method !== 'GET' || !url.endsWith('/api/content/${id}')) return reply;
    const body = await reply.json();
    const d = body.data ?? body;
    d.version.package.sources = [{ id: 's1', title: 'Release notes with a long name for a narrow phone', url: 'https://example.com/notes' }, { id: 's2', title: 'Other page', url: 'https://example.com/other' }];
    const held = !window.__sent.length;
    d.sourceChecks = [{ sourceId: 's1', evidenceId: 'e1', status: held ? 'changed' : 'active', note: held ? 'Page changed since it was captured' : null, checkedAt: '2026-12-20T10:00:00Z', confirmable: held },
      { sourceId: 's2', evidenceId: 'e2', status: 'active', note: null, checkedAt: '2026-12-20T10:00:00Z', confirmable: false }];
    if (window.__failed) { // this reason is only given once his camera clip is there, and the seed has none: with it, nothing is waited for
      Object.assign(d.item, { state: 'failed', state_reason: 'The studio photo for this video is missing' });
      d.recordingNeeded = null;
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
})();`;

const small = 'JSON.stringify([...document.querySelectorAll("#view a[href], #view button, #view summary")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 90)))';

test('Review: confirm a changed source, and a video that was not made', { skip, timeout: 240_000 }, async (t) => {
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787');
  const page = await openBrowser(t, server);
  const id = seed.review.camera.open;
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE(id) });

  for (const width of [390, 1440]) {
    await page.size(width);
    await page.go(`#/review/${id}`, 'document.querySelector("[data-source-act=ask]") !== null && document.querySelector("[data-remake=qc]") !== null');
    assert.equal(await page.evalJs(small), '[]', 'controls under 44 px');
    // "Check again" lies under "Change something": open it, so it is measured too.
    await page.evalJs('document.querySelector("[data-change=open]").click()');
    await page.wait('document.querySelector("[data-remake=qc]")?.getBoundingClientRect().height > 0');
    assert.equal(await page.evalJs(small), '[]', 'controls under 44 px with Change something open');
    await page.guards(width);
    await page.evalJs('document.querySelector("[data-source-act=ask]").focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.activeElement?.dataset.sourceAct === "back"');
    assert.equal(await page.evalJs(small), '[]', 'controls under 44 px in the question');
    await page.guards(width);
    await page.key('Escape', 'Escape', 27);
    await page.wait('document.activeElement?.dataset.sourceAct === "ask"');
    await page.evalJs('window.scrollTo(0, 0)');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.activeElement?.dataset.sourceAct === "back"');
    await new Promise((resolve) => { setTimeout(resolve, 600); }); // the wait after which a press is no double press
    await page.evalJs('document.querySelector("[data-source-act=confirm]").click()');
    await page.wait('/The checks are running again/.test(document.querySelector("[data-sources-body]")?.innerText ?? "")');
    assert.deepEqual(await page.evalJs('window.__sent'), [`/api/content/${id}/sources/s1/confirm`]);
    await page.guards(width);

    const failed = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__failed = true;' });
    await page.go(`#/review/${id}`, 'document.querySelector("[data-remake=render]") !== null');
    assert.match(await page.evalJs('document.querySelector("#view").innerText'), /could not be made[\s\S]*What stopped it: The studio photo for this video is missing/);
    assert.equal(await page.evalJs(small), '[]', 'controls under 44 px on a video that was not made');
    await page.guards(width);
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: failed.identifier });
  }
  assert.deepEqual(page.writes(), [], 'nothing reached the server but reads');
});
