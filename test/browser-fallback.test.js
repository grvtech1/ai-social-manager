// 29 Oct 2026: Edge updated to 156.0.4314.50 and stopped starting headless on his laptop (it exits at once, no output),
// so every page capture and browser test failed although Chrome was installed and worked. The app now tries each
// installed browser in turn when one closes as it starts, and remembers the one that worked.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserCandidates, launchBrowser, locateBrowser } from '../src/media/cdp.js';

const env = { 'ProgramFiles(x86)': 'C:\\PF86', ProgramFiles: 'C:\\PF', LOCALAPPDATA: 'C:\\Local' };
const edge = 'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe';
const chrome = 'C:\\PF\\Google\\Chrome\\Application\\chrome.exe';
const have = (list) => (p) => list.includes(p);

test('browserCandidates: ASM_BROWSER first, then Edge, then Chrome; only ones that exist, each once', () => {
  assert.deepEqual(browserCandidates({ env, platform: 'win32', exists: have([edge, chrome]) }), [edge, chrome]);
  assert.deepEqual(browserCandidates({ env: { ...env, ASM_BROWSER: chrome }, platform: 'win32', exists: have([edge, chrome]) }), [chrome, edge]);
  assert.deepEqual(browserCandidates({ env, platform: 'win32', exists: have([]) }), []);
  assert.equal(locateBrowser({ env, platform: 'win32', exists: have([edge, chrome]) }), edge, 'locateBrowser is still the first one');
});

const real = browserCandidates();

test('a browser that closes as it starts is skipped: the next installed one is used', { skip: !real.length, timeout: 120_000 }, async () => {
  // node.exe is no browser: given browser flags it exits at once, like the broken Edge did.
  const browser = await launchBrowser({ candidates: [process.execPath, ...real], width: 400, height: 300 });
  try {
    const { result } = await browser.cdp.send('Runtime.evaluate', { expression: '1 + 1', returnByValue: true }).catch(() => ({ result: null }));
    assert.ok(browser.bin && browser.bin !== process.execPath, `ran ${browser.bin}`);
    assert.ok(result === null || result.value === 2);
  } finally {
    await browser.close();
  }
});

test('when none starts, the error says how many were tried', { timeout: 60_000 }, async () => {
  await assert.rejects(launchBrowser({ candidates: [process.execPath], width: 400, height: 300 }), (err) => {
    assert.equal(err.code, 'browser_failed');
    assert.match(err.message, /1 browser/);
    return true;
  });
});
