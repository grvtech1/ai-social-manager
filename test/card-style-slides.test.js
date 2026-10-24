// Card style: scene rendering (7 types × 3 styles), caption colour decoupling, settings defaults,
// package schema field, and per-video setCardStyle action.
// Run: node --test --test-concurrency=1 test/card-style.test.js
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';

// ─── base fixtures ────────────────────────────────────────────────────────────

const BASE = {
  brand: {
    name: 'Test',
    colors: {
      background: '#0B1020', surface: '#161E3A', primary: '#7C5CFF', accent: '#22D3EE',
      text: '#F5F7FF', muted: '#A9B1D6', warning: '#FBBF24', success: '#34D399', danger: '#F87171',
    },
    cardStyles: { ai_tech_news: 'blue', tech_gadget: 'blue', ai_tool: 'pink', workaround: 'neo', other: 'blue' },
    handles: { instagram: '', youtube: '' },
  },
  production: {
    safeArea: { top: 220, bottom: 470, left: 72, right: 150 },
    captions: {
      fontSize: 68, maxCharsPerLine: 24, maxLines: 2,
      highlightWord: true, popScale: true, keyTerms: true, source: 'spoken',
      colors: { text: '#FFFFFF', active: '#FFD23F', key: '#FFD23F' },
    },
    motion: 'dynamic',
  },
  presenter: { splitOrder: 'faceTop', focusY: 0.4, presenterHeight: 960 },
};

// One fixture per scene type: enough content for the renderer not to emit overflow on a full frame.
const VISUALS = [
  { type: 'title', kicker: 'AI News', headline: 'ChatGPT adds memory\nto all plans', sub: 'Rolls out this week' },
  { type: 'bullets', heading: 'Three things to try', items: ['Open a new chat', 'Type "remember this"', 'Check settings'], marker: 'number' },
  { type: 'flow', heading: 'How it works', steps: ['You say something', 'GPT stores it', 'Next chat — it remembers'] },
  { type: 'compare', heading: 'Before vs After', leftLabel: 'Before', leftText: 'You repeat yourself.', rightLabel: 'After', rightText: 'GPT recalls your preferences.' },
  { type: 'stat', value: '100M+', label: 'Users who can now use memory in ChatGPT' },
  { type: 'prompt', label: 'Try this prompt', text: 'Remember I prefer short, direct answers.' },
  { type: 'code', label: 'Terminal', lines: ['$ curl https://api.openai.com/v1/me', '  HTTP 200'] },
];

// ─── 1. packageSchema: cardStyle field ───────────────────────────────────────

test('packageSchema: blue/pink/neo accepted; absent accepted; invalid string rejected', async () => {
  const { validatePackage } = await import('../src/content/package-schema.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const base = packageFromIdea(getIdea('token-basics'), settings);

    for (const style of ['blue', 'pink', 'neo']) {
      assert.equal(validatePackage({ ...base, cardStyle: style }).ok, true, `'${style}' accepted`);
    }
    // absent = optional field → valid
    assert.equal(validatePackage({ ...base }).ok, true, 'absent cardStyle is valid');

    // invalid value not in enum
    const bad = validatePackage({ ...base, cardStyle: 'purple' });
    assert.equal(bad.ok, false, 'invalid value rejected');
    assert.ok(bad.issues.some((i) => i.path === 'cardStyle'), 'error reported on cardStyle path');
  } finally {
    db.close();
  }
});

// ─── 2. sceneSvg: 7 types × 3 styles, no overflow on full frame ───────────────

test('sceneSvg: all 7 scene types render without overflow on full frame for every card style', async () => {
  const { sceneSvg, layoutFrame } = await import('../src/media/slides.js');
  const { withCardStyle } = await import('../src/media/card-style.js');

  const failures = [];
  for (const styleId of ['blue', 'pink', 'neo']) {
    const settings = withCardStyle(BASE, { cardStyle: styleId, topic: { title: 'AI news' } });
    const frame = layoutFrame(settings);
    for (const visual of VISUALS) {
      const { overflow } = sceneSvg({ visual, settings, frame });
      if (overflow.length) failures.push(`${styleId} ${visual.type}: ${overflow.join(', ')}`);
    }
  }
  assert.deepEqual(failures, [], 'no overflow on any full-frame scene');
});

// ─── 3. sceneSvg: SVG uses card-style backdrop, not dark brand background ─────

test('sceneSvg: output SVG does not contain the dark #0B1020 brand background', async () => {
  const { sceneSvg, layoutFrame } = await import('../src/media/slides.js');
  const { withCardStyle } = await import('../src/media/card-style.js');

  for (const styleId of ['blue', 'pink', 'neo']) {
    const settings = withCardStyle(BASE, { cardStyle: styleId, topic: { title: 'AI news' } });
    const frame = layoutFrame(settings);
    const { svg } = sceneSvg({ visual: VISUALS[0], settings, frame });
    assert.ok(!svg.includes('#0B1020'), `${styleId}: dark brand background must not appear in scene SVG`);
  }
});

// ─── 4. buildAss: reads cap.colors, not brand.colors ─────────────────────────

