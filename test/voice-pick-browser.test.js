// Browser test (Slice 5, M2 — 29 Oct 2026): voice audition panel in the Sounds step.
// pick → draft updated (server-side) → undo clears the pick.
// Pattern: studio-editor-entry.test.js with a fake voice-candidates GET and tiny PCM WAV audio.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { createRouter, ok, fail, serveFile, send } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { paths } from '../src/config.js';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { pcmWavHeader } from '../src/content/voice-candidates.js';

/** 48 kHz mono PCM16 WAV — 0.1 s of silence, served as fake candidate audio. */
function makeTinyWav() {
  const bytesPerSample = 2;                          // 16-bit
  const samples = Math.round(48000 * 0.1);          // 0.1 s
  const pcmBytes = samples * bytesPerSample;
  return Buffer.concat([pcmWavHeader(pcmBytes), Buffer.alloc(pcmBytes, 0)]);
}

const PAGE = '<!doctype html><html><head><meta name="csrf-token" content="fixture">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css">'
  + '<link rel="stylesheet" href="/css/editor-workspace.css">'
  + '</head><body><main id="view"></main><div id="toasts"></div>'
  + '<script type="module" src="/fixture.js"></script></body></html>';

// Minimal fixture: only the editor render + the state bootstrap needed for the sounds step.
const FIXTURE = "import {api,state,mount} from '/js/lib.js';import {render} from '/js/views/editor.js';"
  + "window.openEditor=async(step)=>{"
  + "  const f=await api('GET','/api/fixture');"
  + "  state.settings=f.settings;"
  + "  await render(document.getElementById('view'),[f.detail.item.id],{step});"
  + "  window.editorReady=true;"
  + "};"
  + "window.fixtureReady=true;";

