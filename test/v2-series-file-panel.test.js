// Phase 2B: v2 file panel wiring test.
// Tests that the "File as draft" panel appears on the episode page and that
// the check / save buttons trigger the right API calls.
//
// Uses the fake DOM (no browser required) with innerHTML overridden to store strings.
// Follows the accounts-connect.test.js pattern.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-series-file-panel.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, FakeElement } from './v2-fake-dom.mjs';

// Allow innerHTML to work (stores the string; a widget must build nodes normally, but the route
// uses innerHTML for page-level HTML generation which is acceptable here).
Object.defineProperty(FakeElement.prototype, 'innerHTML', {
  set(v) { this.html = String(v); },
  get() { return this.html ?? ''; },
  configurable: true,
});

const shell = shellDocument();
globalThis.document = shell.doc;
globalThis.window = globalThis;
globalThis.location = { hostname: 'localhost' };

// Lazy import AFTER setting up globals so the module sees them
const { render } = await import('../public/v2/features/series/series.route.js');

const tick = () => new Promise((r) => setImmediate(r));

function makeEpisode(overrides = {}) {
  const now = new Date().toISOString();
  return {
    id: 'ep_012',
    reel_rel: 'ai-thinking-ep12',
    series: 'AI andar se',
    number: 12,
    title: 'Thinking mode mein AI kya karta hai?',
    stage: 'timeline_ready',
    stageLabel: 'Timeline built',
    created_at: now,
    updated_at: now,
    manifest_sha: 'abc123',
    content_id: null,
    ...overrides,
  };
}

function makeApi(calls, overrides = {}) {
  return async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET' && path.includes('/ep_012')) {
      return {
        episode: makeEpisode(),
        steps: [],
        readiness: { stage: 'timeline_ready', stageLabel: 'Timeline built', scriptLines: 10, unitCount: 12, checks: [] },
      };
    }
    if (method === 'POST' && path.includes('/file')) {
      return { jobId: 'job_dry_001', episodeId: 'ep_012', mode: body?.mode ?? 'dry' };
    }
    if (method === 'GET' && path.includes('/jobs/')) {
      const mode = calls.find(c => c.method === 'POST')?.body?.mode ?? 'dry';
      if (mode === 'dry') {
        return { job: { id: 'job_dry_001', status: 'succeeded', result: { dryRun: true, guards: [{ name: 'video.faststart', ok: true, detail: 'ok' }], baseKey: 'fp_abc123' } } };
      }
      return { job: { id: 'job_save_001', status: 'succeeded', result: { contentId: 'cnt_new001', versionId: 'ver_new001', renderId: 'rnd_new001' } } };
    }
    if (overrides[`${method} ${path}`]) return overrides[`${method} ${path}`]();
    return {};
  };
}

test('file panel HTML appears in episode page', async () => {
  const page = shell.doc.createElement('div');
  const calls = [];
  const api = makeApi(calls);

  await render(page, ['ep_012'], {}, { api, hostname: 'localhost' });

  // The panel is appended as a real DOM child (panelContainer), not inside the innerHTML string
  const panelWrap = page.querySelector('.se-file-panel-wrap');
  assert.ok(panelWrap, 'file panel container element was appended to episode page');

  const panelHtml = panelWrap.innerHTML;
  assert.ok(
    panelHtml.includes('sf-panel') || panelHtml.includes('File as draft') || panelHtml.includes('Check first'),
    `file panel content not found. Got: ${panelHtml.slice(0, 200)}`,
  );
});

/**
 * Parse data-action attributes from an element's innerHTML string and append a real button node
 * for each one not already present as a real child. This bridges the fake DOM's string-based
 * innerHTML with querySelector on actual child nodes.
 */
function hydrateActions(el) {
  const matches = [...(el.innerHTML ?? '').matchAll(/data-action="([^"]+)"/g)];
  for (const [, action] of matches) {
    if (!el.querySelector(`[data-action="${action}"]`)) {
      const btn = shell.doc.createElement('button');
      btn.setAttribute('data-action', action);
      el.append(btn);
    }
  }
}

test('clicking check button calls POST .../file with mode=dry (item 9)', async () => {
  const page = shell.doc.createElement('div');
  const calls = [];
  const api = makeApi(calls);

  await render(page, ['ep_012'], {}, { api, hostname: 'localhost' });

  // The panel is a real DOM child; find it and hydrate buttons from its innerHTML string
  const panelWrap = page.querySelector('.se-file-panel-wrap');
  assert.ok(panelWrap, 'panel container must be present in the page');
  hydrateActions(panelWrap);

  const checkBtn = panelWrap.querySelector('[data-action="check"]');
  assert.ok(checkBtn, 'check button must exist inside the file panel');
  checkBtn.click();
  await tick();

  assert.ok(
    calls.some(c => c.method === 'POST' && c.path.includes('/file') && c.body?.mode === 'dry'),
    `expected POST .../file {mode:"dry"}. Got calls: ${JSON.stringify(calls.map(c => `${c.method} ${c.path}`))}`,
  );
});

test('clicking save button calls POST .../file with mode=save (item 9)', async () => {
  const page = shell.doc.createElement('div');
  const calls = [];
  const api = makeApi(calls);

  await render(page, ['ep_012'], {}, { api, hostname: 'localhost' });

  const panelWrap = page.querySelector('.se-file-panel-wrap');
  assert.ok(panelWrap, 'panel container must be present in the page');

  // First trigger the check to get the panel to 'passed' state
  hydrateActions(panelWrap);
  const checkBtn = panelWrap.querySelector('[data-action="check"]');
  assert.ok(checkBtn, 'check button must exist before triggering check');
  checkBtn.click();
  await tick();

  // Now the panel is in 'passed' state; hydrate to pick up the save button
  hydrateActions(panelWrap);
  const saveBtn = panelWrap.querySelector('[data-action="save"]');
  assert.ok(saveBtn, 'save button must appear in the panel after check passes');
  saveBtn.click();
  await tick();

  assert.ok(
    calls.some(c => c.method === 'POST' && c.path.includes('/file') && c.body?.mode === 'save'),
    `expected POST .../file {mode:"save"}. Got calls: ${JSON.stringify(calls.map(c => `${c.method} ${c.path}`))}`,
  );
});
