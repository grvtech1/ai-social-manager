// Setup page — animated presenter rig card (Gap 2, 30 Oct 2026).
// Tests:
//   - The animated rig card appears in Setup → Creator → Presenter section when
//     /api/presenter/animated/status returns configured=true.
//   - The card shows the rigDir and rhubarbPath basenames from the API.
//   - Changing the defaultMode select to 'animated' fires 0 animated-render calls.
//   - The 'animated' option exists in the defaultMode select.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { ok, fail, send, createRouter, serveFile } from '../src/web/http.js';
import { paths } from '../src/config.js';
import { locateBrowser, launchBrowser } from '../src/media/cdp.js';

// Minimal settings stub — get() uses optional chaining so sparse is fine.
const SETTINGS_RESP = {
  settings: {
    onboarding: { completed: true },
    presenter: { defaultMode: 'none', photoAssetId: null, focusY: 0.5, presenterHeight: 800,
      speakingIndicator: false, jumpZoom: false, cameraLayout: 'face', splitOrder: 'clipTop',
      background: 'original', look: 'polish', animated: { rigDir: '', rhubarbPath: '' } },
    brand: { name: 'Test brand', positioning: '', promise: '', tone: '',
      handles: { instagram: '@test', youtube: '' },
      colors: { background: '#ffffff', surface: '#f5f5f5', primary: '#0055cc',
        accent: '#cc5500', text: '#111111', muted: '#777777' },
      cardStyles: { ai_tech_news: 'blue', tech_gadget: 'blue', ai_tool: 'blue',
        workaround: 'blue', other: 'blue' } },
    aiEdit: { fromRecorder: false, engine: 'lines', speed: 1.0, pauseScale: 1.0,
      gapSeconds: 0.2, pointGapSeconds: 0.4 },
    production: { wordsPerSecond: 2.5,
      voice: { provider: 'sapi', sapiVoice: '', kokoroVoice: '', kokoroSpeed: 1.0 },
      timing: { method: 'estimate' },
      screenTutorial: { privacyBlur: true, idleSpeedUp: true, idleMaxSpeed: 4,
        stabilize: 'auto', followCursor: false, alwaysBlur: [] } },
    stock: { orientation: 'portrait', maxClipMB: 100 },
    publishing: { mode: 'standard', platforms: [] },
    analytics: { snapshotAgesHours: [1, 6, 24], weeklyReportDay: 'Mon',
      weeklyReportTime: '09:00', minPostsForComparison: 5 },
    backup: { keep: 7, dailyTime: '03:00', copyToDir: '', pruneRendersAfterDays: 30 },
    review: { humanOnly: false, acceptStandardAiDisclosure: false, acceptedVoices: [] },
    notifications: { notifyOnReview: false, notifyOnFailure: false,
      notifyOnPublish: false, dailyBrief: false },
    export: { weeklyBundle: false, weeklyBundleDay: 'Mon', weeklyBundleTime: '09:00',
      carousel: false },
    cloud: { enabled: false, accelerator: 'NvidiaTeslaT4', batchDelayMinutes: 5,
      maxWaitMinutes: 60, voiceEnhance: false, fallbackToLaptop: true, keepOnKaggle: false },
    ai: { freeFallbacks: false },
    community: { keywordDm: { enabled: false, followAsk: false, followLine: '' } },
    strategy: {},
    series: [],
  },
  problems: [],
  aiPause: null,
};

const PAGE = '<!doctype html><html><head>'
  + '<meta name="csrf-token" content="fixture">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css">'
  + '</head><body>'
  + '<main id="view"></main>'
  + '<div id="toasts"></div>'
  + '<script type="module" src="/fixture.js"></script>'
  + '</body></html>';

// Fixture: count animated-render calls; expose window.loadPresenterTab()
const FIXTURE = "import {api,state,mount} from '/js/lib.js';"
  + "import {render} from '/js/views/setup.js';"
  + "window.animatedRenderCalls=0;"
  + "const _f=window.fetch;"
  + "window.fetch=(u,...a)=>{"
  + "  if(/\\/animated-render/.test(String(u)))window.animatedRenderCalls++;"
  + "  return _f(u,...a);"
  + "};"
  + "window.loadPresenterTab=async()=>{"
  + "  state.settings=null;"
  + "  await render(document.getElementById('view'),[],{tab:'creator'});"
  + "};"
  + "window.fixtureReady=true;";

test('Setup: animated rig card shown with configured paths; choosing type=animated triggers 0 renders', {
  skip: !locateBrowser(),
  timeout: 90000,
}, async (t) => {
  const router = createRouter();
  router.get('/api/settings', (_req, res) => ok(res, SETTINGS_RESP));
  router.put('/api/settings', (_req, res) => ok(res, SETTINGS_RESP));
  router.get('/api/assets', (_req, res) => ok(res, []));
  router.get('/api/presenter/animated/status', (_req, res) => ok(res, {
    configured: true,
    rigDir: 'muse',
    rhubarbPath: 'rhubarb.exe',
  }));
  router.get('/api/ops', (_req, res) => ok(res, { ops: { emergencyStop: false } }));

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
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

  const browser = await launchBrowser({ width: 1440, height: 900 });
  t.after(() => browser.close());
  const cdp = browser.cdp;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.text + ': ' + r.exceptionDetails.exception?.description);
    }
    return r.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evalJs(expression)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(
      `Browser condition timed out: ${expression}; body: ${await evalJs('document.body.innerText.slice(0,400)')}`,
    );
  };
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate',
    { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await wait('window.fixtureReady');

  // 1. Load the creator tab — renders brand + presenter sections
  await evalJs('window.loadPresenterTab()');
  // Wait for the animated rig card to appear (rendered async by sectionView)
  await wait('Boolean(document.getElementById("animated-rig-card"))');

  // 2. Rig directory basename is shown
  const rigDirText = await evalJs('document.getElementById("animated-rig-dir")?.textContent ?? ""');
  assert.match(rigDirText, /muse/, 'rig card must show the rigDir basename from the status API');

  // 3. Rhubarb path basename is shown
  const rhubarbText = await evalJs(
    'document.getElementById("animated-rhubarb-path")?.textContent ?? ""',
  );
  assert.match(rhubarbText, /rhubarb/, 'rig card must show the rhubarbPath basename from the status API');

  // 4. The presenter defaultMode select must offer 'animated' as an option
  const hasAnimatedOption = await evalJs(
    'Boolean(document.querySelector(\'[name="presenter.defaultMode"] option[value="animated"]\')'
    + ')',
  );
  assert.ok(hasAnimatedOption, 'presenter defaultMode select must include animated option');

  // 5. Choosing type=animated must trigger 0 animated-render calls (pure settings form change)
  await evalJs('document.querySelector(\'[name="presenter.defaultMode"]\').value = "animated"');
  // Give any event handlers a tick to fire
  await new Promise((r) => setTimeout(r, 150));
  const renderCalls = await evalJs('window.animatedRenderCalls');
  assert.equal(renderCalls, 0,
    'changing the presenter type select to animated must not trigger any animated-render API calls');
});
