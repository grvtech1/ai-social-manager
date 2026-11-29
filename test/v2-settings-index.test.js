// Phase 1: settings-index.js — the path → { section, tab, label } map and fieldHref(). Pure module, no DOM.
// Tests: every path unique; every entry has section/tab/label; fieldHref spot-check for 6 paths; unknown/malicious path gives #/settings.
import test from 'node:test';
import assert from 'node:assert/strict';

// Some modules in the import chain (en.js, secrets.model.js) reference globals on first load — stub them once here.
globalThis.document = globalThis.document ?? { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis.window ?? globalThis;
globalThis.localStorage = globalThis.localStorage ?? { getItem: () => null, setItem() {} };

const IDX = await import('../public/v2/features/settings/settings-index.js');

test('INDEX is a frozen object with at least 50 entries', () => {
  assert.ok(Object.isFrozen(IDX.INDEX));
  const count = Object.keys(IDX.INDEX).length;
  assert.ok(count >= 50, `index has ${count} entries (need >= 50)`);
});

test('every path in the index is unique (no duplicate paths)', () => {
  const paths = Object.keys(IDX.INDEX);
  assert.equal(new Set(paths).size, paths.length, 'duplicate path(s) found');
});

test('every entry has a non-empty section, tab and label; every entry is frozen', () => {
  for (const [path, entry] of Object.entries(IDX.INDEX)) {
    assert.ok(typeof entry.section === 'string' && entry.section.length > 0, `${path}: section missing`);
    assert.ok(typeof entry.tab === 'string' && entry.tab.length > 0, `${path}: tab missing`);
    assert.ok(typeof entry.label === 'string' && entry.label.length > 0, `${path}: label missing`);
    assert.ok(Object.isFrozen(entry), `${path}: entry must be frozen`);
  }
});

test('the index covers brand, voice, rules, ai and system sections', () => {
  const sections = new Set(Object.values(IDX.INDEX).map((e) => e.section));
  for (const s of ['brand', 'voice', 'rules', 'ai', 'system']) {
    assert.ok(sections.has(s), `missing section ${s}`);
  }
});

test('fieldHref spot-check: 6 known paths return exact deep links', () => {
  const checks = [
    ['brand.name', '#/settings/brand?tab=creator&field=brand.name'],
    ['publishing.postTimes.youtube', '#/settings/rules?tab=publishing&field=publishing.postTimes.youtube'],
    ['production.voice.provider', '#/settings/voice?tab=voice&field=production.voice.provider'],
    ['budget.dailyUsd', '#/settings/ai?tab=ai&field=budget.dailyUsd'],
    ['backup.keep', '#/settings/system?tab=advanced&field=backup.keep'],
    ['research.newsMaxAgeDays', '#/settings/system?tab=research&field=research.newsMaxAgeDays'],
  ];
  for (const [path, want] of checks) {
    assert.equal(IDX.fieldHref(path), want, `fieldHref('${path}')`);
  }
});

test('fieldHref: unknown, empty, null, non-string or dangerous path gives #/settings', () => {
  for (const bad of ['totally.unknown.path', '__proto__.polluted', 'constructor.call', '', null, undefined, 42, {}]) {
    assert.equal(IDX.fieldHref(bad), '#/settings', `fieldHref(${String(bad)})`);
  }
});
