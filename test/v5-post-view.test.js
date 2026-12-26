// App v5 P1A (PR 2): the Post screen's page parts. Pure renderers: the top row (back, title, stage track), the head with the one main
// button, the platform rows (On/Off in words, Facebook's reason and its "Make the Facebook version" button), and When.
import test from 'node:test';
import assert from 'node:assert/strict';
import { goView } from '../public/v5/features/post/plan.view.js';
import { postTopView, stageTrackView, headView, platformsView, whenView, previewView, coverView } from '../public/v5/features/post/post.view.js';
import { platformRows, mainAction } from '../public/v5/features/post/post.model.js';

const noStyle = (out) => assert.doesNotMatch(out, /style=|onclick|onerror/i);
const CONNECTED = { instagram: { status: 'connected' }, youtube: { status: 'connected' }, facebook: { status: 'connected' } };
const rowsWith = (over = {}) => platformRows({ targets: ['instagram', 'youtube'], enabled: ['instagram', 'youtube', 'facebook'], accounts: CONNECTED, media: { durationS: 48 }, posts: [], pkg: null, ...over });

test('the stage track: Script, Make or Record, Edit, Check done; Post is now (DESIGN 0b point 8)', () => {
  const out = String(stageTrackView());
  assert.deepEqual([...out.matchAll(/<li class="st ([a-z]+)"[^>]*>.*?<span>([^<]+)<\/span><\/li>/g)].map((m) => [m[1], m[2]]),
    [['done', 'Script'], ['done', 'Make or Record'], ['done', 'Edit'], ['done', 'Check'], ['now', 'Post']]);
  assert.match(out, /<ol class="steps" aria-label="Stages">/);
  assert.match(out, /class="st now" aria-current="step"/);
  noStyle(out);
});

test('the top row: back to My videos, the video title (escaped, with its language) and the stage track', () => {
  const out = String(postTopView({ title: 'Gemini <b>ab</b>', lang: 'hi-Latn' }));
  assert.match(out, /<a class="back" href="#\/videos">.*My videos<\/a>/);
  assert.match(out, /<h1 class="vt" lang="hi-Latn">Gemini &lt;b&gt;ab&lt;\/b&gt;<\/h1>/);
  assert.match(out, /class="steps"/);
  noStyle(out);
});