test('voice audition panel: pick fires draft command, undo restores no-pick state',
  { skip: !locateBrowser(), timeout: 120_000 },
  async (t) => {
    // ---- DB + content setup ----
    const db = freshDb('voice-pick-browser');
    const settings = settingsFor(db, { production: { voice: { provider: 'indicf5' } } });
    const item = createContentItem(db, { title: 'Voice pick fixture', series: 'ai-in-30', pillar: 'tutorial' });
    const source = packageFromIdea(getIdea('token-basics'), settings);
    const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
      ...source.scenes[0],
      id: `p${i + 1}`,
      role,
      narration: `Point ${i + 1} bata rahe hain.`,
      claimIds: [],
      delivery: undefined,
    }));
    // voice engine must be set so that voice.pick commands are accepted
    addVersion(db, item.id, {
      ...source,
      scenes,
      claims: [],
      presenter: { mode: 'none', assetId: null, focusY: 0.4 },
      voice: { engine: 'indicf5' },
    }, { createdBy: 'test' });

    const tinyWav = makeTinyWav();

    // Fake voice candidates — two candidates for one unit so the pick-switch path is exercised.
    // selectedCandidateId points to seed 200 (the second button) so that clicking the FIRST button
    // gives a visibly different state from the default, making the pre/post-pick assertions clear.
    const fakeVc = {
      available: true,
      versionId: currentVersion(db, item.id).id,
      runId: 'run-browser-test',
      units: [
        {
          id: 'u01',
          sceneId: 'p1',
          text: 'Point 1 bata rahe hain.',
          smartPickSeed: 200,        // AI hint: seed 200 — same as the default so the hint label shows
          selectedCandidateId: 'ast-c1-b',   // default = seed 200 (second button)
          candidates: [
            { id: 'ast-c1-a', url: '/fixture-audio.wav', seed: 100, seconds: 0.1, model: 'AI4Bharat/IndicF5' },
            { id: 'ast-c1-b', url: '/fixture-audio.wav', seed: 200, seconds: 0.1, model: 'AI4Bharat/IndicF5' },
          ],
        },
      ],
    };

    // ---- HTTP server ----
    const router = createRouter();
    registerEditor(router, { db, getSettings: () => settings });
    registerEditorResources(router, { db });

    // C2 Slice 3: shell() returns false when urls?.video is falsy, blocking the editor.
    // Provide a truthy urls.video so the Sounds step (voice audition panel) is reachable.
    const detail = () => ({
      item: db.get('SELECT * FROM content_items WHERE id=?', item.id),
      version: currentVersion(db, item.id),
      versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id),
      render: null,
      urls: { video: '/fixture-stub.mp4', cover: null, srt: null, vtt: null, fb: null, fbNeedsReview: false, scenes: [] },
    });

    router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
    router.get('/api/content/:id', (req, res) => ok(res, detail()));
    router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
    router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
    router.get('/api/content/:id/hooks', (req, res) => ok(res, []));
    router.get('/api/content/:id/voice-candidates', (req, res) => ok(res, fakeVc));
    router.get('/api/content/:id/editor/captions', (req, res) => ok(res, { cues: [] }));

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const match = router.match(req.method, url.pathname);
        if (match) return await match.handler(req, res, match.params, url);
        if (url.pathname === '/') return send(res, 200, PAGE, { 'content-type': 'text/html; charset=utf-8' });
        if (url.pathname === '/fixture.js') return send(res, 200, FIXTURE, { 'content-type': 'text/javascript; charset=utf-8' });
        // Tiny silent WAV served as each candidate's audio (no actual playback in tests).
        if (url.pathname === '/fixture-audio.wav') {
          res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': tinyWav.length, 'accept-ranges': 'bytes' });
          return res.end(tinyWav);
        }
        const file = path.resolve(paths.public, `.${url.pathname}`);
        if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
        return serveFile(req, res, file, paths.public);
      } catch (err) { fail(res, err); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

    // ---- Browser setup ----
    const browser = await launchBrowser({ width: 1440, height: 1000 });
    t.after(() => browser.close());
    const cdp = browser.cdp;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + r.exceptionDetails.exception?.description);
      return r.result.value;
    };
    const wait = async (expression) => {
      for (let i = 0; i < 100; i++) {
        if (await evalJs(expression)) return;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error(`Browser condition timed out: ${expression};\n${await evalJs('document.body.innerText.slice(0,400)')}`);
    };
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
    await wait('window.fixtureReady');

    // ---- 1. Open editor to the Sounds step ----
    await evalJs(`window.openEditor('sounds')`);
    await wait(`document.querySelector('.ew')?.dataset.ewStep === 'sounds'`);

    // The voice audition section heading and at least one unit row must appear
    await wait(`document.querySelector('#ew-va-heading') !== null`);
    const unitRows = await evalJs(`document.querySelectorAll('[data-va-unit]').length`);
    assert.equal(unitRows, 1, '1 narration unit row rendered');

    // Two pick buttons — one per candidate
    const pickBtns = await evalJs(`document.querySelectorAll('[data-va-pick]').length`);
    assert.equal(pickBtns, 2, '2 candidate buttons (one per seed)');

    // ---- 2. Before any explicit pick: default candidate (seed 200) is shown as active ----
    // The panel marks selectedCandidateId as the current pick when no explicit pick exists.
    await wait(`document.querySelector('[data-va-pick][aria-pressed="true"]') !== null`);
    const defaultPressedSeed = await evalJs(`document.querySelector('[data-va-pick][aria-pressed="true"]').dataset.pickSeed`);
    assert.equal(defaultPressedSeed, '200', 'default selection (seed 200) is shown as active before any pick');

    // The "AI pasand" label appears on the default candidate because smartPickSeed matches the default
    const aiHint = await evalJs(`document.querySelector('.ew-va-ai') !== null`);
    assert.ok(aiHint, 'AI hint label shown for the smart-pick candidate');

    // ---- 3. Click "Ye wala" on the first candidate (seed 100) — overrides the default ----
    await evalJs(`document.querySelectorAll('[data-va-pick]')[0].click()`);
    await wait(`document.querySelector('[data-va-pick][aria-pressed="true"]')?.dataset.pickSeed === '100'`);
    const pressedSeed = await evalJs(`document.querySelector('[data-va-pick][aria-pressed="true"]').dataset.pickSeed`);
    assert.equal(pressedSeed, '100', 'seed 100 is marked as picked (overrides the default)');

    // Server-side: draft now contains voice.pick for u01/seed=100
    const draftAfterPick1 = getEditorDraft(db, item.id);
    assert.ok(draftAfterPick1.dirty, 'draft is dirty after pick');
    const picks1 = draftAfterPick1.project.package.voice?.pickedSeeds ?? [];
    assert.equal(picks1.length, 1, 'exactly one picked seed recorded');
    assert.equal(picks1[0].unitId, 'u01');
    assert.equal(picks1[0].seed, 100);

    // ---- 4. Switch back to seed 200: replaces the pick for the same unit ----
    await evalJs(`document.querySelectorAll('[data-va-pick]')[1].click()`);
    await wait(`document.querySelector('[data-va-pick][aria-pressed="true"]')?.dataset.pickSeed === '200'`);
    const picks2 = getEditorDraft(db, item.id).project.package.voice?.pickedSeeds ?? [];
    assert.equal(picks2.length, 1, 'second pick replaces first (same unit, no duplicate)');
    assert.equal(picks2[0].seed, 200, 'seed 200 is now the explicit pick');

    // ---- 5. Undo (first): reverts to seed 100 explicit pick ----
    const revAfterPick2 = getEditorDraft(db, item.id).rev;
    await evalJs(`fetch('/api/content/${encodeURIComponent(item.id)}/editor/undo',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rev:${revAfterPick2}})})`);
    await new Promise(r => setTimeout(r, 200));
    const picksAfterUndo1 = getEditorDraft(db, item.id).project.package.voice?.pickedSeeds ?? [];
    assert.equal(picksAfterUndo1.length, 1, 'first undo: pick-seed-200 command undone, pick-seed-100 is restored');
    assert.equal(picksAfterUndo1[0].seed, 100, 'first undo: seed 100 restored');

    // ---- 6. Undo (second): all explicit picks gone; panel falls back to selectedCandidateId ----
    const revAfterUndo1 = getEditorDraft(db, item.id).rev;
    await evalJs(`fetch('/api/content/${encodeURIComponent(item.id)}/editor/undo',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rev:${revAfterUndo1}})})`);
    await new Promise(r => setTimeout(r, 200));
    const picksAfterUndo2 = getEditorDraft(db, item.id).project.package.voice?.pickedSeeds ?? [];
    assert.equal(picksAfterUndo2.length, 0, 'second undo: all explicit picks cleared');
  });

