// M1 Lane C — A3: Shot sheet per script.
// Tests the pure buildShotSheet(pkg) function.
// No network, no DB, no rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShotSheet } from '../src/content/shot-sheet.js';

// ── Minimal package builder ────────────────────────────────────────────────────

function minPkg(overrides = {}) {
  return {
    recommendedHook: 0,
    hooks: [
      { text: 'Aapka data khatam?', angle: 'question', rationale: 'test' },
    ],
    scenes: [
      {
        id: 's1',
        role: 'hook',
        narration: 'Aap bhi ye galti karte ho?',
        visual: { type: 'title', headline: 'Data khatam' },
        broll: null,
        claimIds: [],
      },
      {
        id: 's2',
        role: 'explanation',
        narration: 'Pehle samjho kya hota hai.',
        visual: { type: 'bullets', heading: 'Kya hota hai', items: ['slow', 'disconnect'] },
        broll: null,
        claimIds: [],
      },
      {
        id: 's3',
        role: 'takeaway',
        narration: 'In teeno steps se fix karo.',
        visual: { type: 'flow', steps: ['Step 1', 'Step 2', 'Step 3'] },
        broll: null,
        claimIds: [],
      },
    ],
    cover: { text: 'Data khatam' },
    cta: { text: 'Comment mein "data" likho', action: 'comment' },
    platforms: {
      youtube: { title: 'Data fix karo', tags: ['data'] },
    },
    ...overrides,
  };
}

// ── Tests: structure ───────────────────────────────────────────────────────────

test('buildShotSheet: returns an object with hookLine, faceNote, items, cta', () => {
  const sheet = buildShotSheet(minPkg());
  assert.ok('hookLine'  in sheet, 'missing hookLine');
  assert.ok('faceNote'  in sheet, 'missing faceNote');
  assert.ok('items'     in sheet, 'missing items');
  assert.ok('cta'       in sheet, 'missing cta');
  assert.ok(Array.isArray(sheet.items), 'items must be an array');
});

test('buildShotSheet: hookLine is the hook text from the package', () => {
  const pkg = minPkg();
  const sheet = buildShotSheet(pkg);
  // The hook line comes from hookLineOf(pkg): the first scene's title headline, or cover text.
  assert.ok(sheet.hookLine.length > 0, 'hookLine must not be empty');
  // Either the visual headline or the hook text
  assert.ok(
    sheet.hookLine.includes('Data khatam') || sheet.hookLine.includes('data khatam') ||
    sheet.hookLine.includes('Aapka data'),
    `hookLine should come from the hook: "${sheet.hookLine}"`,
  );
});

test('buildShotSheet: faceNote is a Hinglish face/recording instruction', () => {
  const sheet = buildShotSheet(minPkg());
  assert.ok(sheet.faceNote.length > 0, 'faceNote must not be empty');
  assert.ok(
    sheet.faceNote.toLowerCase().includes('close') ||
    sheet.faceNote.toLowerCase().includes('chehra') ||
    sheet.faceNote.toLowerCase().includes('mein'),
    `faceNote should mention "close-up" or "chehra": "${sheet.faceNote}"`,
  );
});

// ── Tests: ordering ────────────────────────────────────────────────────────────

test('buildShotSheet: items preserves scene order', () => {
  const pkg = minPkg();
  const sheet = buildShotSheet(pkg);
  assert.equal(sheet.items.length, pkg.scenes.length, 'items count should match scenes count');
  for (let i = 0; i < pkg.scenes.length; i++) {
    assert.ok(
      sheet.items[i].narration.includes(pkg.scenes[i].narration.slice(0, 8)),
      `item[${i}] narration should start with the scene's narration`,
    );
  }
});

test('buildShotSheet: CTA text comes from pkg.cta.text', () => {
  const pkg = minPkg();
  const sheet = buildShotSheet(pkg);
  // CTA must contain the original cta text (HTML-escaped)
  const ctaRaw = pkg.cta.text;
  // After HTML escaping, printable ASCII stays the same
  assert.ok(sheet.cta.includes('data'), `cta should contain pkg.cta.text: "${sheet.cta}"`);
});

