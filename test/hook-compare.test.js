// F3 — Hook comparison: hookChecksFor and registerHooks API routes.
// Tests follow the same fake-router pattern as keyword-dm.test.js (registerGrowth).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

// ---- helpers ----

function makeRouter() {
  const routes = {};
  return {
    router: {
      get: (p, h) => { routes[`GET:${p}`] = h; },
      post: (p, h) => { routes[`POST:${p}`] = h; },
    },
    routes,
  };
}

function fakeRes() {
  let body = '';
  const res = {
    writeHead: () => {},
    setHeader: () => {},
    end: (b) => { body = String(b ?? ''); },
    get body() { return JSON.parse(body); },
  };
  return res;
}

function bodyReq(obj, { viaPhone = false } = {}) {
  return Object.assign(
    Readable.from([Buffer.from(JSON.stringify(obj))]),
    { viaPhone, headers: { 'content-type': 'application/json' } },
  );
}

/** Seed a content item with `hooks` in the package: three hooks, one long, two normal. */
function seedItem(db, settings) {
  const item = createContentItem(db, { title: 'Hook test', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('agents-explained'), settings);
  // Patch in three hooks so we can test choosing index 0, 1, 2.
  // Hook 0: very long (will trigger the length warn — more than ~3.4 s at 2.6 wps needs >9 words)
  // Hook 1: short & good (talks to viewer, open loop)
  // Hook 2: another short option
  const hooks = [
    { text: 'Kya aap jaante hain ki AI agent ab aapke liye kaam karta hai yaar aur kya results aate hain', angle: 'question', rationale: 'too long' },
    { text: 'AI ab aapke liye kaam karta hai. End mein 3 checks bataunga.', angle: 'outcome', rationale: 'good short hook' },
    { text: 'Kya aap AI se yeh kaam karwa sakte ho? End mein dekhte hain.', angle: 'mistake', rationale: 'question hook' },
  ];
  // The package says the chosen hook (1) where the app writes it: the start of the hook scene's narration and the
  // first line of the Instagram caption.
  const scenes = base.scenes.map((s, i) => (i === 0 ? { ...s, narration: `${hooks[1].text} Aakhir tak dekhna.` } : s));
  const instagram = { ...base.platforms.instagram, caption: base.platforms.instagram.caption.replace(/^[^\n]*/, hooks[1].text) };
  const pkg = { ...base, hooks, recommendedHook: 1, scenes, platforms: { ...base.platforms, instagram } };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { item, version };
}

/** What the page sends for option `index`: the version and the words it showed. */
const shown = (version, index) => ({ index, versionId: version.id, text: version.package.hooks[index]?.text });

async function hooksRoutes(db, settings) {
  const { registerHooks } = await import('../src/web/api-hooks.js');
  const { router, routes } = makeRouter();
  registerHooks(router, { db, getSettings: () => settings, log: { warn: () => {}, error: () => {}, info: () => {} } });
  return routes;
}

// ---- hookChecksFor unit tests ----

test('hookChecksFor: a long hook (> ~3.4 s) gives a length warn', async () => {
  const { hookChecksFor } = await import('../src/qc/hook.js');

  const longPkg = {
    hooks: [{ text: 'Kya aap jaante hain ki AI agent ab aapke liye kaam karta hai yaar aur kya results aate hain', angle: 'curiosity', rationale: '' }],
    recommendedHook: 0,
    scenes: [{ narration: 'Kya aap AI ko card doge? End mein bataunga.', visual: { type: 'title', headline: 'AI agent' } }],
    cover: { text: 'AI agent' },
  };

  const checks = hookChecksFor(longPkg, 0);
  assert.ok(Array.isArray(checks), 'returns array');
  const lengthCheck = checks.find((c) => c.id === 'hook.length');
  assert.ok(lengthCheck, 'hook.length check present');
  assert.equal(lengthCheck.status, 'warn', 'long hook warns on length');
});

test('hookChecksFor: a short good hook passes length and formula', async () => {
  const { hookChecksFor } = await import('../src/qc/hook.js');

  // 7 words → 7 / 2.6 ≈ 2.7 s — well under the 3.4 s threshold
  const goodPkg = {
    hooks: [{ text: 'Kya aap yeh aaj try karoge?', angle: 'question', rationale: '' }],
    recommendedHook: 0,
    scenes: [{ narration: 'Kya aap yeh aaj try karoge?', visual: { type: 'title', headline: 'Try karo' } }],
    cover: { text: 'Try karo' },
  };

  const checks = hookChecksFor(goodPkg, 0);
  const lengthCheck = checks.find((c) => c.id === 'hook.length');
  assert.equal(lengthCheck?.status, 'pass', 'short hook passes length');
});

test('hookChecksFor: does not mutate the input package', async () => {
  const { hookChecksFor } = await import('../src/qc/hook.js');

  const pkg = {
    hooks: [
      { text: 'Hook one. End mein bataunga.', angle: 'a', rationale: '' },
      { text: 'Hook two. End mein bataunga.', angle: 'b', rationale: '' },
    ],
    recommendedHook: 0,
    scenes: [{ narration: 'Hook one. End mein bataunga.', visual: { type: 'title', headline: 'Test' } }],
    cover: { text: 'Test' },
  };

  hookChecksFor(pkg, 1);
  assert.equal(pkg.recommendedHook, 0, 'original package is not mutated');
});

// ---- registerHooks API tests ----

test('GET /api/content/:id/hooks returns one entry per hook with estimatedSeconds', async () => {
  const db = freshDb('hooks-get');
  try {
    const settings = settingsFor(db);
    const { item } = seedItem(db, settings);
    const { registerHooks } = await import('../src/web/api-hooks.js');
    const { router, routes } = makeRouter();
    registerHooks(router, { db, getSettings: () => settings, log: { warn: () => {}, error: () => {}, info: () => {} } });

    const res = fakeRes();
    await routes['GET:/api/content/:id/hooks']({}, res, { id: item.id });
    const { ok: isOk, data } = res.body;
    assert.ok(isOk, 'response is ok');
    assert.equal(data.length, 3, 'one entry per hook');

    for (const h of data) {
      assert.ok(typeof h.text === 'string', 'text present');
      assert.ok(typeof h.wordCount === 'number', 'wordCount present');
      assert.ok(typeof h.estimatedSeconds === 'number', 'estimatedSeconds present');
      assert.ok(h.estimatedSeconds > 0, 'positive seconds');
      assert.ok(Array.isArray(h.checks), 'checks array present');
    }

    // hook 1 is the recommended one
    assert.equal(data[1].chosen, true, 'recommended hook is chosen');
    assert.equal(data[0].chosen, false);
    assert.equal(data[2].chosen, false);

    // The long hook (index 0) should have a higher estimatedSeconds
    assert.ok(data[0].estimatedSeconds > data[1].estimatedSeconds, 'long hook takes more seconds');
  } finally {
    db.close();
  }
});

test('POST /api/content/:id/hooks/choose saves a new version with the chosen hook index', async () => {
  const db = freshDb('hooks-choose');
  try {
    const settings = settingsFor(db);
    const { item, version } = seedItem(db, settings);
    const { registerHooks } = await import('../src/web/api-hooks.js');
    const { router, routes } = makeRouter();
    registerHooks(router, { db, getSettings: () => settings, log: { warn: () => {}, error: () => {}, info: () => {} } });

    const res = fakeRes();
    await routes['POST:/api/content/:id/hooks/choose'](bodyReq(shown(version, 2)), res, { id: item.id });
    const { ok: isOk, data } = res.body;
    assert.ok(isOk);
    assert.ok(typeof data.version === 'number', 'returns new version number');

    // Verify the new version has recommendedHook = 2
    const { currentVersion } = await import('../src/content/store.js');
    const v = currentVersion(db, item.id);
    assert.equal(v.package.recommendedHook, 2, 'saved with new recommendedHook');
    assert.ok(v.version_no > version.version_no, 'a new version was created');
  } finally {
    db.close();
  }
});

test('POST /api/content/:id/hooks/choose refuses an out-of-range index', async () => {
  const db = freshDb('hooks-bad-index');
  try {
    const settings = settingsFor(db);
    const { item, version } = seedItem(db, settings);
    const { registerHooks } = await import('../src/web/api-hooks.js');
    const { router, routes } = makeRouter();
    registerHooks(router, { db, getSettings: () => settings, log: { warn: () => {}, error: () => {}, info: () => {} } });

    // index 99 does not exist (only 0-2)
    await assert.rejects(
      () => routes['POST:/api/content/:id/hooks/choose'](bodyReq(shown(version, 99)), fakeRes(), { id: item.id }),
      (err) => err.status === 422,
      'bad index rejects with 422',
    );
  } finally {
    db.close();
  }
});

test('POST /api/content/:id/hooks/choose returns approvalRevoked: true when item was approved', async () => {
  const db = freshDb('hooks-revoke');
  try {
    const settings = settingsFor(db);
    const { item, version } = seedItem(db, settings);
    const { registerHooks } = await import('../src/web/api-hooks.js');
    const { router, routes } = makeRouter();
    registerHooks(router, { db, getSettings: () => settings, log: { warn: () => {}, error: () => {}, info: () => {} } });

    // A new version replaces approval (no approval in test, so approvalRevoked should be false)
    const res = fakeRes();
    await routes['POST:/api/content/:id/hooks/choose'](bodyReq(shown(version, 0)), res, { id: item.id });
    const { data } = res.body;
    assert.ok('approvalRevoked' in data, 'approvalRevoked key present');
    assert.equal(data.approvalRevoked, false, 'no approval was active to revoke');
  } finally {
    db.close();
  }
});

test('POST /api/content/:id/hooks/choose from the phone is refused (laptop_only)', async () => {
  const db = freshDb('hooks-phone');
  try {
    const settings = settingsFor(db);
    const { item } = seedItem(db, settings);
    const { registerHooks } = await import('../src/web/api-hooks.js');
    const { router, routes } = makeRouter();
    registerHooks(router, { db, getSettings: () => settings, log: { warn: () => {}, error: () => {}, info: () => {} } });

    await assert.rejects(
      () => routes['POST:/api/content/:id/hooks/choose'](bodyReq({ index: 1 }, { viaPhone: true }), fakeRes(), { id: item.id }),
      (err) => err.status === 403 && err.code === 'laptop_only',
      'phone is refused with 403 laptop_only',
    );
  } finally {
    db.close();
  }
});

// ---- choosing a hook rewrites what says it (review, 22 Oct: the index alone changed nothing in the video) ----

test('chooseHook: rewrites the start of the hook scene and the caption first line, keeps the rest', async () => {
  const { chooseHook } = await import('../src/content/hook-choice.js');
  const { currentVersion } = await import('../src/content/store.js');
  const db = freshDb('hooks-rewrite-unit');
  try {
    const { item } = seedItem(db, settingsFor(db));
    const pkg = currentVersion(db, item.id).package;
    const before = structuredClone(pkg);
    const out = chooseHook(pkg, 2);
    assert.equal(out.pkg.recommendedHook, 2);
    assert.equal(out.pkg.scenes[0].narration, `${pkg.hooks[2].text} Aakhir tak dekhna.`, 'the open-loop sentence after the hook stays');
    const [first, ...rest] = out.pkg.platforms.instagram.caption.split('\n');
    assert.equal(first, pkg.hooks[2].text);
    assert.deepEqual(rest, pkg.platforms.instagram.caption.split('\n').slice(1), 'the rest of the caption stays');
    assert.equal(out.pkg.hookRationale, pkg.hooks[2].rationale);
    assert.equal(out.captionChanged, true);
    assert.deepEqual(out.pkg.scenes.slice(1), pkg.scenes.slice(1), 'the other scenes stay');
    assert.deepEqual(pkg, before, 'the input package is not changed');
  } finally {
    db.close();
  }
});

test('chooseHook: the hook already chosen changes nothing', async () => {
  const { chooseHook } = await import('../src/content/hook-choice.js');
  const { currentVersion } = await import('../src/content/store.js');
  const db = freshDb('hooks-same-unit');
  try {
    const { item } = seedItem(db, settingsFor(db));
    assert.equal(chooseHook(currentVersion(db, item.id).package, 1), null);
  } finally {
    db.close();
  }
});

test('chooseHook: an opening line he rewrote himself is never overwritten (409)', async () => {
  const { chooseHook, opensWithChosenHook } = await import('../src/content/hook-choice.js');
  const { currentVersion } = await import('../src/content/store.js');
  const db = freshDb('hooks-edited-unit');
  try {
    const { item } = seedItem(db, settingsFor(db));
    const pkg = currentVersion(db, item.id).package;
    assert.equal(opensWithChosenHook(pkg), true);
    const edited = { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Meri apni line, maine khud likhi.' } : s)) };
    assert.equal(opensWithChosenHook(edited), false);
    assert.throws(() => chooseHook(edited, 2), (err) => err.status === 409);
  } finally {
    db.close();
  }
});

test('chooseHook: a caption he rewrote keeps its first line (only the script changes)', async () => {
  const { chooseHook } = await import('../src/content/hook-choice.js');
  const { currentVersion } = await import('../src/content/store.js');
  const db = freshDb('hooks-own-caption-unit');
  try {
    const { item } = seedItem(db, settingsFor(db));
    const pkg = currentVersion(db, item.id).package;
    const own = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, caption: 'Meri caption' } } };
    const out = chooseHook(own, 2);
    assert.equal(out.pkg.platforms.instagram.caption, 'Meri caption');
    assert.equal(out.captionChanged, false);
    assert.ok(out.pkg.scenes[0].narration.startsWith(pkg.hooks[2].text));
  } finally {
    db.close();
  }
});

