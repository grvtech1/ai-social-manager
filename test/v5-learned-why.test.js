// App v5 "What the app learned": the answer for the next video, where people leave and who speaks. Pure models and views, made-up numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { coversByPost, speakModel, whyModel } from '../public/v5/features/learned/why.model.js';
import { leadView, speakView, whyView } from '../public/v5/features/learned/why.view.js';

const NOW = Date.parse('2026-05-20T12:00:00Z');
const at = (days) => new Date(NOW - days * 86_400_000).toISOString();
let n = 0;
const video = (key, { days = 2, title, ig = { views: 100, skip: 70, share: 0.2 } } = {}) => {
  n += 1;
  return { contentId: `c${n}`, title: title ?? `Video ${n}`, publishedAt: at(10), speaker: 'ai', platforms: { instagram: { postId: `p${n}`, at: at(0), watchAt: at(days), ...ig } }, verdict: { key, text: '' } };
};
const answer = (videos, bySpeaker = []) => ({ videos, bySpeaker, rules: { minGroup: 3 } });
const model = (videos, opts) => whyModel(answer(videos), { now: NOW, ...opts });

test('no posts at all: it says so and how many videos are needed', () => {
  const { lead, groups } = model([]);
  assert.equal(lead.enough, false);
  assert.match(lead.sentence, /No video has been posted from the app yet/);
  assert.match(lead.sentence, /3 videos with watching numbers are needed/);
  assert.match(String(whyView(model([video('opening')]))), /sorted here when at least 3 have watching numbers/);
  assert.deepEqual(groups, []);
});

test('two videos with numbers: it says exactly how many are missing, and counts views-only and number-less ones apart', () => {
  const { lead } = model([video('opening'), video('middle'), video('early', { ig: { views: 5 } }), video('none', { ig: {} })]);
  assert.equal(lead.sentence, 'Too few numbers to say what to change. 2 of your videos have watching numbers. 3 are needed, so 1 more.');
  assert.deepEqual([lead.viewsOnly, lead.noNumbers, lead.items.length], [1, 1, 2]);
  assert.equal(lead.next, '');
});

test('with enough videos: one sentence with the count behind it, what to do next, and the age of the numbers', () => {
  const { lead, groups } = model([video('opening', { days: 1 }), video('opening', { days: 9 }), video('middle', { days: 4 }), video('early')]);
  assert.equal(lead.sentence, '2 of your 3 videos with numbers lost people in the first seconds.');
  assert.match(lead.next, /change the first picture and the first line/);
  assert.equal(lead.basis, 'This comes from 3 videos. The oldest of these numbers was read 9 days ago, the newest 1 day ago.');
  assert.equal(lead.items.length, 2);
  assert.deepEqual(groups.map((g) => [g.key, g.items.length]), [['opening', 2], ['middle', 1]]);
});

test('a tie is said as a tie, the thing to mend first', () => {
  const { lead } = model([video('good'), video('good'), video('middle'), video('middle')]);
  assert.equal(lead.sentence, '2 of your 4 videos with numbers were watched less than a quarter through, and just as many held people.');
  assert.equal(lead.key, 'middle');
});

test('sixty videos: the biggest group leads, one row of prints shows and the rest are folded away', () => {
  const videos = [...Array.from({ length: 40 }, () => video('middle')), ...Array.from({ length: 20 }, () => video('opening'))];
  const m = model(videos);
  assert.equal(m.lead.sentence, '40 of your 60 videos with numbers were watched less than a quarter through.');
  const page = String(leadView(m));
  assert.equal(page.match(/class="learn-print"/g).length, 5);
  assert.match(page, /35 more of these videos/);
  assert.match(String(whyView(m)), /14 more of these videos/);
});

test('a film of unknown length shows the seconds watched, and why there is no share', () => {
  const some = [0, 1, 2].map(() => video('opening', { ig: { views: 9, skip: 72, share: null, avgS: 15.2 } }));
  assert.match(String(leadView(model(some))), /72% swiped away in 3 seconds, watched 15 s on average \(the length of this film is not known\)/);
});

test('each print shows the numbers behind the finding with their age, and its picture when there is one', () => {
  const one = video('opening', { days: 0, title: '<b>Tricky</b>', ig: { views: 9, skip: 72.4, share: 0.094 } });
  const covers = coversByPost([{ coverUrl: '/media/c.jpg', posts: [{ id: one.platforms.instagram.postId }] }, { coverUrl: null, posts: [{ id: 'x' }] }]);
  const page = String(leadView(model([one, video('opening'), video('opening')], { covers })));
  assert.match(page, /72% swiped away in 3 seconds, 9% of it watched on average/);
  assert.match(page, /Read less than a day ago/);
  assert.match(page, /src="\/media\/c\.jpg"/);
  assert.match(page, /&lt;b&gt;Tricky/);
  assert.doesNotMatch(page, /<b>Tricky/);
});

test('who speaks: his face, his voice and an AI voice side by side, fewer than 3 videos is too early, ages said', () => {
  const why = answer([video('middle', { days: 3 })], [{ kind: 'ai', videos: 4, early: false, igSkip: 61.25, igAvgS: 8.17, ytViews: 120, igViews: null }, { kind: 'face', videos: 1, early: true, igSkip: 40 }]);
  const speak = speakModel(why, { now: NOW });
  assert.deepEqual(speak.columns.map((c) => [c.label, c.videos, c.early]), [['Your face', 1, true], ['Your voice', 0, true], ['AI voice', 4, false]]);
  assert.deepEqual([speak.columns[2].skip.text, speak.columns[2].watched.text, speak.columns[2].yt.text, speak.columns[2].ig.text], ['61.3%', '8.2 s', '120', 'no number']);
  assert.match(speak.ages, /3 days ago/);
  assert.equal(String(speakView(speak)).match(/Too early/g).length, 2);
});

test('the words keep the rules: no dash, no promise, no mood word', () => {
  const m = model([video('opening'), video('middle'), video('good'), video('mixed')]);
  const page = `${leadView(m)}${whyView(m)}`;
  assert.doesNotMatch(page, /[–—]|\bgreat\b|\bpoor\b|will get|more views/i);
});

test('a middle value that rests on fewer videos than the line says from how many, even when the kind has enough videos', () => {
  const videos = [video('middle'), video('middle', { ig: {} }), video('middle', { ig: {} }), video('middle', { ig: {} })];
  const speak = speakModel(answer(videos, [{ kind: 'ai', videos: 4, early: false, igSkip: 70, igViews: 100 }]), { now: NOW });
  const ai = speak.columns[2];
  assert.equal(ai.early, false);
  assert.equal(ai.skip.from, 'from 1 video only');
  assert.equal(ai.yt.from, '', 'no number: nothing to qualify');
  assert.match(String(speakView(speak)), /70%<small>from 1 video only<\/small>/);
});

test('one video is said as one, and with no video at all who speaks is one line, not three empty columns', () => {
  assert.match(model([video('opening', { days: 2 })]).lead.basis, /^This comes from 1 video\. Its numbers were read 2 days ago\.$/);
  const empty = String(speakView(speakModel(answer([]), { now: NOW })));
  assert.match(empty, /No video to compare yet/);
  assert.doesNotMatch(empty, /Too early|<dl>/);
});
