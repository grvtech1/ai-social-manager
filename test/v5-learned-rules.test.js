// App v5 "What the app learned": rules and their on / off, the diary by week, "how you judge", what the plan is steered by. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { diaryModel, judgesModel, rulesModel, steerModel } from '../public/v5/features/learned/rules.model.js';
import { diaryView, rulesView, steerView } from '../public/v5/features/learned/rules.view.js';
import { turnRuleOn } from '../public/v5/features/learned/learned.api.js';

const NOW = Date.parse('2026-05-20T12:00:00Z');
const rule = (key, status, extra = {}) => ({ key, status, kind: 'prompt', text: 'server text', evidence: [], history: [], change: null, updatedAt: '2026-05-18T12:00:00Z', ...extra });

test('a rule that changes a setting names the setting and the old and new value before the press', () => {
  const m = rulesModel({ rules: [
    rule('length.max_88', 'candidate', { kind: 'setting', change: { path: 'production.durationMaxSeconds', from: 60, to: 88 }, history: [{ why: 'starter pack: lessons' }] }),
    rule('layout.clip_top', 'confirmed', { kind: 'setting', change: { path: 'presenter.splitOrder', from: 'clipTop', to: 'faceTop' } }),
  ], catalogue: [] }, { now: NOW });
  assert.equal(m.suggested[0].effect, 'Turning this on changes the setting "Longest video, in seconds" from 60 to 88.');
  assert.equal(m.suggested[0].from, 'From the starter list.');
  assert.equal(m.on[0].effect, 'Turning it off puts the setting "Half screen: what is on top" back from the clip on top to your face on top.');
  assert.equal(m.on[0].since, 'Changed 2 days ago.');
});

test('each rule says where it comes from, in plain words', () => {
  const from = (extra) => rulesModel({ rules: [rule('cuts.clean', 'candidate', extra)] }, { now: NOW }).suggested[0].from;
  assert.equal(from({ evidence: [{ tag: 'cut_style', videos: 3 }] }), 'Your notes said "the joins between pictures" on 3 videos.');
  assert.equal(from({ evidence: [{ check: 'hook.length', leftAsIs: 4, videos: 5 }] }), 'You left this warning as it was on 4 of 5 videos.');
  assert.equal(from({ evidence: [{ experiment: 'e', platform: 'youtube' }, { experiment: 'e', platform: 'instagram' }] }), 'From a comparison: YouTube and Instagram pointed this way.');
  assert.equal(from({ history: [{ why: 'confirmed directly' }] }), 'You turned it on yourself.');
});

test('the topic rules are not offered; one that is on can still be turned off', () => {
  const m = rulesModel({ rules: [rule('topic.news', 'candidate'), rule('topic.problem_fix', 'confirmed')] }, { now: NOW });
  assert.deepEqual([m.suggested.length, m.on.map((r) => r.key)], [0, ['topic.problem_fix']]);
  const page = String(rulesView(m));
  assert.match(page, /data-act="rule-off" data-id="topic\.problem_fix"/);
  assert.doesNotMatch(page, /topic\.news/);
});

test('suggested rules offer Turn on and Not for me; turned off ones are folded and can come back; the starter list only while something of it is missing', () => {
  const m = rulesModel({ rules: [rule('cuts.clean', 'candidate'), rule('hook.face', 'refuted')], catalogue: [{ key: 'cuts.clean', seed: true }] }, { now: NOW });
  const page = String(rulesView(m));
  assert.match(page, /data-act="rule-on" data-id="cuts\.clean"/);
  assert.match(page, /data-act="rule-drop" data-id="cuts\.clean"/);
  assert.match(page, /data-fold="off"/);
  assert.match(page, /No rule is in use\./);
  assert.doesNotMatch(page, /data-act="rule-seed"/);
  assert.match(String(rulesView(rulesModel({ rules: [], catalogue: [{ key: 'cuts.clean', seed: true }] }, { now: NOW }))), /data-act="rule-seed"/);
});

test('turning a rule on sends back the mark of what the screen showed', async () => {
  const page = String(rulesView(rulesModel({ rules: [rule('cuts.clean', 'candidate', { rev: 'abc123' })] }, { now: NOW })));
  assert.match(page, /data-act="rule-on" data-id="cuts\.clean" data-rev="abc123"/);
  const sent = [];
  await turnRuleOn(async (...call) => sent.push(call), 'cuts.clean', 'abc123');
  assert.deepEqual(sent, [['POST', '/api/learning/rules/cuts.clean/confirm', { seen: 'abc123' }]]);
});

