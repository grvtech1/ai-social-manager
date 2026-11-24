// Hallmark A6: the old (v1) screens keep the old addresses working. #/calendar, #/publishing, #/community and #/operations were folded
// into Settings tabs (Wave K Tier 3, L1); a bookmark of any of them must land on the Settings tab that now holds the page.
// The real redirect lines of public/js/app.js are run against a stub location, and every target tab is checked to be a real Settings tab.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');
const read = (rel) => fs.readFileSync(path.join(PUBLIC, rel), 'utf8');

const app = read('app.js');
const start = app.indexOf('// Routes moved into Settings tabs');
const end = app.indexOf('const params = Object.fromEntries', start);
assert.ok(start > 0 && end > start, 'the redirect block is in app.js');
const block = app.slice(start, end);

/** Runs the real redirect lines for one route name; returns where they sent the page, or null when they did nothing. */
function redirectOf(name) {
  let to = null;
  const location = { replace: (hash) => { to = hash; } };
  const stopped = new Function('name', 'location', `${block}\nreturn false;`)(name, location);
  return to === null ? null : { to, stopped: stopped !== false };
}

const EXPECTED = {
  calendar: '#/setup?tab=calendar',
  publishing: '#/setup?tab=connections',
  community: '#/setup?tab=comment-dm',
  operations: '#/setup?tab=operations',
};

for (const [name, to] of Object.entries(EXPECTED)) {
  test(`#/${name} redirects to ${to} and stops drawing the old page`, () => {
    assert.deepEqual(redirectOf(name), { to, stopped: true });
  });
}

test('other routes are not redirected by that block', () => {
  for (const name of ['home', 'studio', 'posts', 'setup', 'analytics', 'ideas', '']) assert.equal(redirectOf(name), null, name);
});

test('every redirect lands on a tab that Settings really has', () => {
  const setup = read('views/setup.js');
  const tabKeys = [...setup.matchAll(/\['([a-z-]+)', '[^']+'\]/g)].map((m) => m[1]);
  for (const to of Object.values(EXPECTED)) {
    const tab = new URL(to.replace('#/', 'http://x/')).searchParams.get('tab');
    assert.ok(tabKeys.includes(tab), `Settings has a "${tab}" tab`);
  }
});