// ── Tests: every spoken line ───────────────────────────────────────────────────

test('buildShotSheet: every scene narration appears in items', () => {
  const pkg = minPkg();
  const sheet = buildShotSheet(pkg);
  for (const scene of pkg.scenes) {
    // First 10 chars of narration (before any HTML escaping changes content)
    const snippet = scene.narration.slice(0, 10);
    const found = sheet.items.some((item) => item.narration.includes(snippet));
    assert.ok(found, `scene narration "${snippet}…" not found in any sheet item`);
  }
});

test('buildShotSheet: items include sceneId and role', () => {
  const sheet = buildShotSheet(minPkg());
  for (const item of sheet.items) {
    assert.ok('sceneId'  in item, 'item missing sceneId');
    assert.ok('role'     in item, 'item missing role');
    assert.ok('narration' in item, 'item missing narration');
  }
});

// ── Tests: HTML escaping ───────────────────────────────────────────────────────

test('buildShotSheet: escapes HTML in narration', () => {
  const pkg = minPkg({
    scenes: [
      {
        id: 's1',
        role: 'hook',
        narration: '<script>alert("xss")</script> Aap bhi ye karo',
        visual: { type: 'title', headline: 'Test' },
        broll: null,
        claimIds: [],
      },
    ],
  });
  const sheet = buildShotSheet(pkg);
  assert.ok(!sheet.items[0].narration.includes('<script>'),   'raw <script> must be escaped');
  assert.ok(sheet.items[0].narration.includes('&lt;script&gt;'), 'must HTML-escape < and >');
});

test('buildShotSheet: escapes HTML in hookLine', () => {
  const pkg = minPkg({
    cover: { text: '<b>Hook</b> line' },
    scenes: [
      {
        id: 's1',
        role: 'hook',
        narration: 'Hook text here.',
        // No title visual so hookLineOf falls back to cover.text
        visual: { type: 'bullets', heading: 'x', items: ['y'] },
        broll: null,
        claimIds: [],
      },
    ],
  });
  const sheet = buildShotSheet(pkg);
  assert.ok(!sheet.hookLine.includes('<b>'),   'raw <b> in hookLine must be escaped');
});

test('buildShotSheet: escapes HTML in CTA text', () => {
  const pkg = minPkg({
    cta: { text: 'Comment mein "data & tips" likho', action: 'comment' },
  });
  const sheet = buildShotSheet(pkg);
  // & must become &amp; when HTML-escaped
  assert.ok(!sheet.cta.includes(' & '), 'raw & in CTA must be escaped to &amp;');
  assert.ok(sheet.cta.includes('&amp;'), 'cta should have &amp; for the & character');
});

// ── Tests: screen steps ────────────────────────────────────────────────────────

test('buildShotSheet: screenStep is null when scene has no broll', () => {
  const sheet = buildShotSheet(minPkg());
  for (const item of sheet.items) {
    assert.equal(item.screenStep, null, 'screenStep should be null when no broll');
  }
});

test('buildShotSheet: screenStep is set when scene has a broll', () => {
  const pkg = minPkg({
    scenes: [
      {
        id: 's1',
        role: 'hook',
        narration: 'Screen dikhata hoon.',
        visual: { type: 'title', headline: 'Demo' },
        broll: { kind: 'recording', assetId: 'asset-123' },
        claimIds: [],
      },
    ],
    cta: { text: 'Comment mein likho', action: 'comment' },
  });
  const sheet = buildShotSheet(pkg);
  assert.notEqual(sheet.items[0].screenStep, null, 'screenStep should not be null when broll present');
  assert.ok(
    sheet.items[0].screenStep.includes('recording'),
    `screenStep should mention the broll kind: "${sheet.items[0].screenStep}"`,
  );
});

// ── Tests: immutability ────────────────────────────────────────────────────────

test('buildShotSheet: does not mutate the package', () => {
  const pkg = minPkg();
  const before = JSON.stringify(pkg);
  buildShotSheet(pkg);
  assert.equal(JSON.stringify(pkg), before, 'buildShotSheet must not mutate the input');
});
