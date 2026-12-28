// "Try another opening" on the real Edit route, with a made-up recording and a server that answers for its openings: what he hears, what is asked and sent,
// what is said, and where he is afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settle } from './v5-edit-route-kit.js';
import { FIRST_MOVED, MOVED, SENTENCES, TAKE, WORDS, answerFor, recording } from './v5-edit-openings-fixture.js';
import { opened, plain, sentences, valid } from './v5-edit-openings-page.js';
import { OPENINGS as O } from '../public/v5/strings/en.openings.js';

const press = (page, name) => page.click({ opening: name });
const slip = (page) => page.shown('#e-opening');
const textOf = (n) => SENTENCES[n].text;
const startOf = (n) => WORDS[SENTENCES[n].first].start;
const near = (a, b, by = 0.11) => Math.abs(a - b) <= by;
const strip = (page, key) => slip(page).match(new RegExp(`<li class="op-strip[^>]*data-key="${key}".*?</li>`, 's'))?.[0] ?? '';
const order = (page) => sentences(page).map((x) => x.text.replace(/^\d+:\d\d /, '')).filter((x) => SENTENCES.some((s) => s.text === x));
const says = async (page) => { await new Promise((r) => { setTimeout(r, 40); }); return page.text('#e-opsay'); };

/** Lets the player run as the browser would: the clock of the video goes on, the page looks at it every frame. Returns the words he hears, by their number. */
async function listen(page, { most = 1500 } = {}) {
  const out = [];
  for (let n = 0; n < most && !page.video.paused; n += 1) {
    const t = page.video.currentTime;
    const word = WORDS.findIndex((w) => t >= w.start && t <= w.end);
    if (word >= 0 && out.at(-1) !== word) out.push(word);
    page.video.currentTime = t + 0.03;
    page.runFrames();
  }
  await settle();
  return out;
}
const wordsOf = (n) => WORDS.slice(SENTENCES[n].first, SENTENCES[n].last + 1).map((w) => w.index);

