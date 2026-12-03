// Tests for public/v2/features/series/file.view.js (Phase 2B)
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-file-view.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadingHtml, loadFailedHtml, filePanelHtml } from '../public/v2/features/series/file.view.js';

test('loadingHtml returns a non-empty string', () => {
  const html = loadingHtml();
  assert.ok(typeof html === 'string' && html.length > 0, 'loadingHtml must return non-empty string');
});

test('loadFailedHtml includes error text', () => {
  const html = loadFailedHtml('something went wrong');
  assert.ok(typeof html === 'string');
  assert.ok(html.includes('something went wrong') || html.includes('wrong'), 'error text in html');
});

test('filePanelHtml: idle state shows Check first button', () => {
  const html = filePanelHtml({ state: 'idle' });
  assert.ok(typeof html === 'string');
  assert.ok(html.includes('data-action="check"') || html.includes('Check'), 'Check button present');
  // Save button must NOT be enabled when no dry run done
  assert.ok(!html.includes('data-action="save"') || html.match(/data-action="save"[^>]*disabled/), 'Save button absent or disabled before dry run');
});

test('filePanelHtml: checking state shows loading indicator', () => {
  const html = filePanelHtml({ state: 'checking' });
  assert.ok(html.includes('loading') || html.includes('Checking') || html.includes('aria-busy'), 'loading indicator present');
});

test('filePanelHtml: passed state shows all guards passed, enables save', () => {
  const guards = [
    { name: 'faststart', ok: true, detail: 'moov at start' },
    { name: 'stream_durations', ok: true, detail: 'streams ok' },
  ];
  const html = filePanelHtml({ state: 'passed', guards, fingerprint: 'fp123' });
  assert.ok(html.includes('passed') || html.includes('Pass') || html.includes('ok'), 'pass state shown');
  // Save must be enabled
  assert.ok(html.includes('data-action="save"'), 'Save button present after passing dry run');
  assert.ok(!html.match(/data-action="save"[^>]*disabled/), 'Save button not disabled');
});

test('filePanelHtml: failed state shows guard failures in simple English', () => {
  const guards = [
    { name: 'faststart', ok: false, detail: 'moov atom comes after mdat' },
    { name: 'stream_durations', ok: true, detail: 'streams ok' },
  ];
  const html = filePanelHtml({ state: 'failed', guards });
  assert.ok(html.includes('moov') || html.includes('faststart') || html.includes('failed'), 'failure detail shown');
  // Save must NOT be enabled when guard failed
  assert.ok(!html.includes('data-action="save"') || html.match(/data-action="save"[^>]*disabled/), 'Save button absent or disabled');
});

test('filePanelHtml: saving state shows saving indicator', () => {
  const html = filePanelHtml({ state: 'saving' });
  assert.ok(html.includes('Saving') || html.includes('saving') || html.includes('aria-busy'), 'saving indicator');
});

test('filePanelHtml: saved state shows video link', () => {
  const html = filePanelHtml({ state: 'saved', contentId: 'cnt_abc123', title: 'My Episode' });
  assert.ok(html.includes('cnt_abc123') || html.includes('/content/cnt_abc123') || html.includes('My Episode'), 'content link or title present');
});

test('filePanelHtml: no Hinglish in UI labels', () => {
  const states = ['idle', 'checking', 'saving'];
  for (const state of states) {
    const html = filePanelHtml({ state });
    // Simple check: common Hinglish words should not appear as UI labels
    assert.ok(!html.includes(' karo') && !html.includes(' hai '), `no Hinglish in state=${state}`);
  }
});

// ---- Item 7: still-saving state ----

test('filePanelHtml: still-saving state shows interim message, no save button (item 7)', () => {
  const html = filePanelHtml({ state: 'still-saving' });
  assert.ok(typeof html === 'string' && html.length > 0, 'still-saving state must return non-empty HTML');
  assert.ok(
    html.includes('Still saving') || html.includes('still-saving') || html.includes('still saving'),
    'still-saving state must mention that saving is still in progress',
  );
  assert.ok(
    !html.includes('data-action="save"'),
    'no save button while still saving',
  );
  assert.ok(
    html.includes('aria-busy') || html.includes('Saving'),
    'still-saving must be marked as busy',
  );
});
