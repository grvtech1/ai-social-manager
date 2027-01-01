// A loopback-only proxy stands in for the TLS edge. The browser really submits
// the forms and stores the Secure cookie on its trustworthy loopback origin.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { openBrowser } from './v5-cdp-page.mjs';
import { trialConfig } from '../src/cloud/config.js';
import { trialServer } from '../src/cloud/trial.js';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  return server.address().port;
}

test('cloud trial in a browser: mobile sign-in, script planning, change a hook and a look, desktop reload and sign-out', async (t) => {
  const code = randomBytes(32).toString('base64url');
  const cfg = trialConfig({ ASM_CLOUD_MODE: 'trial', ASM_PUBLIC_ORIGIN: 'https://trial.example.test',
    PORT: '3000', ASM_TRIAL_KEY_SHA256: createHash('sha256').update(code).digest('hex') });
  const port = await listen(t, trialServer(cfg));
  const bad = [];
  const proxy = http.createServer((req, res) => {
    const headers = { ...req.headers, host: cfg.domain, 'x-forwarded-proto': 'https' };
    if (headers.origin === base) headers.origin = cfg.origin;
    const inner = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers }, (response) => {
      if (response.statusCode >= 400) bad.push(req.url + ' ' + response.statusCode);
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    inner.once('error', () => res.destroy());
    req.pipe(inner);
  });
  const base = 'http://127.0.0.1:' + await listen(t, proxy);
  const page = await openBrowser(t, { base, key: 'unused-local-cookie' });
  const { wait, evalJs, size, guards } = page;
  const ready = "document.querySelectorAll('#samples option').length >= 2 && !!document.querySelector('[data-line]') && !document.querySelector('#samples').disabled";
  const saved = "document.querySelector('#status')?.textContent === 'Saved for this trial.'";
  const login = "!!document.querySelector('input[type=password]')";
  try {
    await size(390);
    await page.go('', login);
    await guards(390);
    await evalJs(`document.querySelector('#key').value=${JSON.stringify(code)};document.querySelector('form').requestSubmit()`);
    await wait(ready);
    await guards(390);
    const picked = await evalJs(`document.querySelector('[data-hook][aria-pressed=false]').dataset.hook`);
    await evalJs(`document.querySelector('[data-hook][aria-pressed=false]').click()`);
    await wait(saved);
    await wait(`document.querySelector('[data-hook="${picked}"]').getAttribute('aria-pressed')==='true'`);
    await evalJs("document.querySelector('#plan').click()");
    await wait(saved);
    await wait("!document.querySelector('#plan')");
    await evalJs("var first = document.querySelector('[data-line]'); first.value='riso'; first.dispatchEvent(new Event('change',{bubbles:true}))");
    await wait(saved);
    await guards(390);
    await size(1440);
    await page.go('', ready);
    await wait("document.querySelector('[data-line]').value === 'riso'");
    await guards(1440);
    await evalJs("document.querySelector('form[action=\"/logout\"]').requestSubmit()");
    await wait(login);
    await page.go('', login);
    assert.ok(page.calls.every(([, url]) => !/^https?:/.test(url) || new URL(url).origin === base));
  } finally {
    assert.deepEqual(bad, []);
  }
});