test('the slip opens with the openings of the edit as it stands, and nothing is saved', async (t) => {
  const page = await opened(t);
  assert.match(page.shown('#e-part'), /data-opening="open" aria-expanded="false">Try another opening</);
  await press(page, 'open');
  assert.deepEqual(page.asked(), [`/api/content/cnt_1/editor/openings?rev=${page.state.rev}`]);
  assert.deepEqual([...slip(page).matchAll(/data-key="(\w+)"/g)].map((m) => m[1]), ['asis', 'result', 'straight']);
  assert.ok(plain(strip(page, 'asis')).startsWith(`${O.name.asis} ${O.now} “${textOf(0)}”`));
  assert.match(plain(strip(page, 'result')), new RegExp(`“${textOf(MOVED)}”`));
  assert.doesNotMatch(strip(page, 'asis'), /data-opening="use/);
  assert.match(page.shown('#e-part'), /aria-expanded="true"/);
  assert.equal(page.writes.length, 0);
  assert.equal(page.active(), '#e-op-h');
  assert.match(await says(page), new RegExp(`Result first: ${textOf(MOVED)}`));
});

test('one black button: hear the other opening first, then use the one he heard; Next steps back meanwhile', async (t) => {
  const page = await opened(t);
  const black = () => [...`${page.shown('#e-top')}${page.shown('#e-head')}${slip(page)}`.matchAll(/<(?:button|a)[^>]*class="[^"]*\bk\b[^"]*"[^>]*>/g)].map((m) => m[0].match(/data-opening="([^"]+)"/)?.[1] ?? 'another');
  await press(page, 'open');
  assert.deepEqual(black(), ['hear:result']);
  await press(page, 'hear:straight');
  assert.deepEqual(black(), ['use:straight']);
  await press(page, 'close');
  assert.ok(!black().some((x) => x.includes(':')));
});

test('Hear it plays the first seconds of that opening with its real cuts, stops after a whole word, and his video is back where it stood', async (t) => {
  const page = await opened(t);
  const { video } = page;
  await page.click({ w: String(SENTENCES[4].first) }, { shiftKey: false }); // a cut of his own before: the openings are asked for the edit with it
  await page.ctrlZ();
  video.currentTime = startOf(4) + 0.2;
  await press(page, 'open');
  const writes = page.writes.length;
  await press(page, 'hear:result');
  assert.equal(video.paused, false);
  assert.ok(near(video.currentTime, startOf(MOVED) - 0.1), `it starts at ${video.currentTime}`);
  assert.match(plain(slip(page)), /You hear “Result first”\. Nothing is changed yet\./);
  assert.match(strip(page, 'result'), />Stop</);
  assert.equal(await says(page), 'You hear “Result first”. Nothing is changed yet.');
  const heard = await listen(page);
  assert.deepEqual(heard.slice(0, wordsOf(MOVED).length), wordsOf(MOVED));
  assert.equal(heard[wordsOf(MOVED).length], wordsOf(0)[0]);
  assert.equal(video.paused, true);
  assert.ok(near(video.currentTime, startOf(4) + 0.2, 0.01), `it stands at ${video.currentTime} again`);
  assert.doesNotMatch(plain(slip(page)), /You hear|It is ready/);
  assert.equal(page.writes.length, writes);
  await page.click({}, { id: 'e-vplay' });
  assert.ok(near(video.currentTime, startOf(4) + 0.2, 0.05), 'Play goes on with his whole video there');
});

test('one opening at a time: another one takes its place, Stop ends it, and the place is still the one of his video', async (t) => {
  const page = await opened(t);
  page.video.currentTime = startOf(2);
  await press(page, 'open');
  await press(page, 'hear:result');
  await press(page, 'hear:straight');
  assert.ok(near(page.video.currentTime, startOf(1) - 0.1), `the straight one starts at ${page.video.currentTime}`);
  assert.equal((slip(page).match(/>Stop</g) ?? []).length, 1);
  assert.match(strip(page, 'straight'), />Stop</);
  await press(page, 'hear:straight');
  assert.equal(page.video.paused, true);
  assert.ok(near(page.video.currentTime, startOf(2), 0.01), `${page.video.currentTime}`);
});

test('the place the sentence leaves can be heard: the one before it, then the one after it', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  await press(page, 'left:result');
  assert.match(plain(slip(page)), /You hear the place where the sentence was\./);
  const heard = await listen(page);
  assert.ok(heard.includes(wordsOf(2).at(-1)) && heard.includes(wordsOf(4)[0]), heard.join(' '));
  assert.ok(!heard.some((i) => wordsOf(MOVED).includes(i)));
});

test('Use this opening is one change: his words stand in the new order, it says so, and one Undo brings the old order back', async (t) => {
  const page = await opened(t);
  const before = order(page);
  await press(page, 'open');
  await press(page, 'hear:result');
  await press(page, 'use:result');
  assert.deepEqual(page.writes.map((w) => w.body), [{ rev: 2, command: { type: 'opening.use', kind: 'result', lineId: 'p1:1' } }]);
  assert.equal(page.video.paused, true);
  assert.deepEqual(order(page), [3, 0, 1, 2, 4, 5].map(textOf));
  assert.equal(plain(slip(page)), `${O.used} ${O.close}`);
  assert.equal(await says(page), O.used);
  assert.equal(page.active(), '#e-op-open');
  await page.ctrlZ();
  assert.deepEqual(order(page), before);
  assert.equal(slip(page), '', 'and the message is gone with it');
});

test('after it, a word of the moved sentence is cut in the right place of his recording', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  await press(page, 'use:result');
  const { first } = SENTENCES[MOVED];
  await page.click({ w: String(sentences(page)[0].words[2]) });
  assert.deepEqual(page.writes.at(-1).body.command, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: first + 2, lastWord: first + 2 }], cut: true });
  assert.equal(slip(page), '');
});

