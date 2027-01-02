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

async function browserFixture(t, hybrid=false) {
  const code = randomBytes(32).toString('base64url');
  const workerKey = randomBytes(32).toString('base64url');
  const cfg = trialConfig({ ASM_CLOUD_MODE: 'trial', ASM_PUBLIC_ORIGIN: 'https://trial.example.test',
    PORT: '3000', ASM_TRIAL_KEY_SHA256: createHash('sha256').update(code).digest('hex'),
    ...(hybrid ? {ASM_WORKER_SHA256:createHash('sha256').update(workerKey).digest('hex')} : {}) });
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
  const worker = async body => {
    const response = await fetch(base+'/worker',{
      method:'POST', headers:{Origin:base, Authorization:'Bearer '+workerKey, 'Content-Type':'application/json'},
      body:JSON.stringify(body),
    });
    assert.equal(response.status,200);
    return (await response.json()).data;
  };
  return {page,code,bad,base,worker};
}

test('hybrid workspace: real script, draft and navigation from a phone, then a desktop',async t=>{
  const {page,code,bad,worker}=await browserFixture(t,true);
  const {wait,evalJs,size,guards}=page;
  await size(390);
  await page.go('',"!!document.querySelector('#key')");
  await evalJs(`document.querySelector('#key').value=${JSON.stringify(code)};document.querySelector('form').requestSubmit()`);
  await wait("document.querySelectorAll('.projects article').length===3",8000).catch(err=>{throw new Error(err.message+' '+bad.join(','));});
  await guards(390);
  const id=await evalJs("document.querySelector('.projects a').hash.split('/')[2]");
  const visit=async(name,ready)=>{
    await evalJs(`location.hash='#/${name}/${id}'`);
    await wait(ready,8000).catch(async err=>{await guards(await evalJs('innerWidth'));throw new Error(err.message+' '+bad.join(','));});
  };
  await visit('script',"!!document.querySelector('.script-page .ln')");
  await guards(390);
  await visit('preview',"!!document.querySelector('#render-local') && document.body.innerText.includes('Laptop offline')");
  await guards(390);
  assert.equal(await evalJs("document.querySelector('#render-local').disabled"),true);
  await evalJs("var s=document.querySelector('[data-type=\"style.set\"]');s.value='neo';s.dispatchEvent(new Event('change',{bubbles:true}))");
  await wait("!!document.querySelector('[data-step=undo]:enabled')");
  await size(1440);
  await evalJs('location.reload()');
  await wait("document.querySelector('[data-type=\"style.set\"]')?.value==='neo'");
  await guards(1440);
  assert.equal(await worker({action:'poll'}),null);
  await wait("!!document.querySelector('#render-local:enabled')");
  await evalJs("document.querySelector('#render-local').click()");
  await wait("document.querySelector('.bridge [role=status]').textContent.includes('Waiting for the laptop')");
  const claimed = await worker({action:'poll'});
  assert.equal(claimed.style,'neo');
  await wait("document.querySelector('.bridge [role=status]').textContent.includes('Making the preview on your laptop')");
  await worker({action:'saved',lease:claimed.lease});
  await wait("document.querySelector('.bridge [role=status]').textContent.includes('Saved on the laptop')");
  assert.equal(await evalJs("document.querySelector('#render-local').disabled"),true);
  await visit('make',"!!document.querySelector('#view .make-page')");
  assert.ok(!bad.some(p=>p.includes('/make ')),bad.join(','));
  await guards(1440);
  for (const [tab,selector] of [['videos','.videos-page .vgrid'],['calendar','.cal-week'],['pictures','.pic-page:not([aria-busy=true])'],['results','.results:not([aria-busy=true])']]) {
    await evalJs(`document.querySelector('nav a[href="#/${tab}"]').click()`);
    await wait(`!!document.querySelector('${selector}')`,6000).catch(async err=>{await guards(1440);throw new Error(err.message+' '+bad.join(','));});
    await guards(1440);
  }
  assert.ok(!bad.some(p=>p.endsWith('.js 404')),bad.join(','));
});

test('cloud trial in a browser: mobile sign-in, script planning, change a hook and a look, desktop reload and sign-out', async (t) => {
  const {page,code,bad,base}=await browserFixture(t);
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
