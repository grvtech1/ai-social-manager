/**
 * R4-W1 (Q5b) naming + Settings tabs, read from the source (no browser, no packages).
 *  - Settings shows 6 tabs, plus one "More settings" menu holding the other 7 (13 in all, same keys as before)
 *  - the old row of six link chips above the Settings title is gone (the Emergency stop button stays)
 *  - the browser-tab titles follow the plan's naming glossary
 * Run: node --test test/settings-tabs-count.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const setupSrc = fs.readFileSync(path.join(PUBLIC, 'js/views/setup.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(PUBLIC, 'js/app.js'), 'utf8');

/** The literal after `const NAME =` up to its closing `];` as a real array (pairs of plain strings only). */
function arrayConst(src, name) {
  const m = src.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n?\\]);`));
  assert.ok(m, `setup.js has no \`const ${name} = [...]\``);
  return new Function(`return ${m[1]};`)();
}

const VISIBLE = ['Accounts', 'Brand and look', 'Voice and video', 'AI', 'Publishing rules', 'System'];

test('Settings shows 6 tabs and a "More settings" group with the other 7', () => {
  const visible = arrayConst(setupSrc, 'SETTINGS_TABS');
  const more = arrayConst(setupSrc, 'SETTINGS_MORE_TABS');
  assert.deepEqual(visible.map(([, label]) => label), VISIBLE);
  assert.equal(more.length, 7, 'the More settings group holds the other 7 tabs');
  assert.ok(setupSrc.includes('More settings'), 'the group is labelled "More settings"');
  const keys = [...visible, ...more].map(([k]) => k);
  assert.equal(new Set(keys).size, 13, 'no tab is dropped or listed twice (13 in all)');
  const tabKeys = setupSrc.match(/const TAB_KEYS = new Set\(\[([^\]]+)\]\)/)?.[1].match(/'[^']+'/g)?.map((s) => s.slice(1, -1));
  assert.deepEqual([...keys].sort(), [...tabKeys].sort(), 'deep links #/setup/<tab> keep working: same 13 keys as TAB_KEYS');
});

test('Settings tab and menu labels are plain English from the glossary', () => {
  const labels = [...arrayConst(setupSrc, 'SETTINGS_TABS'), ...arrayConst(setupSrc, 'SETTINGS_MORE_TABS')].map(([, l]) => l);
  for (const old of ['Phone (no cable)', 'Comment DM', 'Operations', 'Connections']) {
    assert.ok(!labels.includes(old), `old label "${old}" is still a Settings tab`);
  }
  for (const wanted of ['Phone access', 'Inbox and DM rules']) {
    assert.ok(labels.includes(wanted), `Settings tab "${wanted}" missing`);
  }
});

test('the six link chips above the Settings title are gone, the Emergency stop button stays', () => {
  const bar = setupSrc.match(/<div class="setup-subnav">([\s\S]*?)<\/div>/)?.[1] ?? '';
  assert.ok(bar.includes('id="setup-estop"'), 'Emergency stop button must stay in the sub-nav');
  assert.ok(!/<a class="btn"/.test(bar), 'link chips are still in the sub-nav');
  assert.ok(!setupSrc.includes('settings-phone-link'), 'the Phone setup chip id is still there');
});

test('browser-tab titles follow the naming glossary', () => {
  const titles = appSrc.match(/const TITLES = (\{[^}]*\});/)?.[1];
  assert.ok(titles, 'TITLES not found in app.js');
  const T = new Function(`return ${titles};`)();
  assert.deepEqual(
    { home: T.home, overview: T.overview, posts: T.posts, publishing: T.publishing, community: T.community, operations: T.operations, setup: T.setup },
    { home: 'Today', overview: 'Today details', posts: 'Image posts', publishing: 'Accounts', community: 'Inbox and DM rules', operations: 'System', setup: 'Settings' },
  );
  for (const old of ['Connections', 'Comment DM rules', 'Overview']) {
    assert.ok(!Object.values(T).includes(old), `TITLES still has the old name "${old}"`);
  }
});