test('buildAss: caption colours from production.captions.colors; brand.colors.text not used', async () => {
  const { buildAss } = await import('../src/media/captions.js');
  const { layoutFrame } = await import('../src/media/slides.js');

  // Use distinctive hex values so each colour has an unambiguous ASS fingerprint.
  // ASS format: &H00<BB><GG><RR>  (reverse byte order).
  //   cap text   #112233  →  &H00332211  (contains '332211')
  //   cap active #445566  →  &H00665544  (contains '665544')
  //   brand text #AABBCC  →  &H00CCBBAA  (contains 'CCBBAA') — must NOT appear
  const settings = {
    ...BASE,
    brand: { ...BASE.brand, colors: { ...BASE.brand.colors, text: '#AABBCC' } },
    production: {
      ...BASE.production,
      captions: { ...BASE.production.captions, colors: { text: '#112233', active: '#445566', key: '#778899' } },
    },
  };
  const frame = layoutFrame(settings);
  const cues = [{ start: 0, end: 2, text: 'Hello world' }];
  const { ass } = buildAss(cues, { settings, frame });

  assert.ok(ass.includes('332211'), 'cap.colors.text (#112233) present in ASS as 332211');
  assert.ok(ass.includes('665544'), 'cap.colors.active (#445566) present in ASS as 665544');
  assert.ok(!ass.includes('CCBBAA'), 'brand.colors.text (#AABBCC → CCBBAA) must not be used for captions');
});

// ─── 5. Settings defaults: brand.cardStyles and captions.colors ───────────────

test('default settings include brand.cardStyles and production.captions.colors with correct values', () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    assert.deepEqual(settings.brand.cardStyles, {
      ai_tech_news: 'blue',
      tech_gadget: 'blue',
      ai_tool: 'pink',
      workaround: 'neo',
      other: 'blue',
    });
    // The spoken word yellow, the script's key words cyan (another hue, so the moving yellow shows on a key word).
    assert.deepEqual(settings.production.captions.colors, {
      text: '#FFFFFF',
      active: '#FFD23F',
      key: '#22D3EE',
    });
  } finally {
    db.close();
  }
});

// ─── 6. Backward compat: old settings without new fields get defaults ──────────

test('settings stored without brand.cardStyles or captions.colors load with correct defaults', async () => {
  const { loadSettings } = await import('../src/core/settings.js');
  const db = freshDb();
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, '2026-10-01T00:00:00Z')",
    JSON.stringify({ brand: { name: 'OldApp' } }),
  );
  try {
    const { settings, problems } = loadSettings(db);
    // Stored value preserved
    assert.equal(settings.brand.name, 'OldApp', 'stored brand name kept');
    // New fields filled by defaults — not a validation problem
    assert.equal(typeof settings.brand.cardStyles, 'object', 'brand.cardStyles filled from default');
    assert.equal(settings.brand.cardStyles.ai_tech_news, 'blue');
    assert.equal(typeof settings.production.captions.colors, 'object', 'captions.colors filled from default');
    assert.equal(settings.production.captions.colors.text, '#FFFFFF');
    // Missing new fields are not a validation problem
    assert.ok(!problems.some((p) => p.path.startsWith('brand.cardStyles')), 'no problem for absent cardStyles');
    assert.ok(!problems.some((p) => p.path.startsWith('production.captions.colors')), 'no problem for absent captions.colors');
  } finally {
    db.close();
  }
});

// ─── 7. setCardStyle: per-video choice, idempotent, decision recorded, auto clears ─

test('setCardStyle: sets style, is idempotent, records a decision, and auto removes the field', async () => {
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { setCardStyle } = await import('../src/content/presenter-actions.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const idea = getIdea('token-basics');
    const pkg = packageFromIdea(idea, settings);
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    const v0 = currentVersion(db, item.id).version_no;

    // Set an explicit style
    const r1 = setCardStyle(db, settings, item.id, 'pink');
    assert.equal(r1.cardStyle, 'pink');
    const v1 = currentVersion(db, item.id);
    assert.equal(v1.version_no, v0 + 1, 'new version created');
    assert.equal(v1.package.cardStyle, 'pink', 'cardStyle field written');

    // Decision recorded in audit
    assert.equal(
      db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE content_id = ? AND kind = 'card_style'", item.id).n,
      1,
      'one card_style decision recorded',
    );

    // Idempotent: same value returns unchanged, version stays
    const r2 = setCardStyle(db, settings, item.id, 'pink');
    assert.deepEqual(r2, { unchanged: true, cardStyle: 'pink' });
    assert.equal(currentVersion(db, item.id).version_no, v0 + 1, 'version not incremented for same value');

    // Switch to a different explicit style
    setCardStyle(db, settings, item.id, 'neo');
    assert.equal(currentVersion(db, item.id).package.cardStyle, 'neo');

    // Revert to auto: cardStyle field removed from package
    const rAuto = setCardStyle(db, settings, item.id, 'auto');
    assert.equal(rAuto.cardStyle, 'auto');
    assert.equal(currentVersion(db, item.id).package.cardStyle, undefined, 'auto removes cardStyle field');

    // Invalid style throws a user-facing error
    assert.throws(() => setCardStyle(db, settings, item.id, 'magenta'), /auto, blue, pink or neo/);
  } finally {
    db.close();
  }
});