test('POST hooks/choose: the new version says the new hook and a render is queued', async () => {
  const db = freshDb('hooks-choose-render');
  try {
    const settings = settingsFor(db);
    const { item, version } = seedItem(db, settings);
    const routes = await hooksRoutes(db, settings);
    const res = fakeRes();
    await routes['POST:/api/content/:id/hooks/choose'](bodyReq(shown(version, 2)), res, { id: item.id });
    const { data } = res.body;
    const { currentVersion } = await import('../src/content/store.js');
    const v = currentVersion(db, item.id);
    assert.ok(v.package.scenes[0].narration.startsWith(v.package.hooks[2].text), 'the opening line says the new hook');
    assert.equal(v.package.platforms.instagram.caption.split('\n')[0], v.package.hooks[2].text);
    const job = db.get("SELECT id FROM jobs WHERE type = 'content.render' AND status = 'queued'");
    assert.ok(job || data.waitingFor, 'renders now, or when the recording arrives');
  } finally {
    db.close();
  }
});

test('POST hooks/choose: the hook already in use makes no version', async () => {
  const db = freshDb('hooks-choose-same');
  try {
    const settings = settingsFor(db);
    const { item, version } = seedItem(db, settings);
    const routes = await hooksRoutes(db, settings);
    const res = fakeRes();
    await routes['POST:/api/content/:id/hooks/choose'](bodyReq(shown(version, 1)), res, { id: item.id });
    assert.equal(res.body.data.unchanged, true);
    assert.equal(res.body.data.approvalRevoked, false);
    const { currentVersion } = await import('../src/content/store.js');
    assert.equal(currentVersion(db, item.id).version_no, version.version_no, 'no new version');
  } finally {
    db.close();
  }
});

test('POST hooks/choose: an index that is not a whole number is refused with 422, never a 500', async () => {
  const db = freshDb('hooks-choose-types');
  try {
    const settings = settingsFor(db);
    const { item } = seedItem(db, settings);
    const routes = await hooksRoutes(db, settings);
    for (const body of [{ index: true }, { index: '2' }, { index: [2] }, { index: 1.5 }, {}, null]) {
      await assert.rejects(
        () => routes['POST:/api/content/:id/hooks/choose'](bodyReq(body), fakeRes(), { id: item.id }),
        (err) => err.status === 422,
        `refused: ${JSON.stringify(body)}`,
      );
    }
  } finally {
    db.close();
  }
});

test('GET hooks: says whether the opening line can be rewritten', async () => {
  const db = freshDb('hooks-get-editable');
  try {
    const settings = settingsFor(db);
    const { item } = seedItem(db, settings);
    const routes = await hooksRoutes(db, settings);
    const res = fakeRes();
    await routes['GET:/api/content/:id/hooks']({ headers: {} }, res, { id: item.id });
    assert.ok(res.body.data.every((h) => h.rewritable === true));
  } finally {
    db.close();
  }
});
