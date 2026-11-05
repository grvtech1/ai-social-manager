// R4-W1 (W1-D item 4): the page's h1 says the same name as the menu and the browser tab (TITLES in public/js/app.js).
// Dependency-free: it reads the sources as text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

const titlesSrc = /const TITLES = \{([^}]*)\}/.exec(read('app.js'))?.[1] ?? '';
const TITLES = Object.fromEntries([...titlesSrc.matchAll(/(\w+):\s*'([^']*)'/g)].map((m) => [m[1], m[2]]));

// view file -> TITLES key (home.js prints a changing sentence as its h1; learning.js lives inside Stats: see the report)
const VIEWS = {
  'overview.js': 'overview',
  'publishing.js': 'publishing',
  'community.js': 'community',
  'operations.js': 'operations',
  'calendar.js': 'calendar',
  'posts.js': 'posts',
  'studio.js': 'studio',
  'research.js': 'research',
  'analytics.js': 'analytics',
  'setup.js': 'setup',
};

test('TITLES holds the glossary names', () => {
  assert.equal(TITLES.overview, 'Today details');
  assert.equal(TITLES.posts, 'Image posts');
  assert.equal(TITLES.publishing, 'Accounts');
  assert.equal(TITLES.community, 'Inbox and DM rules');
  assert.equal(TITLES.operations, 'System');
  assert.equal(TITLES.calendar, 'Calendar');
});

// learning.js is rendered inside the Stats page (analytics.js, Learning tab), so it must not add a second h1.
test('learning.js: no h1 of its own (it lives inside Stats); its heading is an h2', () => {
  const src = read('views', 'learning.js');
  assert.deepEqual([...src.matchAll(/<h1[^>]*>/g)], []);
  assert.match(src, /<h2>Reports &amp; learning<\/h2>/);
});

for (const [file, key] of Object.entries(VIEWS)) {
  test(`${file}: the page has one h1 and it reads "${TITLES[key]}"`, () => {
    const h1s = [...read('views', file).matchAll(/<h1[^>]*>([^<]*)<\/h1>/g)].map((m) => m[1].trim());
    assert.deepEqual(h1s, [TITLES[key]]);
  });
}
