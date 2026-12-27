// App v5 Home: the renderers of the card, the week, the side column and the posting line (strings in, HTML out; no DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { heroView, afterView, pileView, calmView, failedView, hrefOf } from '../public/v5/features/home/now.view.js';
import { weekView } from '../public/v5/features/home/week.view.js';
import { workingView, lastDaysView } from '../public/v5/features/home/side.view.js';
import { postingView } from '../public/v5/features/home/posting.view.js';
import { factsOf, lengthText } from '../public/v5/features/home/hero.model.js';
import { readyId } from '../public/v5/features/home/next.model.js';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { home as W } from '../public/v5/strings/en.home.js';

const now = Date.parse('2026-12-23T10:00:00Z');
const item = (over = {}) => ({ kind: 'review', key: 'review:a&1', id: 'a&1', title: 'Tom & <Jerry>', lang: 'hi-Latn', to: 'review', platform: '', coverUrl: null, updatedAt: '', ...over });
const text = (s) => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const noStyle = (s) => assert.doesNotMatch(String(s), /\sstyle\s*=/i);

test('the card: one page heading with the escaped title, one main button to the right screen, Later only when there is something else', () => {
  const out = String(heroView(item(), { canWait: true }));
  assert.equal(out.match(/<h1/g).length, 1);
  assert.match(out, /<h1 id="now-h"><span class="hw"><em>Check<\/em> this video<\/span> <q lang="hi-Latn">Tom &amp; &lt;Jerry&gt;<\/q><\/h1>/);
  assert.match(out, /<a class="btn y big" href="#\/review\/a%261"/);
  assert.match(out, /data-later="review:a&amp;1"/);
  assert.match(out, /class="hf paper nopic"/, 'no cover: the title on paper'); // release 11: every picture-less video is the same slip
  assert.doesNotMatch(String(heroView(item())), /data-later/);
  assert.match(String(heroView(item({ coverUrl: '/files/a.png' }))), /<img src="\/files\/a.png" alt=""[^>]*data-title="Tom &amp; &lt;Jerry&gt;"/);
  noStyle(out);
});