test('a suggestion the app took back says so, right under its sentence', () => {
  const m = rulesModel({ rules: [rule('presenter.ai_more', 'expired', { withdrawn: true }), rule('hook.short', 'expired')] }, { now: NOW });
  assert.deepEqual(m.expired.map((r) => r.gone), ['Your numbers no longer show this.', '']);
  assert.match(String(rulesView(m)), /as many people[^<]*<\/h3><p class="learn-note">Your numbers no longer show this\./);
});

test('the diary is grouped by week, newest first, with proved and too early stamped', () => {
  const rows = [
    { title: 'Old', pattern: 'p', status: 'refuted', updated_at: '2026-05-05T10:00:00' },
    { title: 'Monday one', pattern: 'p', status: 'supported', updated_at: '2026-05-18T10:00:00' },
    { title: 'Wednesday one', pattern: 'p', status: 'hypothesis', updated_at: '2026-05-20T10:00:00' },
  ];
  const weeks = diaryModel(rows);
  assert.deepEqual(weeks.map((w) => [w.week, w.items.map((i) => [i.title, i.stamp])]), [
    ['18 May 2026', [['Wednesday one', 'early'], ['Monday one', 'proved']]],
    ['4 May 2026', [['Old', 'no']]],
  ]);
  const page = String(diaryView(weeks));
  assert.match(page, /Proved/);
  assert.match(page, /Too early/);
  assert.match(String(diaryView([])), /The diary is empty/);
});

test('"How you judge" says you, keeps only what is about him, and never the path on disk', () => {
  const markdown = [
    '# How he judges', '', 'Built on his PC.', '', '## Rules he confirmed', '- A rule.', '', '## What his QC ticks say', '- Hook length: left as it was on 1 of 4 video(s), fixed on 3 (95%: 5% to 70%) (he nearly always fixes it).',
    '', '## What his feedback keeps naming', '- too fast or rushed: on 2 video(s), 3 note(s).', '', '## His choices in AI Edit', '- His pace for a video: 1.02x x2.', '- Storyboard pictures he changed (what it chose -> what he wanted): card -> clip x1.',
    '', '## Lessons the app holds itself to (AI-PopUp-work/PLAYBOOK.md)', '- secret lesson',
  ].join('\n');
  const m = judgesModel({ markdown, path: 'C:\\made\\up\\HOW.md' });
  assert.match(m.ticks[0], /\(you nearly always fix it\)/);
  assert.equal(m.notes.length, 1);
  assert.deepEqual(m.choices, ['Your pace for a video: 1.02x x2.', 'Storyboard pictures you changed (what the app chose, then what you wanted): card to clip x1.']);
  assert.doesNotMatch(JSON.stringify(m), /secret lesson|A rule|PLAYBOOK|HOW\.md/);
});

test('what the results steer: the series moved, never the first line (also from an answer stored earlier), and how old the working is', () => {
  const m = steerModel({ computedAt: '2026-05-13T12:00:00Z', scoredPosts: 12, preferredHookAngle: 'benefit', series: [{ name: 'A', ready: true, weight: 1.3, n: 5 }, { name: 'B', ready: true, weight: 1, n: 4 }, { name: 'C', ready: false, weight: 2, n: 1 }] }, { now: NOW });
  assert.deepEqual(m.lines, ['First lines do not follow your results: a few posts are too few to tell which kind is better.', 'Series "A" is picked more often (5 posts).']);
  assert.equal(m.basis, 'Worked out 7 days ago. Posts counted: 12.');
  assert.match(String(steerView(steerModel(null))), /Nothing yet/);
});

test('a suggestion that changes a setting comes first; past three the rest are folded', () => {
  const list = ['broll.literal', 'cuts.clean', 'hook.face', 'hook.short'].map((key) => rule(key, 'candidate'));
  list.push(rule('length.max_88', 'candidate', { kind: 'setting', change: { path: 'production.durationMaxSeconds', from: 60, to: 88 } }));
  const m = rulesModel({ rules: list }, { now: NOW });
  assert.equal(m.suggested[0].key, 'length.max_88');
  assert.match(String(rulesView(m)), /More suggestions \(2\)/);
});
