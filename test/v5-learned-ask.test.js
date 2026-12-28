// App v5 "What the app learned": his own questions and their answers, the folded lines' answers, the rules' head, and his own table.
// Pure models and views on made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { askModel, spoken } from '../public/v5/features/learned/ask.model.js';
import { askView } from '../public/v5/features/learned/ask.view.js';
import { ANSWERS } from '../public/v5/features/learned/folds.model.js';
import { triesModel } from '../public/v5/features/learned/tries.model.js';
import { triesView } from '../public/v5/features/learned/tries.view.js';
import { rulesModel, steerModel } from '../public/v5/features/learned/rules.model.js';
import { rulesView } from '../public/v5/features/learned/rules.view.js';
import { isTable, tableLook, tableProblem } from '../public/v5/features/learned/bring.table.js';
import { pageView } from '../public/v5/features/learned/learned.view.js';
import { leadView } from '../public/v5/features/learned/why.view.js';

const arm = (variant, n, value, seconds = null) => ({ variant, n, value, seconds });
const length = (platforms, extra = {}) => ({ key: 'length', id: null, watching: false, variants: ['under:35', 'from:35'], platforms, ...extra });
const youtube = (extra) => ({ platform: 'youtube', metric: 'views', arms: [arm('under:35', 12, 410, 14.4), arm('from:35', 9, 330, 21.6)], state: 'ahead', missing: 0, leader: 'under:35', without: 0, ...extra });

test('an answer names both sides with their number and count, and says how sure in the words of the experiments', () => {
  const [q] = askModel([length([youtube()])]);
  assert.equal(q.label, 'Shorter or longer?');
  assert.deepEqual(q.platforms[0].sides.map((s) => [s.label, s.value, s.videos, s.leads]), [['Under 35 s', '410', '12 videos', true], ['35 s or longer', '330', '9 videos', false]]);
  assert.deepEqual(q.platforms[0].sides.map((s) => s.seconds), ['watched 14 s on average', 'watched 22 s on average']);
  assert.equal(q.platforms[0].measure, 'Views of the middle video, 3 days after posting');
  assert.equal(q.platforms[0].sure, 'Under 35 s is ahead so far. An early answer: it can change as you post more.', 'the platform stands above, once');
  const page = String(askView([q], 'length'));
  assert.equal(page.match(/Longer videos always lose a larger share, so this counts views\./g).length, 1);
  assert.doesNotMatch(String(askView(askModel([{ ...length([youtube()]), key: 'time' }]), 'time')), /lose a larger share/);
  assert.match(page, /<button type="button" class="btn ask-q" aria-pressed="true"/, 'what is chosen is not another black button');
  assert.doesNotMatch(page, /btn (k|y)\b/);
  assert.equal(page.match(/This compares what you made\. Other things differed too\./g).length, 1);
  assert.match(page, /data-act="ask-keep" data-id="length"/);
  assert.match(spoken(q), /YouTube\. Under 35 s: 410, 35 s or longer: 330\./);
});

test('too few videos: how many are missing, and no side is marked ahead; views are a count, not a percent', () => {
  const [q] = askModel([length([youtube({ metric: 'views', arms: [arm('under:35', 3, 1200), arm('from:35', 0, null)], state: 'need', missing: 5, leader: null, without: 1 })])]);
  assert.equal(q.platforms[0].sure, '5 more videos are needed on the side with fewer.');
  assert.deepEqual(q.platforms[0].sides.map((s) => [s.value, s.leads]), [['1,200', false], ['no number', false]]);
  assert.equal(q.platforms[0].without, '1 more is not counted: a number from 3 days after posting is missing.');
  assert.doesNotMatch(String(askView([q], 'length')), /leads|ahead/);
});

test('nothing pressed shows the questions alone; a watched one offers Stop watching; none to ask says why', () => {
  const kept = askModel([length([], { watching: true, id: 'exp1' })]);
  assert.doesNotMatch(String(askView(kept, null)), /ask-slip/);
  assert.match(String(askView(kept, 'length')), /data-act="ask-stop" data-id="exp1"/);
  assert.match(String(askView(kept, 'length')), /no numbers from 3 days after posting yet/);
  assert.match(String(askView([], null)), /No question can be asked yet/);
});

test('a kept question stands among the things being tried, in its own words, with Stop watching', () => {
  const row = {
    id: 'exp1', variable: 'own_length', hypothesis: 'Shorter or longer?', status: 'running', variants: ['under:35', 'from:35'], primary_metric: 'avg_view_pct', compare_at_hours: 72, min_posts_per_arm: 5,
    result: { platforms: { youtube: { arms: [{ variant: 'under:35', n: 3 }, { variant: 'from:35', n: 8 }], verdict: { label: 'insufficient' } } } },
  };
  const [t] = triesModel([row], []);
  assert.equal(t.question, 'Shorter or longer?');
  assert.equal(t.platforms[0].counted, 'Counted on YouTube. Under 35 s: 3, 35 s or longer: 8.');
  assert.equal(t.platforms[0].state, '2 more videos are needed on the side with fewer.');
  assert.equal(t.measure, 'Compared by: views, 72 hours after posting.');
  assert.equal(triesModel([{ ...row, variable: 'own_opening', primary_metric: 'skip_rate' }], [])[0].measure, 'Compared by who left at once, 72 hours after posting.');
  assert.match(String(triesView([t])), /Stop watching/);
  assert.match(String(triesView(triesModel([{ ...row, status: 'stopped' }], []))), /You stopped watching this\./);
});