test('the head says ready or not yet; the bar has the sentence and the one main button; off = disabled with the reason', () => {
  const action = mainAction({ rows: rowsWith(), choice: 'now', tz: 'Asia/Kolkata', now: Date.parse('2026-12-07T04:30:00Z'), approvalId: 'a' });
  const head = (a) => String(headView({ line: 'Instagram and YouTube are ready.', action: a }));
  assert.match(head(action), /<h2>Ready to post<\/h2>/);
  assert.match(head({ ...action, disabled: true }), /<h2>Not ready to post yet<\/h2>/);
  assert.doesNotMatch(head(action), /post-go|post-done/, 'the button and what happened are in the bar only');
  const out = head(action) + String(goView({ line: 'Goes to Instagram now.', action }));
  assert.match(out, /Instagram and YouTube are ready\./);
  assert.equal((out.match(/class="btn k/g) ?? []).length, 1, 'one main button');
  assert.match(out, /<button type="button" class="btn k" id="post-go" aria-describedby="post-line">.*Post now<\/button>/);
  assert.match(out, /id="post-done" role="status"/);
  const off = String(goView({ line: '', action: { label: 'Post Instagram now', disabled: true, reason: 'This version has no OK yet. Approve it on the video page first.' } }));
  assert.match(off, /id="post-go" disabled aria-describedby="post-line post-why"/);
  assert.match(off, /<p class="why" id="post-why">This version has no OK yet\./);
  noStyle(out);
});

test('the platform rows: On/Off in words as switches; a blocked row is Off, disabled, and says why', () => {
  const out = String(platformsView(rowsWith({ accounts: { ...CONNECTED, facebook: { status: 'off' } } })));
  assert.equal((out.match(/class="pl[" ]/g) ?? []).length, 3);
  assert.match(out, /<button type="button" class="tg on" role="switch" aria-checked="true" data-pf="instagram" aria-label="Instagram Reel"><span class="trk" aria-hidden="true"><\/span>On<\/button>/);
  assert.match(out, /class="pl bad"/);
  assert.match(out, /Facebook is not connected\. Connect your Page in <a class="tlink" href="[^"]+">Settings, under Accounts<\/a>\./, 'the place he is sent to is a link');
  assert.match(out, /class="tg" role="switch" aria-checked="false" data-pf="facebook" aria-label="Facebook Reel" disabled><span class="trk" aria-hidden="true"><\/span>Off</);
  assert.doesNotMatch(out, /data-fbfix/);
  noStyle(out);
});

test('Facebook over 90 s: the "Make the Facebook version" button; while it is being made, the button says so and is off', () => {
  const rows = rowsWith({ media: { durationS: 130, fbReady: false } });
  const out = String(platformsView(rows));
  assert.match(out, /<button type="button" class="btn sm y" data-fbfix="make">Make the Facebook version<\/button>/);
  const busy = String(platformsView(rows, { fbBusy: true }));
  assert.match(busy, /data-fbfix="make" disabled>Making the Facebook version\.\.\.<\/button>/);
  const review = String(platformsView(rowsWith({ media: { durationS: 130, fbReady: true, fbNeedsReview: true } })));
  assert.doesNotMatch(review, /data-fbfix/, 'no Facebook visibility or review button is invented: the reason says what to do');
});

test('When: Now, the next free day (or his planned time), Pick a time with labelled day and time fields', () => {
  const slot = String(whenView({ choice: 'slot', slotLabel: 'Thu 16:30', planned: false }));
  assert.match(slot, /<button type="button" class="wn" data-when="now" aria-pressed="false"><b>Now<\/b><span>goes out at once<\/span><\/button>/);
  assert.match(slot, /class="wn on" data-when="slot" aria-pressed="true"><b>Thu 16:30<\/b><span>next free day<\/span>/);
  assert.doesNotMatch(slot, /best time/i, 'no best time is computed, so none is claimed');
  assert.doesNotMatch(slot, /id="pick-date"/);
  assert.match(String(whenView({ choice: 'slot', slotLabel: 'Thu 16:30', planned: true })), /your planned time/);
  const pick = String(whenView({ choice: 'pick', slotLabel: 'Thu 16:30', picked: { date: '2026-12-09', time: '18:00' } }));
  assert.match(pick, /<label class="fl" for="pick-date">Day<\/label><input class="in" id="pick-date" type="date" value="2026-12-09">/);
  assert.match(pick, /<label class="fl" for="pick-time">Time<\/label><input class="in" id="pick-time" type="time" value="18:00">/);
  const none = String(whenView({ choice: 'slot', slotLabel: '' }));
  assert.match(none, /data-when="slot" aria-pressed="true" disabled/);
  noStyle(slot + pick);
});

test('the preview: his real video in a light frame (poster = the cover), or a plain line when there is none', () => {
  const out = String(previewView({ videoUrl: '/files/media/r/final.mp4', posterUrl: '/files/media/r/cover.png' }));
  assert.match(out, /<video class="screen" src="\/files\/media\/r\/final\.mp4" poster="\/files\/media\/r\/cover\.png" controls preload="none" playsinline><\/video>/);
  assert.match(String(previewView({ videoUrl: null })), /No video file yet\./);
  noStyle(out);
});

test('the preview and the covers load only this app\'s own files (/files/...): any other address shows no media', () => {
  for (const bad of ['https://evil.example/x.mp4', '//evil.example/x.mp4', 'javascript:alert(1)', 'data:video/mp4;base64,AA', '/api/x', 'files/x.mp4']) {
    const out = String(previewView({ videoUrl: bad, posterUrl: '/files/media/r/cover.png' }));
    assert.doesNotMatch(out, /<video/, `no video for ${bad}`);
    assert.match(out, /No video file yet\./);
    const poster = String(previewView({ videoUrl: '/files/media/r/final.mp4', posterUrl: bad }));
    assert.match(poster, /<video[^>]*src="\/files\/media\/r\/final\.mp4"/);
    assert.doesNotMatch(poster, /poster=/, `no poster for ${bad}`);
    const covers = String(coverView({ renderId: 'r', items: [{ run: 'R', id: '1A', url: bad, on: false }, { run: 'R', id: '1B', url: '/files/r/c.png', on: true }], aiPick: null }));
    assert.doesNotMatch(covers, new RegExp(`src="${bad.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"`), `no picture from ${bad}`);
    assert.match(covers, /<img src="\/files\/r\/c\.png"/, 'an own cover still shows');
  }
});

test('the preview opens on the second a repeat finding on Check points to: paused there, with no poster over it', () => {
  const out = String(previewView({ videoUrl: '/files/media/r/final.mp4', posterUrl: '/files/media/r/cover.png', at: 8 }));
  assert.match(out, /src="\/files\/media\/r\/final\.mp4#t=8" controls preload="metadata" playsinline/);
  assert.doesNotMatch(out, /poster=|autoplay/);
});
