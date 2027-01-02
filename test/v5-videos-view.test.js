// App v5 My videos: the markup of the tabs, the rows, the search line, the states and the closed "Your looks".
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { LOOKS } from '../public/v5/features/home/home.model.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { errorView, loadingView, looksView, pageView } from '../public/v5/features/videos/videos.view.js';

const item = (id, state, extra = {}) => ({ id, title: `Video ${id}`, state, updated_at: '2026-12-01T10:00:00Z', ...extra });
const view = (data, opts = {}) => String(pageView(videosPage(buildVideos(data), opts), opts));
const noStyle = (out) => assert.doesNotMatch(out, /\sstyle=/);

test('the tabs are buttons with counts; the one shown is pressed; only its rows are drawn', () => {
  const out = view({ items: [item('a', 'rendered'), item('b', 'approved'), item('c', 'approved')] });
  assert.equal((out.match(/data-tab="/g) ?? []).length, 5);
  assert.match(out, /data-tab="needs"[^>]*aria-pressed="true"[^>]*>Needs you\s*<span class="n">1</);
  assert.match(out, /data-tab="ready"[^>]*aria-pressed="false"[^>]*>Ready\s*<span class="n">2</);
  assert.match(out, /data-focus="tab-needs"/, 'a redraw gives the focus back');
  assert.equal((out.match(/<li class="vc/g) ?? []).length, 1);
  assert.match(out, /<h1 class="sec">1 video needs you <span>3 videos<\/span><\/h1>/);
  noStyle(out);
});

test('a row: escaped title with its lang, picture, chip, date and one action named after the video', () => {
  const out = view({ items: [item('a&1', 'approved', { title: '<script>x</script>', language: 'hinglish', coverUrl: '/files/media/a/cover.png' })] });
  assert.match(out, /<h3 class="vname" lang="hi-Latn">&lt;script&gt;x&lt;\/script&gt;<\/h3>/);
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /<img src="\/files\/media\/a\/cover.png" alt="" loading="lazy"/);
  assert.match(out, /<span class="chip ok">Ready to post<\/span>/);
  assert.match(out, /<time datetime="2026-12-01T10:00:00Z">/);
  assert.match(out, /<a class="vl btn y" href="#\/post\/a%261">Post it<span class="sr">: &lt;script&gt;/);
  assert.equal((out.match(/<a /g) ?? []).length, 1);
});

test('a missing picture is a plain placeholder; a posted chip shows icons and says the platform names', () => {
  // release 11: not three lines or an icon (he read them as a menu button) but a slip with the first words of the title
  assert.match(view({ items: [item('a', 'scripted')] }), /class="fr nopic"><span class="pt"/);
  const posts = ['instagram', 'youtube'].map((p) => ({ id: p, content_id: 'a', platform: p, state: 'published' }));
  assert.match(view({ items: [item('a', 'published')], posts }), /Posted[\s\S]*<span class="sr"> on Instagram and YouTube<\/span>/);
});

test('a film that came in last night has the first row with the black button, and its chip, though many old failures wait', () => {
  const failures = Array.from({ length: 12 }, (_, i) => item(`bad${i}`, 'failed', { updated_at: `2026-11-${String(i + 1).padStart(2, '0')}T10:00:00Z` }));
  const out = view({ items: [...failures, item('film', 'review_required', { updated_at: '2026-12-20T10:00:00Z' })] });
  const [first] = out.split('<li class="vc').slice(1);
  assert.match(first, /^">[\s\S]*<span class="chip warn">Needs your check<\/span>[\s\S]*<a class="vl btn y" href="#\/review\/film">Check it</);
});

test('one next action per row, in every tab', () => {
  const states = ['rendered', 'failed', 'scripted', 'idea', 'approved', 'scheduled', 'published'];
  for (const state of states) for (const extra of [{}, { fromRecording: true }]) assert.equal((view({ items: [item('a', state, extra)] }).match(/<a /g) ?? []).length, 1, state);
});

test('the list has a heading: the tab name (heard, not shown), or the month on Posted', () => {
  assert.match(view({ items: [item('a', 'approved')] }), /<h2 class="sr">Ready<\/h2><ul class="vgrid ready">/);
});

test('Show more says how many it adds and how many are shown; Posted has month headings', () => {
  const items = Array.from({ length: 30 }, (_, i) => item(`n${i}`, 'published'));
  const posts = items.map((i) => ({ id: `p-${i.id}`, content_id: i.id, platform: 'youtube', state: 'published', published_at: '2026-12-01T10:00:00Z' }));
  const out = view({ items, posts });
  assert.match(out, /data-more="videos"[^>]*>Show 6 more</);
  assert.match(out, /24 of 30/);
  assert.match(out, /<h2 class="vmonth">December 2026<\/h2>/);
  assert.doesNotMatch(view({ items }, { shown: 48 }), /data-more/);
});

test('the search line says where the matches are; tabs without one cannot be pressed; no match says so', () => {
  const data = { items: [item('a', 'idea', { title: 'Gemini 1' }), item('b', 'published', { title: 'Gemini 2' }), item('c', 'published', { title: 'Gemini 3' })] };
  const out = view(data, { search: 'gemini' });
  assert.match(out, /3 videos match &quot;gemini&quot;: 1 in Drafts, 2 in Posted/);
  assert.match(out, /data-tab="ready"[^>]* disabled/);
  assert.doesNotMatch(out, /data-tab="posted"[^>]* disabled/);
  assert.match(view(data, { search: 'Gemini 1' }), /1 video matches &quot;Gemini 1&quot;: 1 in Drafts/);
  const none = view(data, { search: 'zzz' });
  assert.match(none, /class="board-state"><span role="status">No video matches &quot;zzz&quot;/);
  assert.doesNotMatch(none, /data-tab/);
});

test('Clear search is there while he searches, with or without a match, and only then', () => {
  const data = { items: [item('a', 'idea', { title: 'Gemini 1' })] };
  for (const search of ['gemini', 'zzz']) assert.match(view(data, { search }), /<button type="button"[^>]*data-clear>Clear search</, search);
  assert.doesNotMatch(view(data), /data-clear/);
});

test('when the app stops answering the last list stays, says it may be old and offers Try again', () => {
  const data = { items: [item('a', 'approved')] };
  const out = view(data, { stale: true });
  assert.match(out, /role="status"><span>The app did not answer just now, so this list may be old\.<\/span>[\s\S]*data-retry/);
  assert.match(out, /class="vl[ "]/, 'the rows are still there');
  assert.doesNotMatch(view(data), /may be old/);
  assert.match(view(data, { stale: true, search: 'zzz' }), /may be old/);
});

test('empty tab, no videos at all, loading and a load error with Try again', () => {
  const data = { items: [item('a', 'approved')] };
  assert.match(view(data, { tab: 'needs' }), /Nothing needs you now/);
  assert.match(view(data, { tab: 'posted' }), /Nothing here yet/);
  assert.match(view({ items: [] }), /No videos yet[\s\S]*href="#\/home"/);
  assert.match(String(loadingView()), /role="status"/);
  assert.match(String(errorView('the app is off')), /role="alert"[\s\S]*the app is off[\s\S]*data-retry/);
});

test('"Your looks" is closed until he opens it: 6 looks, each frame by class', () => {
  const out = String(looksView(LOOKS));
  assert.match(out, /^<details class="looks-more"><summary/);
  assert.equal((out.match(/class="lk"/g) ?? []).length, 6);
  for (const k of ['face', '3d', 'screen', 'riso', 'clip']) assert.match(out, new RegExp(`fr look-${k}`));
  assert.match(out, /txtcard/);
  assert.match(out, /pick one for each line on the Script screen[\s\S]*data-drafts>Open your drafts</, 'it leads to where a look is picked');
  noStyle(out);
});
