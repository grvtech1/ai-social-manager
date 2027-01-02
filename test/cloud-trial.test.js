import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { startMode, trialConfig } from '../src/cloud/config.js';
import { trialServer, startTrial } from '../src/cloud/trial.js';
import { previewInputs } from '../src/cloud/render-preview.js';
import { sampleWorkspace } from '../src/cloud/workspace.js';
import { previewClient } from '../src/cloud/preview-client.js';

const host = 'studio.example.test';
const origin = `https://${host}`;
const key = randomBytes(32).toString('base64url');
const digest = createHash('sha256').update(key).digest('hex');
const env = { ASM_CLOUD_MODE: 'trial', PORT: '3456', ASM_PUBLIC_ORIGIN: origin, ASM_TRIAL_KEY_SHA256: digest };
const edge = { host, 'x-forwarded-proto': 'https' };
const form = { ...edge, origin, 'content-type': 'application/x-www-form-urlencoded' };

test('PORT alone never opens the dashboard. Trial settings fail closed', () => {
  assert.equal(startMode({ PORT: '3000' }), 'local');
  assert.equal(startMode({ ASM_CLOUD_MODE: 'local', ...edge }), 'local');
  assert.throws(() => startMode({ ASM_CLOUD_MODE: 'prod' }), /ASM_CLOUD_MODE/);
  assert.throws(() => startMode({ ASM_TRIAL_KEY_SHA256: digest }), /ASM_CLOUD_MODE/);
  assert.throws(() => startMode({ ASM_PUBLIC_ORIGIN: origin }), /ASM_CLOUD_MODE/);
  assert.throws(() => trialConfig({ ...env, ASM_CLOUD_MODE: undefined }), /trial/);
  const cfg = trialConfig({ ...env, ASM_PORT: '8787', ASM_HOST: 'localhost' });
  assert.equal(cfg.port, 3456);
  assert.equal(cfg.host, '0.0.0.0');
  for (const PORT of [undefined, '0', '3000abc', '65536', '-2', '1.5']) assert.throws(() => trialConfig({ ...env, PORT }), /PORT/);
  for (const ASM_PUBLIC_ORIGIN of [undefined, 'http://example.org', 'https://localhost', 'https://127.0.0.1',
    'https://u:p@example.org', 'https://*.example.org', origin + '/x', origin + '?x', origin + '#x']) {
    assert.throws(() => trialConfig({ ...env, ASM_PUBLIC_ORIGIN }), /ASM_PUBLIC_ORIGIN/);
  }
  for (const ASM_TRIAL_KEY_SHA256 of [undefined, '', key, 'g'.repeat(64)]) {
    assert.throws(() => trialConfig({ ...env, ASM_TRIAL_KEY_SHA256 }), /ASM_TRIAL_KEY_SHA256/);
  }
});

