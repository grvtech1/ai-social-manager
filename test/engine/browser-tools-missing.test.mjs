// browser-tools-missing.test.mjs - a machine without the pinned Chrome or puppeteer-core gets ONE clear error that names the four settings (REEL_PUPPETEER, REEL_CHROME,
// REEL_SCRATCH, REEL_OUT_DIR) and what is missing; with both tools present there is no error. Runs in a child node so the env is the test's own. No browser is started.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const PATHS = pathToFileURL(path.join(PAGE_DIR, '..', 'lib', 'paths.mjs')).href;
const probe = (env) => spawnSync(process.execPath, ['--input-type=module', '-e',
  `import('${PATHS}').then((m) => { try { m.requireBrowserTools(); console.log('OK'); } catch (e) { console.log(e.code + '|' + e.message); } });`],
{ encoding: 'utf8', env: { ...process.env, REEL_SETTINGS: '', REEL_PUPPETEER: '', REEL_CHROME: '', ...env } });

test('both missing: one tool_missing error that names all four settings, both missing tools and doctor.mjs', (t) => {
  const d = makeTmp(t, 'no-browser-');
  const r = probe({ REEL_PUPPETEER: path.join(d, 'no-modules'), REEL_CHROME: path.join(d, 'no-chrome.exe') });
  const [code, msg] = r.stdout.trim().split('|');
  assert.equal(code, 'tool_missing', r.stdout + r.stderr);
  for (const name of ['REEL_PUPPETEER', 'REEL_CHROME', 'REEL_SCRATCH', 'REEL_OUT_DIR', 'doctor.mjs', 'puppeteer-core', 'chrome-headless-shell']) assert.ok(msg.includes(name), `${name} in: ${msg}`);
  assert.ok(msg.includes(path.join(d, 'no-chrome.exe')) && msg.includes(path.join(d, 'no-modules')), 'it says what it looked at');
});

test('only Chrome missing: the error says Chrome is missing and puppeteer-core is fine', (t) => {
  const d = makeTmp(t, 'no-chrome-');
  fs.mkdirSync(path.join(d, 'node_modules', 'puppeteer-core'), { recursive: true });
  const r = probe({ REEL_PUPPETEER: path.join(d, 'node_modules'), REEL_CHROME: path.join(d, 'no-chrome.exe') });
  const [code, msg] = r.stdout.trim().split('|');
  assert.equal(code, 'tool_missing');
  assert.match(msg, /missing: chrome-headless-shell\b(?!.*puppeteer-core \()/s);
  assert.ok(msg.includes('REEL_CHROME') && msg.includes('REEL_PUPPETEER') && msg.includes('REEL_SCRATCH') && msg.includes('REEL_OUT_DIR'));
});

test('both present: no error', (t) => {
  const d = makeTmp(t, 'with-browser-');
  fs.mkdirSync(path.join(d, 'node_modules', 'puppeteer-core'), { recursive: true });
  fs.writeFileSync(path.join(d, 'chrome.exe'), '');
  assert.equal(probe({ REEL_PUPPETEER: path.join(d, 'node_modules'), REEL_CHROME: path.join(d, 'chrome.exe') }).stdout.trim(), 'OK');
});