// Issue 3 (LOW): Sounds step shows the stale-picks warning when the server returns
// stalePicks:true (script was edited after voice picks were made).
test('voice audition panel: stale warning shown when script changed after voice picks',
  { skip: !locateBrowser(), timeout: 120_000 },
  async (t) => {
    const db = freshDb('voice-stale-browser');
    const settings = settingsFor(db, { production: { voice: { provider: 'indicf5' } } });
    const item = createContentItem(db, { title: 'Stale picks fixture', series: 'ai-in-30', pillar: 'tutorial' });
    const source = packageFromIdea(getIdea('token-basics'), settings);
    addVersion(db, item.id, {
      ...source,
      presenter: { mode: 'none', assetId: null, focusY: 0.4 },
      voice: { engine: 'indicf5' },
    }, { createdBy: 'test' });

    // VC response where picks are stale — available:false + stalePicks:true
    const staleVc = {
      available: false,
      versionId: currentVersion(db, item.id).id,
      runId: null,
      units: [],
      reason: 'No preserved candidates match this exact narration.',
      stalePicks: true,
      staleWarning: 'Voice takes purane ho gaye — script badli, naye takes banao',
    };

    const router = createRouter();
    registerEditor(router, { db, getSettings: () => settings });
    registerEditorResources(router, { db });

    // C2 Slice 3: same shell() guard — urls.video must be truthy.
    const detail = () => ({
      item: db.get('SELECT * FROM content_items WHERE id=?', item.id),
      version: currentVersion(db, item.id),
      versions: db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', item.id),
      render: null,
      urls: { video: '/fixture-stub.mp4', cover: null, srt: null, vtt: null, fb: null, fbNeedsReview: false, scenes: [] },
    });

    router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings }));
    router.get('/api/content/:id', (req, res) => ok(res, detail()));
    router.get('/api/content/:id/jobs', (req, res) => ok(res, []));
    router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
    router.get('/api/content/:id/hooks', (req, res) => ok(res, []));
    router.get('/api/content/:id/voice-candidates', (req, res) => ok(res, staleVc));
    router.get('/api/content/:id/editor/captions', (req, res) => ok(res, { cues: [] }));

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const match = router.match(req.method, url.pathname);
        if (match) return await match.handler(req, res, match.params, url);
        if (url.pathname === '/') return send(res, 200, PAGE, { 'content-type': 'text/html; charset=utf-8' });
        if (url.pathname === '/fixture.js') return send(res, 200, FIXTURE, { 'content-type': 'text/javascript; charset=utf-8' });
        const file = path.resolve(paths.public, `.${url.pathname}`);
        if (!file.startsWith(paths.public + path.sep)) return send(res, 404, 'not found');
        return serveFile(req, res, file, paths.public);
      } catch (err) { fail(res, err); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));

    const browser = await launchBrowser({ width: 1440, height: 1000 });
    t.after(() => browser.close());
    const cdp = browser.cdp;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + r.exceptionDetails.exception?.description);
      return r.result.value;
    };
    const wait = async (expression) => {
      for (let i = 0; i < 100; i++) {
        if (await evalJs(expression)) return;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error(`Timed out: ${expression};\n${await evalJs('document.body.innerText.slice(0,400)')}`);
    };
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
    await wait('window.fixtureReady');

    await evalJs(`window.openEditor('sounds')`);
    await wait(`document.querySelector('.ew')?.dataset.ewStep === 'sounds'`);

    // The stale warning element must be visible; the pick panel must NOT appear
    await wait(`document.querySelector('[data-va-stale]') !== null`);
    const warningText = await evalJs(`document.querySelector('[data-va-stale]').textContent`);
    assert.ok(/outdated/i.test(warningText), 'Stale warning visible in Sounds step');
    const pickBtns = await evalJs(`document.querySelectorAll('[data-va-pick]').length`);
    assert.equal(pickBtns, 0, 'no pick buttons when stale (would be for the wrong script)');
  });