test('he presses a sentence of his own: it comes as a fourth strip that can be heard and used', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  await press(page, 'pick');
  assert.equal(plain(slip(page)), `${O.pick} ${O.cancel}`);
  assert.equal(await says(page), O.pick);
  await page.click({ w: String(SENTENCES[4].first + 1) });
  assert.match(page.asked().at(-1), /rev=2&line=p2%3A0$/);
  assert.match(plain(strip(page, 'own')), new RegExp(`^Your choice “${textOf(4)}”`));
  assert.equal(page.writes.length, 0, 'the press cuts nothing');
  await press(page, 'hear:own');
  assert.ok(near(page.video.currentTime, startOf(4) - 0.1));
  await press(page, 'use:own');
  assert.equal(page.writes.at(-1).body.command.lineId, 'p2:0');
  assert.equal(order(page)[0], textOf(4));
});

test('a long recording needs seconds for his sentence: it stands on the slip at once, and he can hear another opening meanwhile', async (t) => {
  let go;
  const wait = new Promise((resolve) => { go = resolve; });
  const page = await opened(t, { answer: async (state, line) => { if (line) await wait; return answerFor(state.pkg, state.rev, { line }); } });
  await press(page, 'open');
  await press(page, 'pick');
  await page.click({ w: String(SENTENCES[4].first + 1) });
  assert.equal(plain(strip(page, 'own')), `Your choice “${textOf(4)}” Getting it ready`);
  assert.match(slip(page), /aria-busy="true"/);
  await press(page, 'hear:result');
  assert.equal(page.video.paused, false);
  go();
  await settle();
  assert.match(strip(page, 'own'), /Use this opening/);
  assert.doesNotMatch(slip(page), /aria-busy/);
  assert.equal(page.video.paused, false, 'it plays on');
  assert.match(strip(page, 'result'), />Stop</);
});

test('another sentence of his own: the strip of the one before is not there while the new one is looked at', async (t) => {
  let hold = null;
  const page = await opened(t, { answer: async (state, line) => { await hold; return answerFor(state.pkg, state.rev, { line }); } });
  await press(page, 'open');
  await press(page, 'pick');
  await page.click({ w: String(SENTENCES[4].first) });
  assert.match(strip(page, 'own'), /Use this opening/);
  hold = new Promise(() => {});
  await press(page, 'pick');
  await page.click({ w: String(SENTENCES[2].first) });
  assert.equal(plain(strip(page, 'own')), `Your choice “${textOf(2)}” Getting it ready`);
});

test('a sentence that cannot be it: one sentence says why, and he can press another', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  await press(page, 'pick');
  await page.click({ goline: String(sentences(page)[0].k) });
  assert.match(plain(slip(page)), /opens your video already/);
  await page.click({ w: String(WORDS.findIndex((w) => w.text === 'Phir')) }); // the false start is in no sentence of his video
  assert.match(plain(slip(page)), /not in your video/);
  assert.equal(page.asked().length, 1);
});

test('the server refuses his sentence: it stands on the slip with the reason and no button, until he chooses another; the other openings stay', async (t) => {
  const page = await opened(t, { answer: (state, line) => answerFor(state.pkg, state.rev, { line, refused: line ? { code: 'effect', message: 'A picture runs over the end of this sentence.' } : null }) });
  await press(page, 'open');
  await press(page, 'pick');
  await page.click({ w: String(SENTENCES[4].first) });
  assert.equal(plain(strip(page, 'own')), `Your choice “${textOf(4)}” A picture runs over the end of this sentence.`);
  assert.doesNotMatch(strip(page, 'own'), /<button/);
  assert.equal(await says(page), 'A picture runs over the end of this sentence.');
  assert.match(strip(page, 'result'), /Hear it/);
  await press(page, 'pick');
  await page.click({ goline: String(sentences(page)[0].k) });
  await press(page, 'cancel');
  assert.match(strip(page, 'own'), /A picture runs over/, 'he only looked at another one');
});

test('Escape takes one step back at a time, and the focus is where he came from', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  await press(page, 'pick');
  assert.equal(await page.key('Escape'), true);
  assert.match(plain(slip(page)), /How should your video start\?/);
  assert.equal(await page.key('Escape'), true);
  assert.equal(slip(page), '');
  assert.equal(page.active(), '#e-op-open');
});

