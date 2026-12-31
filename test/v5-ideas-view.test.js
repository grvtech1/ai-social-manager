// App v5 Ideas: every state of the board and of the open story, as markup: what it says, which buttons it has, and that no text from a story can
// become markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from '../public/v5/features/ideas/board.model.js';
import { toStory } from '../public/v5/features/ideas/story.model.js';
import { headView, tabsView, TABS, viewOf } from '../public/v5/features/ideas/frame.view.js';
import { researchState } from '../public/v5/features/ideas/lists.model.js';
import { timeText } from '../public/v5/core/clock.js';
import { boardView, loadingView, failedView, toastView } from '../public/v5/features/ideas/today.view.js';
import { pasteView } from '../public/v5/features/ideas/paste.view.js';
import { storyView, missingView } from '../public/v5/features/ideas/story.view.js';
import { IDEAS as W } from '../public/v5/strings/en.ideas.js';
import { ago, board, evidence, NOW, topic } from './v5-ideas-fixtures.mjs';

const S = (v) => String(v);
const count = (text, re) => (text.match(re) ?? []).length;
const draw = (topics, ui = {}, opts = {}) => S(boardView(buildBoard(topics, { now: NOW, ...opts }), ui));

test('the views of the screen are index tabs, and the open one is marked', () => {
  assert.deepEqual(TABS, ['today', 'later', 'drafts', 'trending', 'channels', 'topics', 'sources']);
  assert.equal(viewOf({ view: 'sources' }), 'sources');
  assert.equal(viewOf({ view: 'nonsense' }), 'today');
  assert.equal(viewOf(undefined), 'today');
  const tabs = S(tabsView('later', { later: 3 }));
  assert.equal(count(tabs, /<a /g), 7);
  assert.match(tabs, /<a href="#\/ideas\?view=later"[^>]*aria-current="page"[^>]*>Kept|<a href="#\/ideas\?view=later"[^>]*aria-current="page"[^>]*>Later/);
  assert.match(tabs, />3</);
});

test('the head says what the research is doing, failed or did, and offers to look again', () => {
  assert.match(S(headView({ research: { state: 'running' } })), /Looking for new stories now/);
  assert.match(S(headView({ research: { state: 'running' } })), /<button[^>]*data-act="research"[^>]*disabled/);
  assert.match(S(headView({ research: { state: 'failed', at: ago(2), why: 'disk full', failed: 0 } }, NOW)), /failed 2 hours ago: disk full/);
  assert.match(S(headView({ research: { state: 'done', at: ago(1), found: 4, failed: 2 } }, NOW)), /4 new[\s\S]*2 sources could not be read/);
  assert.match(S(headView({ research: { state: 'never' } })), /No search for stories has run yet/);
  assert.match(S(headView({})), /<h1[^>]*>Ideas<\/h1>/);
});

test('while a try waits, the head says the app reads again by itself and about when, and keeps the button', () => {
  const two = (n) => String(n).padStart(2, '0');
  const inMinutes = (n) => new Date(NOW + n * 60_000);
  const failed = { status: 'failed', started_at: ago(0), finished_at: ago(0), error: 'None of your 2 sources could be read' };
  const head = (run) => S(headView({ research: researchState([run]) }, NOW));
  const waiting = head({ ...failed, retryAt: inMinutes(3).toISOString() });
  assert.match(waiting, /None of your 2 sources could be read\. The app tries again by itself at about/);
  assert.ok(waiting.includes(timeText(`${two(inMinutes(3).getHours())}:${two(inMinutes(3).getMinutes())}`)), 'about when');
  assert.doesNotMatch(waiting, /Press Look for new stories/);
  assert.match(waiting, /<button[^>]*data-act="research"/);
  assert.doesNotMatch(waiting, /aria-disabled/, 'he can still press it');
  assert.match(head({ ...failed, retryAt: inMinutes(-1).toISOString() }), /about to try again by itself/);
  assert.match(head(failed), /Press Look for new stories to try again/, 'the last try has failed');
});

