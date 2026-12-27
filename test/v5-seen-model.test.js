// "Have I shown this before?" on Check: the words and prints made from the server's answer (features/review/seen.model.js) and
// the slip's markup (seen.view.js). Pure, made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seenModel } from '../public/v5/features/review/seen.model.js';
import { seenView } from '../public/v5/features/review/seen.view.js';
import { SEEN } from '../public/v5/strings/en.seen.js';

const NOW = Date.parse('2026-12-26T06:00:00.000Z');
const pic = (state = 'ready', url = '/files/media/x/r/seen/0.jpg') => ({ state, url: state === 'ready' ? url : null });
const here = (extra = {}) => ({ at: 0, words: 'ye setting abhi band', picture: pic(), ...extra });
const there = (extra = {}) => ({ contentId: 'old1', title: 'Older video', date: '2026-12-12T12:00:00.000Z', at: 0, words: 'ye setting abhi karo', picture: pic(), ...extra });
const answer = (findings = [], extra = {}) => ({ compared: 14, waiting: 0, comparable: true, noWords: false, usual: [], unread: 0, makeFirst: false, madeAt: '2026-12-26T05:00:00.000Z', drawings: false, moreRepeats: 0, findings, ...extra });
const start = (extra = {}) => ({ kind: 'start', more: 0, here: here(), there: there(), ...extra });
const model = (a) => seenModel(a, { contentId: 'me', now: NOW });
const view = (a) => String(seenView(model(a)));
const text = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

test('nothing found: one calm line, closed, and it says only videos posted from this app are compared', () => {
  const out = view(answer());
  assert.match(out, /<details class="seen-none">/);
  assert.doesNotMatch(out, /<details[^>]* open/);
  assert.match(text(out), /Nothing like this in your last 14 videos posted from this app\./);
  assert.match(text(out), /Only videos posted from this app are compared\./);
  assert.doesNotMatch(text(out), /Drawings/);
  assert.equal(model(answer([], { compared: 1 })).summary, SEEN.none.one);
});

test('nothing posted yet: nothing to compare with', () => {
  assert.equal(model(answer([], { compared: 0 })).summary, SEEN.nothingYet);
});

test('imported drawings and a video not made yet are said without opening anything', () => {
  const out = view(answer([], { drawings: true, makeFirst: true, unread: 2 }));
  const shown = text(out.replace(/<details[\s\S]*<\/details>/, ''));
  assert.match(shown, /Drawings inside imported videos are not compared yet\./);
  assert.match(shown, /Only the words and the first line on screen are compared until the video is made\./);
  assert.match(shown, /2 older videos could not be read\./);
});

test('a finding: the sentence with the date, both words, the older video and its link at that time', () => {
  const out = view(answer([start()]));
  assert.match(text(out), /You started like this on 12 Dec\./);
  assert.match(text(out), /Now: “ye setting abhi band” Then: “ye setting abhi karo”/);
  assert.match(out, /href="#\/post\/old1\?at=0"/);
  assert.match(out, /<button type="button" class="print" data-seek="0" aria-label="Play this video from 0:00">/);
  assert.match(out, /aria-label="Open the older video from 12 Dec at 0:00"/);
  assert.match(text(out), /Now 26 Dec at 0:00/);
  assert.match(text(out), /12 Dec at 0:00/);
  assert.doesNotMatch(out, /style=|onclick|%|\bcopy\b|score/i);
});

test('the sentences of each kind', () => {
  const say = (finding) => model(answer([finding])).items[0].say;
  assert.equal(say(start({ also: 'title' })), 'You started like this on 12 Dec. The first line on screen is close to it too.');
  assert.equal(say({ ...start(), kind: 'title' }), 'The first line on screen is close to the one on 12 Dec.');
  assert.equal(say({ ...start(), kind: 'card', card: 'clip' }), 'This picture was also in your video of 12 Dec.');
  assert.equal(say({ ...start(), kind: 'card', card: 'motion' }), 'This card was also in your video of 12 Dec.');
  const twice = { kind: 'twice', card: 'clip', times: 2, here: here({ at: 8 }), there: { contentId: 'me', at: 31, picture: pic() } };
  assert.equal(say(twice), 'This picture comes twice, at 0:08 and 0:31.');
  assert.equal(say({ ...twice, card: 'insert', times: 3 }), 'This card comes 3 times, first at 0:08 and 0:31.');
  assert.equal(say({ ...twice, here: here({ at: null }), there: { contentId: 'me', at: null, picture: pic('none') } }), 'This picture comes twice in this video.');
  assert.deepEqual(model(answer([start({ more: 2 })])).items[0].lines.at(-1), 'Also in 2 more videos.');
});