test('no other opening: it says so once, and he can choose a sentence', async (t) => {
  const page = await opened(t, { answer: (state, line) => answerFor(state.pkg, state.rev, { line, result: false, straight: false }) });
  await press(page, 'open');
  assert.equal(plain(slip(page)).split(O.none).length, 2);
  assert.match(slip(page), /class="btn sm k" data-opening="pick"/);
});

test('the edit was changed in another window: it is read again, and so are its openings', async (t) => {
  let asked = 0;
  const page = await opened(t, { answer: (state, line) => { asked += 1; return asked === 1 ? { status: 409, error: { code: 'conflict', message: 'This edit changed in another window' } } : answerFor(state.pkg, state.rev, { line }); } });
  page.state.rev = 5;
  await press(page, 'open');
  assert.deepEqual(page.asked().map((p) => p.split('?')[1]), ['rev=2', 'rev=5']);
  assert.match(plain(slip(page)), new RegExp(O.moved.split('. ')[0]));
  assert.match(strip(page, 'result'), /Hear it/);
});

test('signed out, offline, or the server fails: one sentence, Try again, and the video is as it was', async (t) => {
  let how = () => ({ status: 401, error: { code: 'unauthorized', message: 'You are signed out.', hint: 'Sign in again.' } });
  const page = await opened(t, { answer: (state, line) => how(state, line) });
  await press(page, 'open');
  assert.match(plain(slip(page)), /The openings could not be read\. You are signed out\./);
  assert.match(slip(page), /class="btn k" data-opening="again"/);
  how = () => { throw new TypeError('fetch failed'); };
  await press(page, 'again');
  assert.match(plain(slip(page)), /The openings could not be read\. \S+/);
  assert.doesNotMatch(plain(slip(page)), /fetch failed|TypeError/);
  how = (state, line) => answerFor(state.pkg, state.rev, { line });
  await press(page, 'again');
  assert.match(strip(page, 'result'), /Hear it/);
  assert.equal(page.writes.length, 0);
});

test('Use this opening is refused: one sentence on the slip, the openings are still there and so are his words', async (t) => {
  const page = await opened(t);
  const before = order(page);
  await press(page, 'open');
  page.refuseWrite(1, 422, { code: 'validation_failed', message: 'A picture runs over the end of this sentence.' });
  await press(page, 'use:result');
  assert.match(plain(slip(page)), /The opening was not changed\. A picture runs over the end of this sentence\./);
  assert.match(strip(page, 'result'), /Use this opening/);
  assert.doesNotMatch(strip(page, 'result'), /aria-disabled/);
  assert.deepEqual(order(page), before);
});

test('while it is saved the button says so and a second press sends nothing', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  page.hold();
  await press(page, 'use:result');
  assert.match(strip(page, 'result'), />Saving</);
  await press(page, 'use:result');
  await press(page, 'hear:straight');
  assert.equal(page.video.paused, true);
  await page.release();
  assert.equal(page.writes.length, 1);
  assert.equal(order(page)[0], textOf(MOVED));
});

test('a change of his while the slip is open: the openings are asked for the edit as it is then', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  await page.click({ w: String(SENTENCES[1].first) });
  assert.equal(page.writes.at(-1).body.command.type, 'words.cut');
  assert.match(page.asked().at(-1), /rev=3$/);
  assert.equal(page.asked().length, 2);
});

test('another panel closes the slip and what is heard; the slip closes the other one', async (t) => {
  const page = await opened(t);
  await press(page, 'open');
  await press(page, 'hear:result');
  await page.click({ part: 'pick' });
  assert.equal(slip(page), '');
  assert.equal(page.video.paused, true);
  assert.match(page.shown('#e-part'), /epart-say/);
  await press(page, 'open');
  assert.doesNotMatch(page.shown('#e-part'), /epart-say/);
});

test('an edit of an older version offers no other opening', async (t) => {
  const page = await opened(t, { stale: true });
  assert.doesNotMatch(page.shown('#e-part'), /data-opening/);
});

