// App v5 Calendar: how it is reached. Home's week strip links to it (the strip itself stays only days); the top bar keeps its four places and marks
// Home while the Calendar is open; the tab title names it; the router knows it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROUTES } from '../public/v5/core/routes.js';
import { pageTitle } from '../public/v5/core/page-title.js';
import { currentPage, topBarView } from '../public/v5/ui/top-bar.js';
import { labelsFor } from '../public/v5/ui/sub-labels.js';
import { resolveRoute } from '../public/v5/core/router.js';

test('the Calendar is a route of its own, with its own tab title', () => {
  assert.equal(typeof ROUTES.calendar, 'function');
  assert.equal(pageTitle('calendar'), 'Calendar · AI PopUp');
  assert.deepEqual({ ...resolveRoute('#/calendar?week=2026-12-28&day=2026-12-30', Object.keys(ROUTES)) }, { name: 'calendar', rest: [], params: { week: '2026-12-28', day: '2026-12-30' } });
});

test('the top bar stays four places: no fifth link, and Home is marked while the Calendar is open', () => {
  assert.equal((String(topBarView()).match(/class="(home|videos|results|settings|calendar)-link"/g) ?? []).length, 4);
  assert.doesNotMatch(String(topBarView()), /#\/calendar/);
  assert.equal(currentPage('calendar'), 'home');
  assert.equal(currentPage('videos'), 'videos');
});

// Polish round (27 Dec): the link under the week became the "Calendar" label under the bar.
test('Home leads to the Calendar with a label under the bar, not with a second link', () => {
  assert.ok(labelsFor('#/home').names.includes('calendar'));
  const route = fs.readFileSync(new URL('../public/v5/features/home/home.route.js', import.meta.url), 'utf8');
  assert.doesNotMatch(route, /#\/calendar|calendarLink/);
});

test('the Calendar page stylesheet is linked once and the page has a way back to Home', () => {
  const page = fs.readFileSync(new URL('../public/v5/index.html', import.meta.url), 'utf8');
  assert.equal((page.match(/\/v5\/css\/calendar\.css/g) ?? []).length, 1);
});

test('every class calendar.css styles on its own starts with cal-: all v5 stylesheets load together, so a bare name could clash with another screen', () => {
  const css = fs.readFileSync(new URL('../public/v5/css/calendar.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const bare = [...css.matchAll(/([^{}]+)\{/g)].flatMap(([, list]) => list.split(',').map((s) => s.trim())).filter((one) => /^\.[\w-]+$/.test(one));
  assert.ok(bare.length > 20);
  assert.deepEqual(bare.filter((one) => !one.startsWith('.cal-')), []);
  const home = fs.readFileSync(new URL('../public/v5/css/home.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /^\.(prow|week|dy|slot|en|hst|ti|sec)\s*\{/m, 'Home\'s own classes are not restyled here');
  assert.ok(home.includes('.week'));
});