test('twice inside this video: both prints seek the player, and no other video is named', () => {
  const out = view(answer([{ kind: 'twice', card: 'clip', times: 2, here: here({ at: 8, words: '' }), there: { contentId: 'me', at: 31, words: '', picture: pic() } }]));
  assert.equal((out.match(/data-seek="(8|31)"/g) ?? []).length, 2);
  assert.doesNotMatch(out, /#\/post\//);
  assert.doesNotMatch(text(out), /Then:/);
});

test('a picture that is not there says why, in the same frame', () => {
  const words = (state, at = 0) => text(view(answer([start({ there: there({ at, picture: pic(state) }) })])));
  assert.match(words('gone'), /The old picture is gone\./);
  assert.match(words('later'), /Getting the picture…/);
  assert.match(words('failed'), /The picture could not be made\./);
  assert.match(words('none', null), /Time not known\./);
});

test('no player for this video yet: its print is not a button', () => {
  const out = view(answer([start({ here: here({ at: null, picture: pic('none') }) })], { makeFirst: true }));
  assert.doesNotMatch(out, /data-seek/);
  assert.match(text(out), /Not made yet\./);
});

test('at most two findings are open; the rest fold, and what is left out is counted', () => {
  const out = view(answer([start(), start(), start(), start(), start()], { moreRepeats: 2 }));
  assert.match(text(out), /Show 3 more/);
  assert.match(text(out), /2 more repeats are not shown\./);
  assert.match(text(out), /Only so you know\. It does not hold your OK\./);
  assert.match(text(out), /Only videos posted from this app are compared\./);
});

test('a picture address that is not one of the app own files is never put on the page', () => {
  const out = view(answer([start({ there: there({ picture: { state: 'ready', url: 'https://elsewhere.test/x.jpg' } }) })]));
  assert.doesNotMatch(out, /elsewhere/);
});

test('words from a video are escaped, and no string has a long dash', () => {
  const out = view(answer([start({ there: there({ title: '<img src=x>', words: '"><script>' }) })]));
  assert.doesNotMatch(out, /<script>|<img src=x>/);
  assert.doesNotMatch(JSON.stringify(SEEN), /[–—]/);
});

const summary = (extra) => model(answer([], extra)).summary;

test('what was left out is never called nothing like this', () => {
  const usual = [{ kind: 'start', count: 6, words: 'Ek free tool dhundha hai' }];
  assert.equal(summary({ usual }), 'No new repeat. You also start like this in 6 older videos: “Ek free tool dhundha hai”.');
  for (const extra of [{ unread: 1 }, { drawings: true }, { makeFirst: true }, { noWords: true }]) assert.equal(summary(extra), SEEN.partial);
  assert.equal(summary({ comparable: false }), 'This video has no words to compare yet.');
  assert.equal(summary({ compared: 0, unread: 3 }), 'No older video could be compared.');
  assert.match(text(view(answer([], { noWords: true }))), /This video has no spoken words to compare yet\./);
});

test('each kind of usual is said; the ones not in the closed line are shown under it', () => {
  const usual = [{ kind: 'start', count: 6, words: 'a b c' }, { kind: 'title', count: 5, words: 'Free tool' }, { kind: 'card', card: 'clip', count: 7, words: '' }];
  assert.deepEqual(model(answer([], { usual })).notes, ['Your first line on screen is also like this in 5 older videos: “Free tool”.', 'This picture is also in 7 older videos.']);
  const cards = [{ kind: 'card', card: 'motion', count: 5, words: 'Saved 2 hours' }];
  assert.equal(summary({ usual: cards }), 'No new repeat. This card is also in 5 older videos: “Saved 2 hours”.');
  assert.match(summary({ usual: [...cards, { kind: 'card', card: 'page', count: 9, words: '' }] }), /2 pictures or cards here are each in 5 or more older videos\./);
  // beside a finding they are shown too
  assert.equal(model(answer([start()], { usual: cards })).notes[0], 'This card is also in 5 older videos: “Saved 2 hours”.');
});

test('a video waiting to be posted, and one whose link he added by hand', () => {
  const say = (kind, extra, more = {}) => model(answer([{ ...start(), kind, ...more, there: there(extra) }])).items[0];
  const waiting = { waiting: true, date: null };
  assert.equal(say('start', waiting).say, 'A video waiting to be posted starts like this too.');
  assert.equal(say('title', waiting).say, 'The first line on screen is close to one in a video waiting to be posted.');
  assert.equal(say('card', waiting, { card: 'clip' }).say, 'This picture is also in a video waiting to be posted.');
  assert.equal(say('start', waiting).then.label, 'Waiting');
  assert.equal(say('start', waiting).then.name, 'Open the video waiting to be posted at 0:00');
  assert.equal(say('start', { added: true }).say, 'You started like this in a video added on 12 Dec.');
  assert.equal(say('card', { added: true }, { card: 'card' }).say, 'This card was also in a video added on 12 Dec.');
  const added = say('start', { added: true }).then;
  assert.deepEqual([added.label, added.date], ['Added', '12 Dec']);
  const posted = say('start', {}).then;
  assert.deepEqual([posted.label, posted.date], ['Then', '12 Dec'], 'the same shape as Now and its day');
  assert.equal(summary({ waiting: 2 }), 'Nothing like this in 14 videos posted or waiting to be posted from this app.');
  assert.match(text(view(answer([], { waiting: 2 }))), /Only videos posted or queued from this app are compared\./);
});

test('a video he changed after posting is opened without a time, and it says so', () => {
  const item = model(answer([start({ there: there({ at: 12, changed: true }) })])).items[0];
  assert.equal(item.then.href, '#/post/old1');
  assert.equal(item.link.href, '#/post/old1');
  assert.equal(item.then.name, 'Open the older video from 12 Dec');
  assert.ok(item.lines.includes('You changed this video after posting it.'));
});

test('where Check has no player, no print of this video is a button', () => {
  const twice = { kind: 'twice', card: 'clip', times: 2, here: here({ at: 8 }), there: { contentId: 'me', at: 31, picture: pic() } };
  const out = String(seenView(seenModel(answer([start(), twice]), { contentId: 'me', now: NOW, player: false })));
  assert.doesNotMatch(out, /data-seek/);
  assert.match(out, /href="#\/post\/old1\?at=0"/);
});
