// R4-W1 (Q1, Q2, Q5a): the Home first screen tells the truth.
//   Q1  problems (failed uploads, failed jobs, worker paused, a connection that expired) come FIRST, above the hero.
//   Q2  the ready-video copy comes from real data: "Open to publish", "Ready to publish · N warnings accepted"
//       (never "All checks passed" when there are warnings, or when we do not know), and the video is deep-linked.
//   Q5a the footer chips are gone.
// Dependency-free: it imports the browser modules with a stubbed document and a stubbed fetch.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} } };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const home = await import('../public/js/views/home.js');
const { HOME } = await import('../public/js/strings.js');

const ALERTS = [
  { level: 'warn', text: '3 job(s) failed in the last 24 h.', action: 'operations' },
  { level: 'warn', text: 'Big story not found in Ideas: "A new model"', action: 'research' },
  { level: 'danger', text: '2 post(s) failed.', action: 'publishing' },
  { level: 'danger', text: 'youtube connection expired: token expired', action: 'publishing' },
];
const READY = { id: 'c1', title: 'Stop repeating', state: 'approved', warnings: 9 };
const overview = (extra = {}) => ({ counts: { approved: 1 }, reviewQueue: [], inProgress: [], readyToRecord: { count: 0, items: [] }, alerts: [], worker: { running: true }, ...extra });

test('heroStep: problems come first, danger before warn, Ideas news left out, and the ready video is still the next step', () => {
  const ns = home.heroStep(overview({ alerts: ALERTS }), READY);
  assert.deepEqual(ns.problems.map((p) => p.text), [
    '2 post(s) failed.',
    'youtube connection expired: token expired',
    '3 job(s) failed in the last 24 h.',
  ]);
  assert.equal(ns.btn, HOME.nextStepApproved_btn, 'the next step is not dropped');
});

test('heroStep: no alerts and a running worker means no problems', () => {
  assert.deepEqual(home.heroStep(overview(), READY).problems, []);
});

test('heroStep: a paused worker is a problem once, even when an alert already says so', () => {
  const paused = home.heroStep(overview({ worker: { running: false } }), READY);
  assert.deepEqual(paused.problems.map((p) => p.text), ['Background work is paused.']);
  const twice = home.heroStep(overview({ worker: { running: false }, alerts: [{ level: 'warn', text: 'Background work is paused. Resume it on the System page.', action: 'operations' }] }), READY); // R4-W1 W1-D: the server's new plain text
  assert.equal(twice.problems.length, 1);
});

test('heroStep: an approved video with 9 warnings says so and never "All checks passed"', () => {
  const ns = home.heroStep(overview(), READY);
  assert.match(ns.sub, /Ready to publish · 9 warnings accepted/);
  assert.doesNotMatch(ns.sub, /All checks passed/);
  assert.equal(ns.btn, 'Open to publish');
});

test('heroStep: the video is deep-linked, not "#/studio"', () => {
  const ns = home.heroStep(overview(), READY);
  assert.equal(ns.href, '#/studio/c1');
  assert.equal(ns.item.id, 'c1');
});

test('HOME copy: "All checks passed" only when warnings are known to be 0; one warning is singular', () => {
  assert.equal(HOME.nextStepApproved_btn, 'Open to publish');
  assert.equal(HOME.nextStepApproved_sub(0), 'All checks passed. Ready to publish.');
  assert.equal(HOME.nextStepApproved_sub(1), 'Ready to publish · 1 warning accepted');
  assert.equal(HOME.nextStepApproved_sub(null), 'Ready to publish.');
  assert.equal(HOME.nextStepApproved_sub(undefined), 'Ready to publish.');
  for (let n = 1; n <= 20; n += 1) assert.doesNotMatch(HOME.nextStepApproved_sub(n), /All checks passed/, `${n} warnings`);
});

// --- the whole view, with a stubbed fetch ------------------------------------------------------
const KNOWN = new Set(['/api/overview', '/api/my-videos', '/api/brief', '/api/ai/health', '/api/ops', '/api/content?state=approved', '/api/content/c1']);
const CHECKS = [...Array(9).fill({ status: 'warn' }), ...Array(5).fill({ status: 'manual' }), { status: 'pass' }];

async function renderHome(o, checks = CHECKS) {
  const seen = [];
  const routes = { '/api/overview': o, '/api/content?state=approved': [{ id: 'c1', title: 'Stop repeating' }], '/api/content/c1': { qc: { checks }, urls: { cover: '/media/c1.jpg' } } };
  globalThis.fetch = async (path) => {
    seen.push(path);
    const body = path in routes ? { ok: true, data: routes[path] } : { ok: false, error: { message: 'not stubbed' } };
    return { status: 200, json: async () => body };
  };
  const el = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
  const view = await home.render(el);
  view.destroy();
  return { html: el.innerHTML, seen };
}

test('Home: the "Needs attention" band is above the hero, the hero button deep-links the video, no footer chips', async () => {
  const { html } = await renderHome(overview({ alerts: ALERTS }));
  const band = html.indexOf('Needs attention');
  const hero = html.indexOf('home-h1');
  assert.ok(band > -1, 'the band is there');
  assert.ok(hero > -1 && band < hero, 'problems come before the hero');
  assert.match(html, /Ready to publish · 9 warnings accepted/);
  assert.doesNotMatch(html, /All checks passed/);
  assert.match(html, /<a class="btn-cta" href="#\/studio\/c1">Open to publish/);
  assert.doesNotMatch(html, /home-quicklinks/, 'Q5a: the footer chips are gone');
  assert.doesNotMatch(html, /Post now/);
});

test('Home: no problems means no band', async () => {
  const { html } = await renderHome(overview());
  assert.doesNotMatch(html, /Needs attention/);
});

test('Home: only endpoints that already exist are called', async () => {
  const { seen } = await renderHome(overview({ alerts: ALERTS }));
  const strange = seen.filter((p) => !KNOWN.has(p));
  assert.deepEqual(strange, [], 'no new server calls');
});

// R4-W1 review fix (F1): a red check that was approved with a reason (failsCanOverride) keeps status 'fail', so it must count
// as accepted too; otherwise a video with 0 warnings and 1 overridden fail was shown as "All checks passed".
test('Home: an overridden red check is counted as accepted, never "All checks passed"', async () => {
  const { html } = await renderHome(overview(), [{ status: 'fail' }, { status: 'manual' }, { status: 'pass' }]);
  assert.match(html, /Ready to publish · 1 warning accepted/);
  assert.doesNotMatch(html, /All checks passed/);
});

test('Home: warnings and overridden fails add up; manual checks stay out', async () => {
  const { html } = await renderHome(overview(), [{ status: 'warn' }, { status: 'warn' }, { status: 'fail' }, { status: 'manual' }, { status: 'pass' }]);
  assert.match(html, /Ready to publish · 3 warnings accepted/);
});

test('Home: all checks green (only pass and manual) still says "All checks passed"', async () => {
  const { html } = await renderHome(overview(), [{ status: 'pass' }, { status: 'manual' }]);
  assert.match(html, /All checks passed\. Ready to publish\./);
});
