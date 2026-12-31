// App v5 "What the app learned": what is being tried. Pure model and view on the shapes of /api/experiments and /api/experiments/live.
import test from 'node:test';
import assert from 'node:assert/strict';
import { triesModel } from '../public/v5/features/learned/tries.model.js';
import { triesView } from '../public/v5/features/learned/tries.view.js';

const arms = (a, an, b, bn) => [{ variant: a, n: an, median: 60 }, { variant: b, n: bn, median: 50 }];
const row = (id, variable, platforms, extra = {}) => ({
  id, variable, name: 'Chehra vs AI awaaz', hypothesis: 'Stored sentence', status: 'running', variants: variable === 'presenter' ? ['chehra', 'ai_awaaz'] : ['problem_fix', 'news'],
  primary_metric: variable === 'presenter' ? 'skip_rate' : 'views', compare_at_hours: 24, min_posts_per_arm: 4, result: platforms ? { platforms } : null, ...extra,
});

test('how many videos are still needed is counted from the weaker side, at least 8 before a side can be named; the stored name never shows', () => {
  const rows = [row('e1', 'presenter', { instagram: { arms: arms('chehra', 5, 'ai_awaaz', 7), verdict: { label: 'insufficient' } } })];
  const [t] = triesModel(rows, [{ id: 'e1', rules: [], next: null }]);
  assert.equal(t.platforms[0].state, '3 more videos are needed on the side with fewer.');
  assert.equal(t.platforms[0].counted, 'Counted on Instagram. Your face: 5, AI voice: 7.');
  assert.equal(t.stamp, 'early');
  const page = String(triesView([t]));
  assert.doesNotMatch(page, /Chehra|awaaz|chehra/);
  assert.match(page, /Does your face keep more people/);
});

test('no videos counted yet says how many are needed on each side', () => {
  const [t] = triesModel([row('e1', 'presenter', null)], [{ id: 'e1' }]);
  assert.equal(t.empty, 'No video is counted yet. 8 are needed on each side.');
});

test('an answer names the side ahead and stays careful: the stamp says likely, never proved', () => {
  const rows = [row('e1', 'presenter', { instagram: { arms: arms('chehra', 9, 'ai_awaaz', 8), verdict: { label: 'directional' }, pBetter: 0.03 } })];
  const [t] = triesModel(rows, [{ id: 'e1' }]);
  assert.equal(t.platforms[0].state, 'Instagram: Your face is ahead so far. An early answer: it can change as you post more.');
  assert.equal(t.stamp, 'likely');
  assert.doesNotMatch(String(triesView([t])), /Proved/);
});

test('a test with three sides shows each side\'s number and names no leader, also from a result kept by an older version', () => {
  const three = [['A', 90], ['B', 180.25], ['C', 400]].map(([variant, median]) => ({ variant, n: 5, median }));
  for (const verdict of [{ label: 'many_sides' }, { label: 'directional' }]) {
    const [t] = triesModel([row('e3', 'duration', { youtube: { arms: three, verdict, pBetter: 1 } })], []);
    assert.match(t.platforms[0].counted, /A: 5 \(middle value 90\), B: 5 \(middle value 180.3\), C: 5 \(middle value 400\)/);
    assert.match(t.platforms[0].state, /3 sides.*start a new test with two of them/, 'and what to do next');
    assert.doesNotMatch(t.platforms[0].state, /ahead so far|needed/);
    assert.equal(t.stamp, 'early');
  }
});

test('posts left out for a missing number are said beside the counts', () => {
  const said = (leftOut) => triesModel([{ ...row('e1', 'presenter', { instagram: { arms: arms('chehra', 5, 'ai_awaaz', 5), verdict: { label: 'no_clear_difference' }, leftOut } }), compare_at_hours: 48 }], [])[0].platforms[0].counted;
  assert.match(said(6), /6 more are not counted: no number from about 48 hours after posting\./);
  assert.match(said(1), /1 more is not counted: no number from about 48 hours after posting\./);
  assert.doesNotMatch(said(0), /not counted/);
  assert.doesNotMatch(said(undefined), /not counted/, 'a result kept by an older version');
});

test('the topic test is never called answered, and it stands after the tests that can be trusted', () => {
  const rows = [
    row('t', 'topic_type', { youtube: { arms: arms('problem_fix', 9, 'news', 9), verdict: { label: 'directional' }, pBetter: 0.01 } }),
    row('e1', 'presenter', null),
  ];
  const list = triesModel(rows, [{ id: 't' }, { id: 'e1' }]);
  assert.deepEqual(list.map((t) => t.id), ['e1', 't']);
  assert.equal(list[1].stamp, 'early');
  assert.equal(list[1].platforms[0].state, '');
  assert.match(list[1].doubt, /cannot be trusted yet/);
});

test('a stopped one offers Start again and nothing else; a running one offers Stop', () => {
  const rows = [row('s', 'presenter', null, { status: 'stopped' }), row('r', 'presenter', null)];
  const list = triesModel(rows, []);
  assert.deepEqual(list.map((t) => [t.id, t.stopped]), [['r', false], ['s', true]]);
  const page = String(triesView(list));
  assert.match(page, /data-act="try-stop" data-id="r"/);
  assert.match(page, /data-act="try-start" data-id="s"/);
  assert.match(page, /does not start again by itself/);
});

test('the next script\'s side is said in our own words', () => {
  const rows = [row('h', 'hook_style', null, { variants: ['fayda', 'hairani'] })];
  const [t] = triesModel(rows, [{ id: 'h', next: 'Hook: surprise', rules: [{ variant: 'hairani', label: 'Hook: surprise' }] }]);
  assert.equal(t.next, 'The next new script gets: First line says a surprising fact.');
});
