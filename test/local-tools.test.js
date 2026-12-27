// Programs the app runs (the Piper voice) are named in a file on this PC, never over HTTP.
// Also: ALLOWED_BASE_URL_HOSTS and checkBaseUrlChange guard the OpenAI-compatible baseUrl.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { localTools, LOCAL_ONLY_SETTINGS, ALLOWED_BASE_URL_HOSTS, checkBaseUrlChange } from '../src/core/local-tools.js';

test('the Piper paths come only from data/local-tools.json', () => {
  const file = path.join(paths.data, 'local-tools.json');
  fs.mkdirSync(paths.data, { recursive: true });
  try {
    fs.rmSync(file, { force: true });
    // 30 Oct 2026: the animated presenter's rig, Rhubarb and gsap paths are local-only too (programs and files the app runs).
    const none = { piperExe: '', piperModel: '', publicBaseUrl: '', pythonExe: '', cloudflaredExe: '', animatedRigDir: '', animatedRhubarbPath: '', animatedGsapPath: '', reelChromeExe: '', reelPuppeteerDir: '', reelEngineScratchDir: '', reelModelsDir: '', risoWorkDir: '', risoLibDir: '', risoPythonExe: '', risoScratchDir: '', risoVoiceRefDir: '', zonosDir: '', }; // R3-PORT: the reel engine's three; 1 Dec: the riso series' four (local only); 4 Dec: the voice reference folder (P6)
    assert.deepEqual(localTools(), none, 'no file: not set up (a value stored in the settings earlier is not used)');
    fs.writeFileSync(file, JSON.stringify({ piperExe: 'D:\\tools\\piper.exe', piperModel: 'D:\\tools\\hi.onnx' }));
    assert.deepEqual(localTools(), { ...none, piperExe: 'D:\\tools\\piper.exe', piperModel: 'D:\\tools\\hi.onnx' });
    fs.writeFileSync(file, '{ not json');
    assert.deepEqual(localTools(), none, 'an unreadable file is ignored');
  } finally {
    fs.rmSync(file, { force: true });
  }
  assert.deepEqual(LOCAL_ONLY_SETTINGS.map((k) => k.join('.')), ['production.voice.piperExe', 'production.voice.piperModel', 'publishing.instagram.publicBaseUrl', 'ai.local.baseUrl', 'presenter.animated.rigDir', 'presenter.animated.rhubarbPath', 'presenter.animated.gsapPath', 'engineReels.chromeExe', 'engineReels.puppeteerDir', 'engineReels.scratchDir', 'engineReels.modelsDir', 'risoReels.workDir', 'risoReels.libDir', 'risoReels.pythonExe', 'risoReels.scratchDir']);
});

// ---- Fix 3: AI baseUrl allow-list (guards against SSRF via a stolen session) ----

test('ALLOWED_BASE_URL_HOSTS contains all required provider hosts', () => {
  const required = [
    'api.openai.com',
    'generativelanguage.googleapis.com',
    'models.github.ai',
    'models.inference.ai.azure.com',
    'openrouter.ai',
    'api.groq.com',
    'api.together.xyz',
    'api.deepseek.com',
  ];
  for (const host of required) {
    assert.ok(ALLOWED_BASE_URL_HOSTS.includes(host), `missing required host: ${host}`);
  }
  // The list must be immutable (frozen)
  assert.ok(Object.isFrozen(ALLOWED_BASE_URL_HOSTS));
});

test('checkBaseUrlChange: known provider hosts are accepted (returns null)', () => {
  for (const host of ['api.openai.com', 'generativelanguage.googleapis.com', 'openrouter.ai', 'api.groq.com']) {
    assert.equal(checkBaseUrlChange(`https://${host}/v1`), null, `should accept https://${host}/v1`);
  }
});

test('checkBaseUrlChange: localhost and 127.0.0.1 are always accepted (local Ollama etc)', () => {
  assert.equal(checkBaseUrlChange('http://localhost:11434/v1'), null);
  assert.equal(checkBaseUrlChange('http://127.0.0.1:8080/v1'), null);
  assert.equal(checkBaseUrlChange('http://localhost/v1'), null);
});

test('checkBaseUrlChange: an unknown https host is rejected with local_only (status 403)', () => {
  assert.throws(
    () => checkBaseUrlChange('https://evil.example.com/v1'),
    (err) => {
      assert.equal(err.code, 'local_only');
      assert.equal(err.status, 403);
      assert.match(err.message, /local-tools\.json|known provider/i);
      return true;
    },
  );
});

test('checkBaseUrlChange: empty, null, undefined are valid (no custom base URL set)', () => {
  assert.equal(checkBaseUrlChange(''), null);
  assert.equal(checkBaseUrlChange(null), null);
  assert.equal(checkBaseUrlChange(undefined), null);
});

test('checkBaseUrlChange: a local server behind TLS (https://localhost, https://[::1]) is accepted too', () => {
  assert.equal(checkBaseUrlChange('https://localhost:11434/v1'), null);
  assert.equal(checkBaseUrlChange('https://127.0.0.1:8443/v1'), null);
  assert.equal(checkBaseUrlChange('https://[::1]:8443/v1'), null);
  assert.throws(() => checkBaseUrlChange('https://api.openai.com@evil.example/v1'), (err) => err.code === 'local_only');
  assert.throws(() => checkBaseUrlChange('https://localhost.evil.example/v1'), (err) => err.code === 'local_only');
});