test('the server says that the first edit is not made: its sentence stands there, and the button goes', async (t) => {
  const page = await opened(t, { answer: (state) => ({ rev: state.rev, openings: [], refused: { code: 'firstEdit', message: 'Your first edit comes first.' } }) });
  await press(page, 'open');
  assert.equal(plain(slip(page)), 'Your first edit comes first. Close');
  assert.equal(await says(page), 'Your first edit comes first.');
  assert.match(page.shown('#e-part'), /Play a part/);
  assert.doesNotMatch(page.shown('#e-part'), /data-opening/);
  await press(page, 'close');
  assert.equal(slip(page), '');
});

test('a plan that was not sent is asked for when he presses Hear it, once, and then it plays', async (t) => {
  let go;
  const wait = new Promise((resolve) => { go = resolve; });
  const without = (answer, key) => ({ ...answer, openings: answer.openings.map((o) => (o.key === key || o.key === 'asis' ? o : { ...o, plan: null, left: null })) });
  const page = await opened(t, { answer: async (state, line, key) => { if (key) await wait; return without(answerFor(state.pkg, state.rev, { line }), key); } });
  await press(page, 'open');
  await press(page, 'hear:result');
  assert.match(strip(page, 'result'), />Getting it ready</);
  assert.equal(await says(page), 'Getting it ready');
  assert.equal(page.video.paused, true);
  assert.match(strip(page, 'result'), /class="btn k" data-opening="hear:result"/, 'not heard yet: Use this opening is not the next step');
  await press(page, 'hear:result');
  go();
  await settle();
  assert.deepEqual(page.asked().map((p) => p.split('?')[1]), ['rev=2', 'rev=2&plan=result']);
  assert.equal(page.video.paused, false);
  assert.ok(near(page.video.currentTime, startOf(MOVED) - 0.1));
  assert.match(strip(page, 'result'), /Hear the place it leaves/);
  await press(page, 'hear:result');
  await press(page, 'hear:result');
  assert.equal(page.asked().length, 2, 'it is there now');
});

test('the plan comes so late that the browser does not let it sound: it says so, and the next press plays', async (t) => {
  const page = await opened(t, { answer: (state, line, key) => { const a = answerFor(state.pkg, state.rev, { line }); return key ? a : { ...a, openings: a.openings.map((o) => ({ ...o, plan: null })) }; } });
  await press(page, 'open');
  const { play } = page.video;
  page.video.play = () => Promise.reject(new Error('NotAllowedError'));
  await press(page, 'hear:result');
  assert.equal(page.video.paused, true);
  assert.match(plain(slip(page)), /It is ready. Press Hear it once more./);
  assert.equal(await says(page), O.ready);
  assert.match(strip(page, 'result'), />Hear it</);
  page.video.play = play;
  await press(page, 'hear:result');
  assert.equal(page.video.paused, false);
  assert.doesNotMatch(plain(slip(page)), /It is ready/);
  await press(page, 'hear:result');
  assert.doesNotMatch(plain(slip(page)), /It is ready/, 'he stopped it himself');
});

test('a plan that comes after he closed the slip plays nothing', async (t) => {
  let go;
  const wait = new Promise((resolve) => { go = resolve; });
  const page = await opened(t, { answer: async (state, line, key) => { if (key) await wait; const a = answerFor(state.pkg, state.rev, { line }); return key ? a : { ...a, openings: a.openings.map((o) => ({ ...o, plan: null })) }; } });
  await press(page, 'open');
  await press(page, 'hear:result');
  await press(page, 'close');
  go();
  await settle();
  assert.equal(page.video.paused, true);
  assert.equal(slip(page), '');
});

test('a plan that does not come: one sentence, and the strips are still there', async (t) => {
  const page = await opened(t, { answer: (state, line, key) => { if (key) throw new TypeError('fetch failed'); const a = answerFor(state.pkg, state.rev, { line }); return { ...a, openings: a.openings.map((o) => ({ ...o, plan: null })) }; } });
  await press(page, 'open');
  await press(page, 'hear:straight');
  assert.match(plain(slip(page)), /This opening could not be played\. \S+/);
  assert.match(strip(page, 'straight'), />Hear it</);
  assert.doesNotMatch(plain(slip(page)), /fetch failed/);
});