async function fixture(t, extra = {}) {
  let now = 0;
  const server = trialServer(trialConfig({...env,...extra}), () => now);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const call = (path, headers = edge, method = 'GET', body = '') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path, method, headers, agent: false }, (res) => {
      const data = [];
      res.on('data', (chunk) => data.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(data).toString() }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
  const login = async () => {
    const r = await call('/login', form, 'POST', `key=${key}`);
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/');
    const set = r.headers['set-cookie'][0];
    assert.match(set, /^__Host-/);
    for (const part of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=7200']) assert.ok(set.includes(part));
    assert.doesNotMatch(set, /domain=/i);
    const auth = { ...edge, cookie: set.split(';')[0] };
    const html = await call('/?ui=3', auth);
    assert.equal(html.status, 200);
    assert.equal(html.headers['cache-control'], 'no-store');
    const csrf = html.text.match(/name="csrf-token" content="([\w-]+)"/)?.[1];
    assert.ok(csrf);
    return { auth, csrf, write: { ...auth, origin, 'content-type': 'application/json', 'x-csrf-token': csrf } };
  };
  return { call, login, advance: (ms) => { now += ms; } };
}

test('hybrid: a separate worker claims one exact draft, no text or path, stale writes and late results refused', async t => {
  const token = randomBytes(32).toString('base64url');
  const workerHash = createHash('sha256').update(token).digest('hex');
  assert.throws(()=>trialConfig({...env,ASM_WORKER_SHA256:digest}));
  const {call,login,advance} = await fixture(t,{ASM_WORKER_SHA256:workerHash});
  const {auth,write}=await login();
  const agent = {...edge,origin,authorization:'Bearer '+token,'content-type':'application/json'};
  const request=async(path,headers,body,expected=200)=>{
    const r=await call(path,headers,body?'POST':'GET',body?JSON.stringify(body):'');
    assert.equal(r.status,expected,path+' '+(r.status===expected?'':r.text.slice(0,150)));
    return JSON.parse(r.text).data;
  };
  const work=(body,status)=>request('/worker',agent,body,status);
  const address='https://sample.kuberns.cloud';
  const client=previewClient(address,token,async(url,options)=>{
    assert.equal(url,address+'/worker');
    assert.equal(options.redirect,'error');
    assert.equal(options.method,'POST');
    assert.deepEqual(Object.keys(options.headers).sort(),['Authorization','Content-Type','Origin']);
    const result=await call('/worker',{...options.headers,origin,host,'x-forwarded-proto':'https'},'POST',options.body);
    return new Response(result.text,{status:result.status,headers:result.headers});
  });
  const poll={action:'poll'};
  await request('/worker',write,poll,401);
  await work({action:'poll',path:'file'},422);
  await work({action:'poll',extra:'x'.repeat(512)},413);
  await request('/worker',{...agent,'content-type':'text/plain'},poll,415);
  await request('/worker',{...agent,authorization:'Bearer '+key},poll,401);
  await request('/api/content',agent,null,401);
  const items=await request('/api/content',auth);
  const base='/api/content/'+items[0].id;
  const endpoint=base+'/preview';
  const status=()=>request(endpoint,auth);
  const first=await status();
  await request(endpoint,write,first,409);
  assert.equal(await client.poll(),null);
  const draft=await request(base+'/editor',auth);
  await request(base+'/editor/command',write,{rev:draft.rev,command:{type:'asset.relink'}},422);
  const edited=await request(base+'/editor/command',write,{rev:draft.rev,command:{type:'captions.set',style:'kinetic'}});
  await request(endpoint,write,first,409);
  const enqueue=async()=>request(endpoint,write,{revision:(await status()).revision},202);
  await enqueue();
  await enqueue();
  const claimed=await client.poll();
  const isolated=sampleWorkspace();
  t.after(()=>isolated.close());
  const input=previewInputs(isolated,claimed);
  assert.equal(input.settings.production.voice.provider,'sapi');
  assert.equal(input.packageHint.editSettings.captions.style,'kinetic');
  assert.equal(input.packageHint.recommendedHook,claimed.hook);
  for(const extra of [{sample:3},{fingerprint:'0'.repeat(64)},{path:'file'},{url:'https://example.test'},{voice:'provider'},
    {captions:{cues:[]}},{captions:{lines:[]}},{sfx:{path:'file'}},{mix:{voiceDb:300}}])
    assert.throws(()=>previewInputs(isolated,{...claimed,...extra}));
  assert.equal(claimed.captions.style,'kinetic');
  assert.ok(Object.keys(claimed).every(k=>['lease','sample','fingerprint','hook','style','captions','sfx','mix'].includes(k)));
  assert.equal(await work(poll),null);
  await work({lease:'wrong',action:'saved'},409);
  await client.pulse(claimed.lease);
  await client.complete(claimed.lease,true);
  assert.equal((await status()).state,'saved');
  assert.equal((await status()).online,false);
  await work(poll);
  await request(base+'/editor/undo',write,{rev:edited.rev});
  assert.equal((await status()).stale,true);
  await enqueue();
  const next=await work(poll);
  advance(901000);
  await work({lease:next.lease,action:'saved'},409);
  assert.equal((await status()).state,'expired');
  await work(poll);
  await enqueue();
  const v=await request(base+'/looks?hooks=answers',auth);
  const h=v.hooks.find(h=>!h.chosen);
  await request(base+'/hooks/choose',write,{index:h.index,text:h.text,versionId:v.versionId});
  assert.equal(await work(poll),null);
  assert.equal((await status()).state,'changed');
  for (const path of ['/api/shutdown','/api/secrets','/api/phone',base+'/publish',base+'/editor/apply','/files/uploads/real'])
    await request(path,write,{},404);
});

test('worker client keeps its credential on the exact HTTPS origin and rejects redirects and oversized or invalid replies', async () => {
  const token=randomBytes(32).toString('base64url');
  const address='https://sample.kuberns.cloud';
  for (const bad of ['http://sample.kuberns.cloud',address+'/',address+':8443','https://sample.kuberns.cloud.example.test'])
    assert.throws(()=>previewClient(bad,token));
  const reply=(body,status=200)=>new Response(body,{status,headers:{'content-type':'application/json'}});
  const body=(data)=>JSON.stringify({ok:true,data});
  for (const response of [reply('',302),reply('x'.repeat(4097)),reply(body({sample:0,command:'echo'}))])
    await assert.rejects(previewClient(address,token,async()=>response).poll());
});

test('a probe needs no cookie, login needs a trusted host and HTTPS, APIs never accept local credentials', async (t) => {
  const { call } = await fixture(t);
  const health = await call('/api/health', {});
  assert.deepEqual(JSON.parse(health.text), { ok: true, data: { status: 'ok' }, error: null });
  assert.equal((await call('/', {})).text, health.text);
  assert.equal((await call('/', { host, cookie: 'asm_session=test' })).status, 403);
  assert.equal((await call('/', { host, 'sec-fetch-site': 'none' })).status, 403);
  assert.equal((await call('/api/health', {}, 'HEAD')).status, 200);
  const page = await call('/');
  assert.equal(page.status, 200);
  assert.match(page.text, /type="password"/);
  assert.ok(!page.text.includes(digest) && !page.text.includes(key));
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  for (const extra of [{ host: 'localhost:8787' }, { host: 'other.test', 'x-forwarded-host': host },
    { 'x-forwarded-host': 'other.test' }, { 'x-forwarded-proto': 'http' }, { 'x-forwarded-proto': 'https,http' },
    { 'sec-fetch-site': 'cross-site' }, { origin: 'null' }]) {
    assert.equal((await call('/login', { ...form, ...extra }, 'POST', `key=${key}`)).status, 403);
  }
  assert.equal((await call('/login', { host, origin }, 'POST')).status, 403);
  assert.equal((await call('/login', edge, 'POST')).status, 403);
  assert.equal((await call('/login', form, 'POST', 'x'.repeat(257))).status, 413);
  assert.equal((await call('/login', form, 'POST', `key=${key}&key=${key}`)).status, 401);
  for (const path of ['/api/content', '/launch', '/pair', '/v5/trial.js', '/api/overview', '/files/exports/video.mp4']) {
    assert.equal((await call(path, { ...edge, cookie: 'asm_session=x', 'tailscale-user-login': 'owner' })).status, 401);
  }
});

test('bad codes are limited across spoofed client addresses, then recover', async (t) => {
  const { call, advance, login } = await fixture(t);
  for (let i = 0; i < 8; i++) {
    const r = await call('/login', { ...form, 'x-forwarded-for': `192.0.2.${i}` }, 'POST', 'key=wrong');
    assert.equal(r.status, 401);
    assert.equal(r.headers['set-cookie'], undefined);
  }
  assert.equal((await call('/login', form, 'POST', `key=${key}`)).status, 429);
  advance(61_000);
  await login();
});

test('authenticated trial uses the real planner, saves a look and checks origin, CSRF and line revision', async (t) => {
  const { call, login } = await fixture(t);
  const { auth, write } = await login();
  const samples = JSON.parse((await call('/api/content', auth)).text).data;
  assert.ok(samples.length >= 2 && samples.every((r) => r.sample));
  const base = `/api/content/${samples[0].id}/looks`;
  const read = async () => JSON.parse((await call(base + '?hooks=answers', auth)).text).data;
  const before = await read();
  assert.equal(before.script.state, 'ready');
  assert.ok(before.lines.length && before.hooks.length);
  assert.equal((await call(base + '/plan', write, 'POST', '{}')).status, 200);
  const [line] = (await read()).lines;
  assert.ok(line.look && line.rev > 0);
  const put = (h) => call(base + '/' + line.lineId, h, 'PUT', JSON.stringify({ look: 'riso', rev: line.rev }));
  for (const headers of [auth, { ...write, origin: 'https://other.test' }, { ...write, 'x-csrf-token': 'bad' },
    { ...write, cookie: (await login()).auth.cookie }]) assert.equal((await put(headers)).status, 403);
  assert.equal((await put(write)).status, 200);
  assert.equal((await read()).lines[0].look, 'riso');
  assert.equal((await put(write)).status, 409);
  assert.equal((await call('/v5/looks/riso.jpg', auth)).status, 200);
  assert.equal((await call('/api/content/other/looks', auth)).status, 404);
});

test('a signed-in trial never gets laptop APIs or arbitrary files. Logout and expiry revoke access', async (t) => {
  const { call, login, advance } = await fixture(t);
  const { auth, csrf, write } = await login();
  for (const p of ['/api/ops', '/api/settings', '/api/secrets', '/api/jobs', '/api/posts', '/launch', '/files/uploads/a',
    '/v5/app.js', '/v5/look/me.webp', '/v5/features/settings/settings.route.js',
    '/api/shutdown', '/api/phone', '/oauth/youtube/callback', '/api/content/id/publish', '/api/takes',
    '/v5/index.html', '/v5/%2e%2e/%2e%2e/src/config.js', '/v5/../../src/server.js', '//other.test/']) {
    for (const method of ['GET', 'POST']) assert.ok([400, 403, 404].includes((await call(p, write, method)).status), p);
  }
  const logout = (body) => call('/logout', { ...form, cookie: auth.cookie }, 'POST', body);
  assert.equal((await logout('csrf=bad')).status, 403);
  assert.equal((await logout(`csrf=${csrf}`)).status, 303);
  assert.equal((await call('/api/content', auth)).status, 401);
  const next = await login();
  advance(7200_000);
  assert.equal((await call('/api/content', next.auth)).status, 401);
});

test('all three samples support hook changes, reject stale writes and reset on restart', async (t) => {
  const { call, login } = await fixture(t);
  const { auth, write } = await login();
  const items = JSON.parse((await call('/api/content', auth)).text).data;
  assert.equal(items.length, 3);
  for (const { id } of items) {
    const path = '/api/content/' + id;
    const read = async () => JSON.parse((await call(path + '/looks', auth)).text).data;
    const { versionId, hooks } = await read();
    const { index, text } = hooks.find((h) => !h.chosen);
    const pick = (payload) => call(path + '/hooks/choose', write, 'POST', JSON.stringify(payload));
    assert.equal((await pick({ index, text: 'changed', versionId })).status, 409);
    assert.equal((await pick({ index, text, versionId })).status, 200);
    assert.equal((await pick({ index, text, versionId })).status, 409);
    assert.ok((await read()).lines[0].narration.startsWith(text));
  }
  const next = await fixture(t);
  assert.equal((await next.call('/api/content', auth)).status, 401);
  assert.equal((await next.call('/api/content/' + items[0].id + '/looks', (await next.login()).auth)).status, 404);
});

test('the production listener asks for the platform interface and port, with no laptop listener', async (t) => {
  // Verify the bind arguments then substitute a private ephemeral socket for this test only.
  const listen = http.Server.prototype.listen;
  const bound = [];
  t.mock.method(http.Server.prototype, 'listen', function (port, address) {
    bound.push([port, address]);
    return listen.call(this, 0, '127.0.0.1');
  });
  const log = t.mock.method(console, 'log', () => {});
  const server = await startTrial(trialConfig(env));
  t.after(() => { server.close(); server.closeAllConnections(); });
  assert.deepEqual(bound, [[3456, '0.0.0.0']]);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['AI PopUp trial listening on 0.0.0.0:3456 (samples only)']]);
  const health = await fetch('http://127.0.0.1:' + server.address().port + '/api/health');
  assert.equal((await health.json()).data.status, 'ok');
});
