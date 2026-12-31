// Today's brief in words: GET /api/brief in one small sheet, opened from the search and from the phone message's switch in
// Settings. The server's text still names places of the older looks; the sheet says this look's places and addresses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb } from './helpers.js';
import { getSettings } from '../src/core/settings.js';
import { dailyBrief } from '../src/planning/brief.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { findLines } from '../public/v5/core/find.model.js';
import { screenName } from '../public/v5/core/page-title.js';
import { briefModel } from '../public/v5/ui/brief.model.js';
import { briefView } from '../public/v5/ui/brief.view.js';
import { controlView } from '../public/v5/features/settings/settings.view.js';

const section = (key, lines, href) => ({ key, icon: '*', title: `T ${key}`, lines, ...(href ? { href } : {}) });
const BRIEF = {
  date: '2026-12-27',
  problems: [],
  sections: [
    section('last', ['"A demo video": YT 120 views'], '#/analytics'),
    section('make', ['A demo topic'], '#/research'),
    section('learn', ['2 rules waiting for your go-ahead: Results → Experiments.'], '#/analytics'),
    section('waiting', ['A demo video (today)'], '#/studio'),
    section('when', ['Today around 6 pm (your usual time), one video.']),
    section('numbers', ['1 post has no numbers yet: the app is already asking again; pull now on Home via ⟳.'], '#/home'),
    section('comments', ['3 comments awaiting a reply: Community.'], '#/community'),
  ],
};

test('every address the server gives the brief leads to a screen of this look', () => {
  const given = [...fs.readFileSync(new URL('../src/planning/brief.js', import.meta.url), 'utf8').matchAll(/href: '(#\/[a-z-]*)'/g)].map((m) => m[1]);
  assert.ok(given.length >= 6, 'the file still writes its addresses as href: \'#/…\'');
  for (const href of new Set(given)) {
    const [point] = briefModel({ date: '2026-12-27', sections: [section('make', ['x'], href)] }).points;
    assert.ok(point.href, `${href} has a new address`);
    assert.ok(Object.hasOwn(ROUTES, point.href.slice(2).split(/[/?]/)[0]), `${point.href} is a screen`);
  }
});

test('each point keeps its link, to the screen where that thing is now', () => {
  const links = Object.fromEntries(briefModel(BRIEF).points.map((p) => [p.key, p.href]));
  assert.deepEqual(links, { last: '#/results', make: '#/ideas', learn: '#/learned', waiting: '#/videos', when: null, numbers: '#/results?due=1', comments: '#/comments' });
  assert.equal(links.last, '#/results', 'the other ways to Results open it as always');
});

test('the words name this look’s places, and no button that is not there', () => {
  const said = briefModel(BRIEF).points.flatMap((p) => p.lines).join('\n');
  assert.match(said, /2 rules waiting for your go-ahead: What the app learned, under What is being tried\./);
  assert.match(said, /3 comments awaiting a reply: Comments\./);
  assert.match(said, /the app is already asking again\./);
  assert.doesNotMatch(said, /⟳|Community|Experiments\.|Setup/);
});

test('the line the server really writes when comments are off is said with this look’s place', () => {
  const db = freshDb();
  const settings = getSettings(db);
  const model = briefModel(dailyBrief(db, { ...settings, community: { ...settings.community, fetchComments: false } }));
  const off = model.points.find((p) => p.key === 'comments');
  assert.equal(off.href, '#/settings/rules?field=community.fetchComments');
  assert.match(off.lines[0], /in Settings, under Posting rules/);
  assert.doesNotMatch(off.lines.join(' '), /Setup|⚙/);
});

test('nothing is invented: an unknown address gives no link, a broken answer no points', () => {
  assert.equal(briefModel({ sections: [section('x', ['a'], '#/nowhere')] }).points[0].href, null);
  assert.deepEqual(briefModel(null).points, []);
  assert.deepEqual(briefModel({ sections: [{ key: 'x' }, section('y', [])] }).points, []);
  assert.equal(briefModel({ sections: [], problems: [{ part: 'last' }] }).failed, 1);
});

test('the sheet: title with the day, the points with their links, the words escaped, a way to close', () => {
  const out = String(briefView({ model: briefModel({ ...BRIEF, sections: [section('make', ['<b>x</b>'], '#/research')] }) }));
  assert.match(out, /Today’s brief, 27 Dec/);
  assert.match(out, /<h3[^>]*>T make<\/h3>/);
  assert.match(out, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(out, /<a class="tlink" href="#\/ideas">Open Ideas<\/a>/);
  assert.match(out, /data-brief-close[^>]*>Close</);
  assert.doesNotMatch(out, /\sstyle=|class="btn k"|\*/);
});

test('the sheet says when it is reading, when it could not read, when there is nothing, and when a part is missing', () => {
  assert.match(String(briefView({ busy: true })), /Reading…/);
  assert.match(String(briefView({ error: true })), /could not be read[\s\S]*data-brief-again/);
  assert.match(String(briefView({ model: briefModel({ sections: [] }) })), /Nothing to tell today\./);
  assert.match(String(briefView({ model: briefModel({ sections: [], problems: [{}, {}] }) })), /2 parts could not be read\./);
});

test('the search finds it by its name, by "brief" and by "today"', () => {
  for (const query of ["today's brief", 'brief', 'today']) {
    const lines = findLines(query, {}, { routes: ROUTES, nameOf: screenName });
    assert.ok(lines.some((l) => l.kind === 'brief' && l.label === 'Today’s brief'), query);
  }
  assert.ok(!findLines('calendar', {}, { routes: ROUTES, nameOf: screenName }).some((l) => l.kind === 'brief'));
});

test('Settings: the switch of the morning phone message has the way to read the brief, no other setting has it', () => {
  const sw = (path) => String(controlView({ path, kind: 'switch' }, true));
  assert.match(sw('notifications.dailyBrief'), /data-brief[^>]*>Read today’s brief</);
  assert.doesNotMatch(sw('notifications.notifyOnReview'), /data-brief/);
  assert.match(String(controlView({ path: 'notifications.dailyBrief', kind: 'switch' }, true, { readOnly: true })), /data-brief/, 'a phone reads it too');
});