test('one big cutting with the main button, three smaller, the rest thin, each with Later and Not for me', () => {
  const page = draw(board());
  assert.equal(count(page, /class="cut cut-lead/g), 1);
  assert.equal(count(page, /class="cut cut-mid/g), 3);
  assert.equal(count(page, /class="cut cut-thin/g), 2);
  assert.equal(count(page, /class="btn y[^"]*" data-act="make"/g), 1, 'one main action');
  assert.equal(count(page, /data-act="later"/g), 6);
  assert.equal(count(page, /data-act="nfm"/g), 6);
  const lead = page.slice(page.indexOf('cut-lead'), page.indexOf('cut-mid'));
  assert.match(lead, /Acme Blog/);
  assert.match(lead, /5 hours ago/);
  assert.match(lead, /Good for you because:/);
  assert.equal(count(lead, /class="cut-why"/g), 1, 'one line of reasons');
  assert.match(lead, /<mark>AI trick viewers can use today<\/mark>/);
  assert.match(lead, /Strong/);
  assert.match(lead, /href="#\/ideas\?id=t1"/);
  assert.match(lead, /Only one source says this\./);
  assert.ok(lead.indexOf('data-act="make"') < lead.indexOf('cut-facts') || !lead.includes('cut-facts'), 'the button comes before the facts');
});

test('a bare score or the age is never given as the reason', () => {
  const page = draw([topic('a', { breakdown: {}, evidence: [], daily: null })]);
  assert.doesNotMatch(page, /score \d/i);
  const aged = draw([topic('b', { daily: { rank: 1, why: 'News · 12 hours old' } })]);
  assert.doesNotMatch(aged.slice(aged.indexOf('cut-why'), aged.indexOf('cut-acts')), /hours old|>News</);
});

test('a score is never a bare number on the board', () => {
  assert.doesNotMatch(draw(board()).replace(/data-[a-z]+="[^"]*"/g, ''), /\b0\.\d+\b|Score \d/);
});

test('Not for me opens the five reasons on that cutting only', () => {
  const page = draw(board(), { asking: 't2' });
  assert.equal(count(page, /class="nfm"/g), 1);
  for (const reason of ['Off-topic', 'Old news', 'Just PR', 'Wrong facts', 'Not for India']) assert.match(page, new RegExp(`data-reason="${reason}"`));
  assert.match(page, /data-act="nfm-cancel"/);
});

test('starting a video, a video already made, and a start that failed are said on the cutting', () => {
  assert.match(draw(board(), { making: 't1' }), /<button[^>]*data-act="make"[^>]*aria-busy="true"[^>]*disabled[\s\S]*?Starting the video/);
  const made = draw(board(), {}, { videos: new Map([['t1', 'v 9']]) });
  assert.match(made, /Video already made/);
  assert.match(made, /href="#\/script\/v%209"/);
  assert.equal(count(made.slice(0, made.indexOf('cut-mid')), /data-act="make"/g), 0, 'no second video');
  assert.match(draw(board(), { errors: { t1: 'The video did not start: This news topic has expired' } }), /role="alert"[^>]*>The video did not start/);
});

test('300 topics are drawn in parts', () => {
  const many = Array.from({ length: 300 }, (_, i) => topic(`m${i}`, { title: `Story ${i} about item${i} thing${i}` }));
  const page = draw(many);
  assert.equal(count(page, /class="cut cut-thin/g), 6, 'six strips at first');
  assert.match(page, /data-act="more"[^>]*>Show 12 more/);
  assert.match(page, /See all 300 topics/);
  assert.equal(count(draw(many, { shown: 18 }), /class="cut cut-thin/g), 18);
});

test('weak stories start folded behind one line, and open in parts', () => {
  const list = Array.from({ length: 24 }, (_, i) => topic(`w${i}`, { title: `Story ${i} about item${i} thing${i}`, score: i < 6 ? 0.8 - i * 0.01 : 0.3 }));
  const closed = draw(list);
  assert.match(closed, /data-act="weak"[^>]*aria-expanded="false">18 weak stories</);
  assert.equal(count(closed, /class="cut cut-thin/g), 2, 'only the two that are not weak');
  const open = draw(list, { weakOpen: true });
  assert.equal(count(open, /class="cut cut-thin/g), 14);
  assert.match(open, /data-act="more-weak"[^>]*>Show 6 more/);
});

test('one story alone, weak stories only, nothing at all', () => {
  const one = draw([topic('a')]);
  assert.equal(count(one, /class="cut /g), 1);
  assert.doesNotMatch(one, new RegExp(W.rest));
  assert.match(draw([topic('a', { score: 0.2 })]), /Nothing strong today/);
  const empty = draw([], { drafts: [{ id: 'd1', status: 'pending', idea: { title: 'Draft about kettles' } }] });
  assert.match(empty, /Nothing worth a video today/);
  assert.match(empty, /Draft about kettles/);
  assert.match(empty, /view=drafts/);
  const kept = draw(board().slice(0, 1), {}, { laterIds: ['t1'] });
  assert.match(kept, /Nothing worth a video today/);
  assert.match(kept, /Parrot reads menus aloud/);
  assert.match(kept, /view=later/);
});

test('a very long headline and a Hindi one keep their words and their language', () => {
  const long = 'Parrot '.repeat(60).trim();
  assert.match(draw([topic('a', { title: long })]), new RegExp(long));
  assert.match(draw([topic('h', { title: 'अब फ़ोन मेन्यू पढ़कर सुनाएगा' })]), /lang="hi"/);
});

test('old, unofficial and disputed stories say so, and the button still works', () => {
  const page = draw([topic('a', { evidence: [evidence('e1', { trust_tier: 'community', published_at: ago(80) })] })]);
  assert.match(page, /This story is 3 days ago|This story is 3 days old/);
  assert.match(page, /No official source yet/);
  assert.match(page, /data-act="make"/);
});

test('text from a story can never become markup', () => {
  const page = draw([topic('a', { title: '<img src=x onerror=1>', evidence: [evidence('e1', { publisher: '<b>x</b>', url: 'javascript:alert(1)', claims: [{ text: '<script>1</script> said', type: 'confirmed_fact' }] })] })]);
  assert.doesNotMatch(page, /<img|<script|<b>x<\/b>|javascript:/);
});

test('loading shows still cuttings; a failure says why and offers Try again; offline says so', () => {
  assert.match(S(loadingView()), /Reading your stories/);
  assert.match(S(loadingView()), /cut-ghost/);
  assert.match(S(failedView({ message: 'boom' })), /role="alert"[\s\S]*boom[\s\S]*data-act="retry"/);
  assert.match(S(failedView({ message: 'x', code: 'offline' })), /You are offline/);
});

test('Undo sits on its own strip and says what was done', () => {
  assert.equal(S(toastView(null)), '');
  assert.match(S(toastView({ kind: 'later', title: 'Kettle' })), /Kept for later: Kettle[\s\S]*data-act="undo"/);
  assert.match(S(toastView({ kind: 'drop', title: 'Kettle' })), /Removed: Kettle[\s\S]*Undo/);
});

test('Paste a link: the form, the two extra lines when the page cannot be read, what was found, and why a link is refused', () => {
  assert.match(S(pasteView({})), /data-form="paste"[\s\S]*name="url"[\s\S]*name="official"[\s\S]*Read this link/);
  assert.doesNotMatch(S(pasteView({})), /name="title"/);
  assert.match(S(pasteView({ url: 'https://a.example/x', needWords: true })), /name="title"[\s\S]*name="summary"/);
  assert.match(S(pasteView({ say: W.paste.bad, bad: true })), /role="alert"[^>]*>That is not a web link/);
  assert.match(S(pasteView({ busy: true })), /aria-busy="true"[^>]*disabled/);
  const found = S(pasteView({ found: toStory(topic('a'), { now: NOW }) }));
  assert.match(found, /Here is what the app found/);
  assert.match(found, /data-act="make"[^>]*data-id="a"/);
});

test('the open story: every fact with its source and state, the flag, both sides, other stories and Make', () => {
  const t = topic('a', {
    demand: {},
    breakdown: { channelFit: { value: 0.9, weight: 0.3 }, demand: { value: 0, weight: 0.12 } },
    evidence: [
      evidence('e1', { claims: [{ text: 'Parrot reads menus aloud in ten languages', type: 'confirmed_fact' }] }),
      evidence('e2', { publisher: 'Other Wire', trust_tier: 'reputable', status: 'disputed', claims: [{ text: 'The price goes up next month for new people', type: 'confirmed_fact' }] }),
    ],
  });
  const page = S(storyView(toStory(t, { now: NOW }), { others: [toStory(topic('b'), { now: NOW })] }));
  assert.match(page, /<h2 id="sheet-h"/);
  assert.match(page, /data-act="close"/);
  assert.match(page, /One source[\s\S]*Disputed/);
  assert.match(page, /href="https:\/\/blog\.acme\.example\/e1"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.match(page, /data-act="flag"[^>]*data-source="e1"/);
  assert.match(page, /data-act="unflag"[^>]*data-source="e2"/);
  assert.match(page, /For this story[\s\S]*Fits your channel/);
  assert.match(page, /Against it[\s\S]*No sign that people search for it/);
  assert.match(page, /href="#\/ideas\?id=b"/);
  assert.match(page, /data-act="check"/);
  assert.match(page, /data-act="make"/);
  assert.doesNotMatch(page, /out of 100/);
  assert.ok(page.indexOf('class="sheet-foot"') > page.indexOf('class="sheet-body"'), 'the buttons stay under the scrolling part');
});

test('flagging asks for one line and says it marks the whole page', () => {
  const s = toStory(topic('a'), { now: NOW });
  const page = S(storyView(s, { flagging: 'ev-a' }));
  assert.match(page, /data-form="flag"[^>]*data-source="ev-a"[\s\S]*<textarea[^>]*name="note"/);
  assert.match(page, /marks the whole page of Acme Blog/);
});

test('the checked facts: said by two sources, disagreements and pages that could not be read', () => {
  const s = toStory(topic('a'), { now: NOW });
  const pack = { facts: [{ quote: 'Both say ten languages', usable: true }], numberDisagreements: [{ context: 'price', values: ['10', '20'] }], doNotUse: [{ url: 'https://x.example/p', reason: 'HTTP 404' }] };
  const page = S(storyView(s, { pack }));
  assert.match(page, /Said by two separate sources[\s\S]*Both say ten languages/);
  assert.match(page, /The sources disagree[\s\S]*price: 10 or 20/);
  assert.match(page, /Pages that could not be read[\s\S]*HTTP 404/);
  assert.match(S(storyView(s, { pack: { facts: [] } })), /No fact is said by two separate sources/);
  assert.match(S(storyView(s, { checking: true })), /Reading the source pages/);
  assert.match(S(storyView(s, { checkError: 'timeout' })), /could not be checked: timeout/);
});

test('a story that is gone says so and leads back', () => {
  assert.match(S(missingView()), /not in your list any more[\s\S]*href="#\/ideas"/);
});