const group = (key, n) => ({ key, items: Array.from({ length: n }, () => ({})) });
const column = (kind, label, videos, skip) => ({ kind, label, videos, early: videos < 3, skip: { text: skip } });

test('a folded line already gives its answer', () => {
  assert.equal(ANSWERS.why({ lead: { enough: true }, groups: [group('opening', 3), group('good', 1)] }), 'most in the first seconds');
  assert.equal(ANSWERS.why({ lead: { enough: true }, groups: [group('opening', 2), group('good', 2)] }), 'no single place stands out');
  assert.equal(ANSWERS.why({ lead: { enough: false }, groups: [] }), 'too few numbers yet');
  const speak = (columns) => ANSWERS.speak({ speak: { columns } });
  assert.equal(speak([column('face', 'Your face', 3, '41%'), column('ai', 'AI voice', 4, '70%')]), 'swiped away: your face 41%, AI voice 70%');
  assert.equal(speak([column('face', 'Your face', 1, '41%'), column('ai', 'AI voice', 4, '70%')]), 'Your face: 1, AI voice: 4');
  assert.equal(speak([column('face', 'Your face', 0, 'no number')]), 'no video yet');
  assert.equal(ANSWERS.tries([{ stopped: false }, { stopped: true }, { stopped: false }]), '2 running');
  assert.equal(ANSWERS.tries([]), 'nothing running');
  assert.equal(ANSWERS.diary([{ week: '18 May 2026', items: [{}, {}] }, { week: '4 May 2026', items: [{}] }]), '3 notes, the newest week of 18 May 2026');
  assert.equal(ANSWERS.diary([]), 'empty');
  assert.equal(ANSWERS.steer(steerModel({ series: [{ name: 'A', ready: true, weight: 1.3, n: 5 }] })), '1 series picked more or less often');
  assert.equal(ANSWERS.steer(steerModel(null)), 'nothing yet');
  assert.equal(ANSWERS.outside({ links: [{}] }), '1 post followed');
});

test('the rules head says how many wait; the ones in use are folded to one line each', () => {
  const rule = (key, status) => ({ key, status, kind: 'prompt', evidence: [], history: [], change: null });
  const page = String(rulesView(rulesModel({ rules: [rule('cuts.clean', 'candidate'), rule('hook.face', 'candidate'), rule('broll.literal', 'confirmed')] })));
  assert.match(page, /<h2>2 rules wait for your yes<\/h2>/);
  assert.match(page, /data-fold="on"><summary[^>]*>In use now: 1<\/summary>/);
  assert.match(page, />Yes<span class="sr">/);
  assert.match(String(rulesView(rulesModel({ rules: [] }))), /<h2>No rule waits for your yes<\/h2>/);
});

test('every part that is not one of the three questions is a folded line', () => {
  const page = String(pageView());
  assert.equal(page.match(/<details class="learn-line"/g).length, 8);
  assert.doesNotMatch(page, /<details[^>]* open/);
});

test('his own table: known by its first line; the look names the lines that cannot be used', () => {
  assert.equal(isTable('Platform,Post,Metric,Value,As_Of\n'), true);
  assert.equal(isTable('Content,Views\nx,1'), false);
  assert.match(tableProblem('Content,Views\nx,1'), /not that table/);
  assert.match(tableProblem('platform,post,metric,value,as_of\n,,,,\n'), /no numbers yet/);
  const look = tableLook({ imported: 1, alreadyThere: 2, rejected: 12, errors: Array.from({ length: 12 }, (_, i) => ({ line: i + 3, error: 'Bad.' })), found: [{ title: 'Made up', platform: 'instagram', add: 1, already: 2 }] });
  assert.deepEqual(look.lines, ['New numbers: 1. Posts they belong to: 1.', 'Already in the app, so left out: 2.', 'Lines that cannot be used: 12']);
  assert.equal(look.bad[0], 'Line 3: Bad.');
  assert.equal(look.bad.at(-1), 'And 2 more lines.');
  assert.deepEqual(look.rows, ['Made up (Instagram): 1 new, 2 already in']);
  assert.equal(look.add, 'Add this 1 number');
});

const item = (i) => ({ id: `v${i}`, title: `Made up ${i}`, lines: [], age: '', cover: null });

test('the first card shows one row of prints, as many as the window holds, and folds the rest', () => {
  const lead = { enough: true, sentence: 's', next: 'n', basis: '', items: [1, 2, 3, 4, 5, 6, 7].map(item) };
  for (const [shown, more] of [[5, '2 more of these videos'], [2, '5 more of these videos']]) {
    const page = String(leadView({ lead }, shown));
    assert.equal(page.match(/<li class="learn-print">/g).length, shown);
    assert.match(page, new RegExp(more));
  }
  assert.doesNotMatch(String(leadView({ lead: { ...lead, items: [item(1)] } }, 2)), /more of these/);
});