const HOOK = 'Seeds need water to grow.';
const fromScript = (caption) => {
  const pkg = valid(recording());
  return { ...pkg, generation: { ...pkg.generation, provider: 'template', method: 'template' }, hooks: pkg.hooks.map((h, n) => (n === (pkg.recommendedHook ?? 0) ? { ...h, text: HOOK } : h)), platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, caption } } };
};
test('a video from a script: it says that the Instagram caption still starts with the old first line, only while that is so', async (t) => {
  for (const [pkg, said] of [[fromScript(`${HOOK}\n\nMore about it.`), true], [fromScript('His own first line.\n\nMore about it.'), false], [valid(recording()), false]]) {
    const page = await opened(t, { pkg });
    await press(page, 'open');
    await press(page, 'use:result');
    assert.equal(plain(slip(page)), `${O.used}${said ? ` ${O.caption}` : ''} ${O.close}`);
    assert.equal(await says(page), `${O.used}${said ? ` ${O.caption}` : ''}`);
    page.unmount();
  }
});

test('after Next the history is empty: "As it is" is the opening he took, and nothing speaks of Undo', async (t) => {
  const page = await opened(t, { order: FIRST_MOVED, answer: (state, line) => answerFor(state.pkg, state.rev, { line, result: false, straight: false }) });
  await press(page, 'open');
  assert.ok(plain(strip(page, 'asis')).startsWith(`${O.name.asis} ${O.now} “${textOf(MOVED)}”`));
  assert.doesNotMatch(plain(slip(page)), /Undo/);
});

test('"Play what changed" after a cut in the moved sentence plays what stands around it in the video, not in his recording', async (t) => {
  const page = await opened(t, { order: FIRST_MOVED });
  await page.click({ w: String(sentences(page)[0].words.at(-2)) });
  await page.click({ part: 'changed' });
  const heard = await listen(page);
  assert.ok(heard.includes(wordsOf(MOVED).at(-1)) && heard.includes(wordsOf(0)[0]), heard.join(' '));
  assert.ok(!heard.some((i) => wordsOf(4).includes(i)), 'the sentence he said after it stands far down now');
});

test('an opening is no "last change" to play: the words of the edit before stood in another order', async (t) => {
  const page = await opened(t, { order: FIRST_MOVED, answer: (state, line) => answerFor(state.pkg, state.rev, { line, result: false, straight: false }) });
  await press(page, 'open');
  await press(page, 'pick');
  await page.click({ w: String(sentences(page).find((x) => x.text.includes(textOf(4))).words[1]) });
  await press(page, 'use:own');
  assert.equal(order(page)[0], textOf(4));
  assert.doesNotMatch(page.shown('#e-part'), /Play what changed/);
});

test('his video stood in a pause that is cut: it is there again, not at the start', async (t) => {
  const page = await opened(t);
  const pause = WORDS[SENTENCES[1].last].end + 0.3; // before the false start: no part of the video holds it
  page.video.currentTime = pause;
  await press(page, 'open');
  await press(page, 'hear:result');
  await press(page, 'hear:result');
  assert.ok(near(page.video.currentTime, pause, 0.01), String(page.video.currentTime));
});

test('a video that can have no other opening: the reason in one sentence, no strips, and Next is the black button', async (t) => {
  const page = await opened(t, { answer: (state) => ({ rev: state.rev, openings: [], refused: { code: 'lines', message: 'This video is not cut from your takes sentence by sentence, so its opening stays.' } }) });
  await press(page, 'open');
  assert.equal(plain(slip(page)), `${O.title} This video is not cut from your takes sentence by sentence, so its opening stays. ${O.close}`);
  assert.match(page.shown('#e-head'), /class="btn k"[^>]*id="e-next"|id="e-next"[^>]*class="btn k"/);
});