test('every kind has its own words and button, and names its platform; a stop goes to Safety and has no frame', () => {
  for (const kind of ['check', 'fix', 'failed', 'ready', 'review', 'record', 'rejected']) {
    const out = text(heroView(item({ kind, platform: 'instagram' })));
    assert.ok(out.includes(W.now[kind].title) && out.includes(W.now[kind].button), kind);
    assert.doesNotMatch(out, /\{\w+\}|undefined/, kind);
  }
  assert.match(text(heroView(item({ kind: 'fix', to: 'post', platform: 'youtube' }))), /did not go out on YouTube/);
  assert.ok(text(heroView(item({ kind: 'record', to: 'edit' }))).includes(W.now.edit.line), 'a recording is not called a script');
  const stop = { ...item({ kind: 'stopped', key: 'stopped', id: '', title: '' }) };
  assert.equal(hrefOf(stop), '#/settings/safety');
  assert.match(String(heroView(stop, { canWait: true })), /data-later="stopped"/);
  assert.doesNotMatch(String(heroView(stop)), /class="hf/);
});

test('length and checks show only when they are known, and the checks only on a video to check', () => {
  const facts = { seconds: 41.3, passed: 5, open: 1, total: 6 };
  const out = String(heroView(item({ coverUrl: '/files/a.png' }), { facts }));
  assert.match(out, /class="len">0:41</);
  assert.match(text(out), /5 of 6 checks passed 1 thing to look at/);
  assert.doesNotMatch(String(heroView(item(), { facts: { seconds: null, passed: 0, open: 0, total: 0 } })), /class="len"|facts/);
  assert.doesNotMatch(String(heroView(item({ kind: 'ready' }), { facts })), /checks passed/);
  assert.deepEqual([9, 59.6, 90].map(lengthText), ['0:09', '1:00', '1:30']);
});

test('factsOf reads the Review answer: checks of another file or no video give no numbers', () => {
  const none = { seconds: null, passed: 0, open: 0, total: 0 };
  assert.deepEqual({ ...factsOf({ item: { id: 'a' } }) }, none);
  const detail = { item: { id: 'a', state: 'review_required' }, version: { id: 'v' }, render: { id: 'r', status: 'succeeded', duration_s: 41.3 }, qc: { render_id: 'other', checks: [] } };
  assert.deepEqual({ ...factsOf(detail) }, { ...none, seconds: 41.3 });
});

const none = { items: [], count: 0 };
const planOf = (over = {}) => ({ first: item({ id: 'x' }), needs: none, ready: none, ideas: none, needsTotal: 0, ...over });
const script = item({ id: 's', key: 'record::s', kind: 'record', to: 'script' });

test('Needs you: the rest of what needs him, its number, and a link to the same list on Videos, with the number of that tab', () => {
  const rows = [item({ id: 'b' }), item({ id: 'c', kind: 'fix', to: 'post' })];
  const two = String(pileView(planOf({ needs: { items: rows, count: 2 }, needsTotal: 3 })));
  assert.match(text(two), /^Needs you 2 more/);
  assert.doesNotMatch(two, /#\/videos/, 'all of them are here');
  assert.match(two, /href="#\/post\/c"/);
  const seven = String(pileView(planOf({ needs: { items: rows, count: 7 }, needsTotal: 8 })));
  assert.match(seven, /href="#\/videos\?tab=needs"[^>]*>See all 8 in Videos</);
  const all = pileView(planOf({ first: item({ kind: 'ready', to: 'post' }), needs: { items: [rows[0]], count: 1 }, needsTotal: 1 }));
  assert.match(text(all), /^Needs you 1 waiting Tom/, 'the card is an approved video: nothing is "more"');
  assert.equal(String(pileView(planOf())), '');
  assert.equal(String(afterView(planOf({ needs: { items: rows, count: 2 }, needsTotal: 3 }))), '', 'they are beside the card, not repeated under the week');
  noStyle(two);
});

test('approved videos and scripts have their own lists: neither says that it needs him', () => {
  const ready = item({ id: 'r', key: 'ready::r', kind: 'ready', to: 'post' });
  const out = afterView(planOf({ ready: { items: [ready], count: 1 }, ideas: { items: [script], count: 5 } }));
  assert.match(text(out), /^Ready to post [\s\S]*Next ideas/);
  assert.doesNotMatch(text(out), /needs? you/i);
  assert.match(String(out), /href="#\/videos\?tab=drafts"/);
  assert.doesNotMatch(String(out), /tab=ready/, 'the one ready video is here');
  assert.match(text(afterView(planOf({ ideas: { items: [script], count: 1 } }))), /when you have time/);
});

test('nothing to do and no videos yet lead to the new video box; a failed load says why and offers Try again', () => {
  assert.ok(text(calmView(true)).includes(W.nothing.title));
  assert.ok(text(calmView(false)).includes(W.empty.title));
  assert.match(String(calmView(true)), /<button[^>]*data-new/);
  assert.doesNotMatch(String(calmView(false)), /<button/, 'no videos yet: the box itself is under the card, so no button leads to it');
  assert.match(String(failedView('<down>')), /role="alert"[\s\S]*&lt;down&gt;[\s\S]*data-retry/);
});

const day = (over = {}) => ({ date: '2026-12-23', day: '23', weekday: 'Wed', isToday: true, entries: [], free: null, ...over });
const entry = (id, over = {}) => ({ id, title: `Clip ${id}`, lang: '', coverUrl: null, kind: 'planned', at: 1, time: '6:30 pm', platforms: [{ key: 'instagram', time: '' }, { key: 'youtube', time: '7:00 pm' }], ...over });

test('the week: a taken day opens its video, a free day a ready video or the new video box, a past one is not a link', () => {
  const taken = String(weekView([day({ entries: [entry('a'), entry('b')] })], ''));
  assert.match(taken, /<a class="en" href="#\/post\/a"/);
  assert.match(taken, /<a class="en also" href="#\/post\/b"/);
  assert.match(text(taken), /23 Wed Today Clip a 6:30 pm planned Clip a Instagram YouTube 7:00 pm/);
  const free = [day({ free: { time: '6:30 pm' } })];
  assert.match(String(weekView(free, 'r&1')), /<a class="slot" href="#\/post\/r%261\?day=2026-12-23"/, 'the pressed day goes along');
  assert.match(String(weekView(free, '')), /<button type="button" class="slot" data-new/);
  assert.doesNotMatch(String(weekView([day()], 'r')), /<a |<button/);
  assert.match(text(weekView([day({ free: { time: '' } })], '')), /Free Add video/);
  assert.doesNotMatch(text(weekView([day({ free: { time: '' } })], '')), /usual time/, 'no made-up time');
  const two = text(weekView([day({ free: { time: '6:30 pm' } }), day({ date: '2026-12-24', isToday: false, free: { time: '6:30 pm' } })], 'r'));
  assert.equal(two.match(/6:30 pm/g).length, 1, 'the usual time is said once, not on every free day');
  assert.doesNotMatch(text(weekView(free, '', { first: true })), /No video is ready/, 'on an empty Home the card says it');
  noStyle(taken);
});

test('a control is named after its item: a refresh that brings another video, or another need, never hands it the focus', () => {
  const names = (s) => [...String(s).matchAll(/data-focus="([^"]*)"/g)].map((m) => m[1]);
  const ready = item({ kind: 'ready', key: 'ready:a', id: 'a', to: 'post' });
  const fix = item({ kind: 'fix', key: 'fix:a', id: 'a', to: 'post' });
  const other = item({ kind: 'ready', key: 'ready:b', id: 'b', to: 'post' });
  for (const view of [(x) => heroView(x, { canWait: true }), (x) => pileView(planOf({ needs: { items: [x], count: 1 } }))]) {
    const all = [ready, fix, other].flatMap((x) => names(view(x)));
    assert.ok(all.length >= 3);
    assert.equal(new Set(all).size, all.length);
  }
  const free = [day({ free: { time: '' } })];
  assert.equal(new Set(['a', 'b', ''].flatMap((id) => names(weekView(free, id)))).size, 3, 'a free day opens another video now');
});

test('when he posts by hand, nothing offers a time or to fill a day', () => {
  const ready = item({ kind: 'ready', to: 'post' });
  const week = weekView([day({ free: { time: '6:30 pm' } })], 'r', { manual: true });
  for (const out of [heroView(ready, { manual: true }), afterView(planOf({ ready: { items: [ready], count: 1 } }), { manual: true }), week]) {
    assert.doesNotMatch(text(out), /pick|add video|6:30/i);
  }
  assert.match(text(heroView(ready, { manual: true })), /by hand/);
  assert.match(String(heroView(ready, { manual: true })), /href="#\/post\/a%261"/);
  assert.doesNotMatch(String(week), /<a |<button/);
  assert.match(text(week), /by hand[\s\S]*Free/);
});

test('the video a free day offers is the shared "ready" one, never one with a failed post', () => {
  const items = [['r1', 'approved', 1], ['r2', 'approved', 5], ['s', 'scripted', 9]].map(([id, state, d]) => ({ id, title: id, state, updated_at: `2026-12-0${d}`, current_version_id: `v${id}` }));
  assert.equal(readyId(buildVideos({ items })), 'r2');
  assert.equal(readyId(buildVideos({ items, posts: [{ id: 'p', content_id: 'r2', platform: 'youtube', state: 'failed', version_id: 'vr2' }] })), 'r1');
  assert.equal(readyId(buildVideos({ items: [items[2]] })), '');
});

test('the side column says plainly: loading, failed, no posts, no numbers, and the numbers it has', () => {
  const post = (id, views) => ({ contentId: id, title: 'Best & one', platform: 'youtube', publishedAt: '2026-12-22T10:00:00Z', raw: { views }, latest: null });
  const say = (numbers) => text(lastDaysView(numbers, now));
  assert.ok(say(undefined).includes(W.last.loading));
  assert.ok(say({ failed: true }).includes(W.last.failed));
  assert.ok(say({ summary: { posts: [] } }).includes(W.last.none));
  assert.ok(say({ summary: { posts: [post('a', null)] } }).includes(W.last.noNumbers));
  assert.equal(say({ summary: { posts: [post('a', 12952), post('b', null)] } }), 'Last 7 days 12,952 views from 1 post Best: Best &amp; one , 12,952 views 1 post has no number yet.');
  assert.equal(text(workingView([])), ''); // nothing runs: no sheet that only says so (polish round)
  assert.match(text(workingView([{ id: 'a', title: 'Clip', lang: '', doing: 'voice' }], 'Paused now.')), /Clip Making the voice Paused now\./);
});

test('posting: Stop is there unless it is stopped, there is no way to release, and the question starts with Cancel', () => {
  for (const kind of ['loading', 'on', 'manual', 'paused', 'check', 'signin', 'unknown']) {
    const out = String(postingView(kind));
    assert.match(out, /data-posting="stop"/, kind);
    assert.ok(text(out).includes(W.posting[kind]), kind);
    assert.equal(text(out).includes(W.posting.on), kind === 'on', `${kind} never claims that posting is on`);
  }
  const stopped = String(postingView('stopped'));
  assert.doesNotMatch(stopped, /<button/);
  assert.match(stopped, /href="#\/settings\/safety"/);
  const ask = String(postingView('on', { confirm: { kind: 'stop' } }));
  assert.match(ask, /role="alertdialog"/);
  assert.ok(ask.indexOf('data-posting="cancel"') < ask.indexOf('data-posting="confirm"'));
  assert.match(String(postingView('on', { busy: 'stop' })), /aria-disabled="true" aria-busy="true">Stopping/);
  assert.match(String(postingView('on', { message: { tone: 'error', kind: 'offline', text: 'No <answer>' } })), /role="alert">No &lt;answer&gt;/);
  noStyle(ask);
});
