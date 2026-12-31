// "Skip the greeting too" on the real Edit route: the choice beside "Result first", what he hears with it, what is sent, and every way an answer of the
// server can come after he has chosen something else. The stand-in server gives a plan only when it is asked for, as the app does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settle } from './v5-edit-route-kit.js';
import { MOVED, SENTENCES, TAKE, WORDS, answerFor, asServed, recording } from './v5-edit-openings-fixture.js';
import { opened, plain, sentences, valid } from './v5-edit-openings-page.js';
import { HEAR, blackOf, firstSeconds, stripsOf } from '../public/v5/features/edit/openings.model.js';
import { createOpenings } from '../public/v5/features/edit/openings.route.js';
import { OPENINGS as O } from '../public/v5/strings/en.openings.js';

const FACT = 'Your greeting sentence holds a number or a date, so it stays.';
const press = (page, name) => page.click({ opening: name });
const slip = (page) => page.shown('#e-opening');
const strip = (page, key) => slip(page).match(new RegExp(`<li class="op-strip[^>]*data-key="${key}".*?</li>`, 's'))?.[0] ?? '';
const box = (page) => slip(page).match(/<button[^>]*data-opening="skip:result"[^>]*>/)?.[0] ?? '';
const ticked = (page) => /aria-checked="true"/.test(box(page));
const textOf = (n) => SENTENCES[n].text;
const wordsOf = (n) => WORDS.slice(SENTENCES[n].first, SENTENCES[n].last + 1).map((w) => w.index);
const order = (page) => sentences(page).map((x) => x.text.replace(/^\d+:\d\d /, '')).filter((x) => SENTENCES.some((s) => s.text === x));
const lastAsk = (page) => page.asked().at(-1).split('&').slice(1).join('&');
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };

const served = (state, line, wanted, skip, options = {}) => asServed(answerFor(state.pkg, state.rev, { line, greeting: true, ...options }), wanted, skip);
const page_ = (t, { options, ...over } = {}) => opened(t, { answer: (state, line, plan, skip) => served(state, line, plan, skip, options), ...over });

/** The words he hears, by their number, as the clock of the video goes on. */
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

test('the choice stands on the result only, is off, and is not there when there is no greeting to leave out', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  assert.match(box(page), /role="checkbox"/);
  assert.match(box(page), /aria-checked="false"/);
  assert.doesNotMatch(box(page), /aria-disabled/);
  assert.match(plain(strip(page, 'result')), new RegExp(O.skip));
  assert.doesNotMatch(`${strip(page, 'asis')}${strip(page, 'straight')}`, /data-opening="skip/);
  assert.doesNotMatch(plain(slip(page)), /Left out/);
  page.unmount();
  const plainPage = await opened(t);
  await press(plainPage, 'open');
  assert.equal(box(plainPage), '');
});

test('ticked: it says what is left out; unticked: it does not; nothing is saved either way', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  await press(page, 'skip:result');
  assert.ok(ticked(page));
  assert.ok(plain(strip(page, 'result')).includes(`Left out: “${textOf(0)}”`));
  assert.match(box(page), /aria-describedby="e-op-greet"/);
  assert.match(strip(page, 'result'), /id="e-op-greet">Left out/);
  await press(page, 'skip:result');
  assert.ok(!ticked(page));
  assert.doesNotMatch(plain(slip(page)), /Left out/);
  assert.equal(page.writes.length, 0);
});

test('Hear it with the choice asks for that video and plays it without the greeting; without the choice the greeting follows; a plan is asked once', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  page.video.currentTime = 6;
  await press(page, 'skip:result');
  await press(page, 'hear:result');
  assert.equal(lastAsk(page), 'plan=result&skip=1');
  const without = await listen(page);
  assert.equal(without[0], wordsOf(MOVED)[0]);
  assert.deepEqual(without.filter((w) => wordsOf(0).includes(w)), [], 'no word of the greeting');
  assert.ok(without.includes(wordsOf(1)[0]), `past the join: ${without}`);
  assert.ok(Math.abs(page.video.currentTime - 6) < 0.05, 'his video stands where it stood');
  await press(page, 'skip:result');
  await press(page, 'hear:result');
  assert.equal(lastAsk(page), 'plan=result');
  const withIt = await listen(page);
  assert.ok(withIt.includes(wordsOf(0)[0]), `the greeting follows: ${withIt}`);
  const asked = page.asked().length;
  await press(page, 'skip:result');
  await press(page, 'hear:result');
  assert.deepEqual((await listen(page)).filter((w) => wordsOf(0).includes(w)), []);
  await press(page, 'skip:result');
  await press(page, 'hear:result');
  assert.ok((await listen(page)).includes(wordsOf(0)[0]));
  assert.equal(page.asked().length, asked, 'both plans are kept');
  assert.equal(page.writes.length, 0);
});

test('the place the sentence leaves is the one of the video he chose', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  await press(page, 'skip:result');
  await press(page, 'hear:result');
  await listen(page);
  assert.match(strip(page, 'result'), /data-opening="left:result"/);
  await press(page, 'left:result');
  const heard = await listen(page);
  assert.ok(heard.includes(wordsOf(MOVED - 1).at(-1)), heard.join(' '));
});

test('Use this opening takes what is ticked, as one change with one Undo, and says what was done', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  await press(page, 'skip:result');
  await press(page, 'use:result');
  assert.equal(page.writes.length, 1);
  assert.equal(page.writes[0].body.command.skipGreeting, true);
  assert.equal(plain(slip(page)), `${O.usedSkip} ${O.close}`);
  assert.equal(order(page)[0], textOf(MOVED));
  await page.click({ travel: 'undo' });
  assert.equal(order(page)[0], textOf(0));
  await press(page, 'open');
  assert.ok(!ticked(page), 'and the choice is off again');
  await press(page, 'skip:result');
  await press(page, 'skip:result');
  await press(page, 'use:result');
  assert.equal(page.writes.at(-1).body.command.type, 'opening.use');
  assert.equal(page.writes.at(-1).body.command.skipGreeting, undefined);
  assert.equal(plain(slip(page)), `${O.used} ${O.close}`);
});

test('the other choices send no word about the greeting, ticked or not', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  await press(page, 'skip:result');
  await press(page, 'use:straight');
  assert.equal(page.writes[0].body.command.kind, 'straight');
  assert.equal(page.writes[0].body.command.skipGreeting, undefined);
  assert.equal(plain(slip(page)), `${O.used} ${O.close}`);
});

test('when the greeting stays it says why, cannot be ticked, and the result is taken as before', async (t) => {
  const page = await page_(t, { options: { stays: FACT } });
  await press(page, 'open');
  assert.match(box(page), /aria-disabled="true"/);
  assert.ok(plain(strip(page, 'result')).includes(FACT));
  assert.match(box(page), /aria-describedby="e-op-greet"/, 'the reason is told with the box');
  await press(page, 'skip:result');
  assert.ok(!ticked(page));
  await press(page, 'hear:result');
  assert.equal(lastAsk(page), 'plan=result');
  await press(page, 'skip:result');
  assert.equal(page.video.paused, false, 'a box that cannot be ticked stops nothing');
  await press(page, 'use:result');
  assert.equal(page.writes[0].body.command.skipGreeting, undefined);
});

test('the black button: after he ticks it, the next press is to hear the result', async (t) => {
  const page = await page_(t);
  const black = () => [...slip(page).matchAll(/<button[^>]*class="[^"]*\bk\b[^"]*"[^>]*>/g)].map((m) => m[0].match(/data-opening="([^"]+)"/)?.[1]);
  await press(page, 'open');
  await press(page, 'hear:straight');
  assert.deepEqual(black(), ['use:straight']);
  await press(page, 'skip:result');
  assert.deepEqual(black(), ['hear:result'], 'what he ticked is not heard yet');
  await press(page, 'hear:result');
  assert.deepEqual(black(), ['use:result']);
  await press(page, 'skip:result');
  assert.deepEqual(black(), ['hear:result'], 'and the other video is not heard yet either');
});

test('ticked while it plays: it stops, his video stands where it was', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  page.video.currentTime = 6;
  await press(page, 'hear:result');
  assert.equal(page.video.paused, false);
  await press(page, 'skip:result');
  assert.equal(page.video.paused, true);
  assert.ok(Math.abs(page.video.currentTime - 6) < 0.05, `${page.video.currentTime}`);
  assert.doesNotMatch(strip(page, 'result'), new RegExp(`>${O.stop}<`));
});

test('another opening that plays goes on when he ticks it', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  await press(page, 'hear:straight');
  await press(page, 'skip:result');
  assert.equal(page.video.paused, false);
});

test('ticked while the video without the choice is on its way: that one is never played; the next press asks for the right one', async (t) => {
  let held = null;
  const page = await opened(t, { answer: async (state, line, plan, skip) => { if (plan) await held?.wait; return served(state, line, plan, skip); } });
  await press(page, 'open');
  held = gate();
  await press(page, 'hear:result');
  assert.match(strip(page, 'result'), new RegExp(O.getting));
  await press(page, 'skip:result');
  assert.doesNotMatch(strip(page, 'result'), new RegExp(O.getting));
  held.open();
  held = null;
  await settle();
  assert.equal(page.video.paused, true, 'the older answer plays nothing');
  assert.ok(ticked(page));
  await press(page, 'hear:result');
  assert.equal(lastAsk(page), 'plan=result&skip=1');
  assert.deepEqual((await listen(page)).filter((w) => wordsOf(0).includes(w)), []);
});

test('unticked while the video without the greeting is on its way: it is never played', async (t) => {
  let held = null;
  const page = await opened(t, { answer: async (state, line, plan, skip) => { if (plan) await held?.wait; return served(state, line, plan, skip); } });
  await press(page, 'open');
  await press(page, 'skip:result');
  held = gate();
  await press(page, 'hear:result');
  await press(page, 'skip:result');
  held.open();
  held = null;
  await settle();
  assert.equal(page.video.paused, true);
  assert.ok(!ticked(page));
});

test('another opening on its way is not thrown away when he ticks it', async (t) => {
  let held = null;
  const page = await opened(t, { answer: async (state, line, plan, skip) => { if (plan) await held?.wait; return served(state, line, plan, skip); } });
  await press(page, 'open');
  held = gate();
  await press(page, 'hear:straight');
  await press(page, 'skip:result');
  held.open();
  held = null;
  await settle();
  assert.equal(page.video.paused, false, 'the one he asked to hear');
  assert.match(strip(page, 'straight'), new RegExp(`>${O.stop}<`));
});

test('the slip closed, or the page left, while it is on its way: nothing plays and nothing is saved', async (t) => {
  for (const leave of ['close', 'unmount']) {
    let held = null;
    const page = await opened(t, { answer: async (state, line, plan, skip) => { if (plan) await held?.wait; return served(state, line, plan, skip); } });
    await press(page, 'open');
    await press(page, 'skip:result');
    held = gate();
    await press(page, 'hear:result');
    if (leave === 'close') await press(page, 'close'); else page.unmount();
    held.open();
    held = null;
    await settle();
    assert.equal(page.video.paused, true, leave);
    assert.equal(page.writes.length, 0);
    if (leave === 'close') { await press(page, 'open'); assert.ok(!ticked(page), 'a new look starts with the choice off'); page.unmount(); }
  }
});

test('his edit changed in another window while it is on its way: nothing plays, the openings are read again with the choice off', async (t) => {
  let once = false;
  const page = await opened(t, { answer: (state, line, plan, skip) => {
    if (skip && !once) { once = true; state.rev += 1; return { status: 409, error: { code: 'conflict', message: 'This edit changed in another window' } }; }
    return served(state, line, plan, skip);
  } });
  await press(page, 'open');
  await press(page, 'skip:result');
  await press(page, 'hear:result');
  await settle();
  assert.equal(page.video.paused, true);
  assert.ok(!ticked(page), 'he ticks it again for the edit as it is now');
  assert.match(page.asked().at(-1), new RegExp(`rev=${page.state.rev}$`));
  assert.equal(page.writes.length, 0);
});

/** He cut a word and heard the video without the greeting after it. */
async function heardAfterCut(t) {
  const page = await page_(t);
  await page.click({ w: String(SENTENCES[4].first) });
  await press(page, 'open');
  await press(page, 'skip:result');
  await press(page, 'hear:result');
  return page;
}
test('Use pressed while another change of his is still being saved: what he heard is not that video, so nothing is taken', async (t) => {
  const page = await heardAfterCut(t);
  const before = page.writes.length;
  page.hold();
  await page.click({ travel: 'undo' });
  await press(page, 'use:result');
  await page.release();
  await settle();
  assert.deepEqual(page.writes.slice(before).map((w) => w.path.split('/').at(-1)), ['undo'], 'only the Undo is sent');
  assert.ok(plain(slip(page)).includes(O.changedSince), plain(slip(page)));
});

test('an edit that changed after he heard an opening: the choice is off, and the black button is Hear again', async (t) => {
  const page = await heardAfterCut(t);
  assert.match(slip(page), /class="[^"]* k(?: [^"]*)?"[^>]*data-opening="use:result"/);
  page.state.rev += 1;
  await press(page, 'use:result');
  await settle();
  assert.ok(!ticked(page));
  assert.doesNotMatch(slip(page), /class="[^"]* k(?: [^"]*)?"[^>]*data-opening="use:/);
});

test('Use pressed twice writes once; the choice does not move while it is saved', async (t) => {
  const page = await page_(t);
  await press(page, 'open');
  await press(page, 'skip:result');
  page.hold();
  await press(page, 'use:result');
  await press(page, 'skip:result');
  await press(page, 'use:result');
  assert.ok(ticked(page));
  assert.match(box(page), /aria-disabled="true"/);
  await page.release();
  assert.equal(page.writes.length, 1);
  assert.equal(page.writes[0].body.command.skipGreeting, true);
});

// The page sends its asks one after the other. This is the same wiring with asks that can overtake each other: it must not rest on their order.
function loose() {
  const plays = [];
  const asks = [];
  let key = null;
  const state = { rev: 3, pkg: valid(recording()) };
  const route = createOpenings({
    root: { querySelector: () => null },
    state: () => ({ s: { draft: { rev: state.rev, stale: false }, take: {}, pkg: state.pkg, recording: true, lang: '' }, doc: { words: [], lines: [], takeId: TAKE }, clock: null }),
    ask: (rev, { line, plan, skip } = {}) => new Promise((resolve) => { asks.push({ plan, skip: Boolean(skip), answer: () => resolve(served(state, line, plan, skip)) }); }),
    run: (task) => task(), send: () => null, why: (e) => e.message,
    only: { key: () => key, can: () => true, startParts: (name, parts) => { key = name; plays.push(parts); }, release: () => { key = null; } },
    player: { now: () => 0, seek: () => {}, stop: () => {} },
    onOpen: () => {}, onMarks: () => {}, onChange: () => {}, onHeard: () => {}, signal: new AbortController().signal, win: { setTimeout: () => {} },
  });
  const click = (name) => route.click({ opening: name });
  return { click, asks, plays, playing: () => key };
}
for (const [name, presses, heardSkip] of [
  ['ticked last', ['hear:result', 'skip:result', 'hear:result'], true],
  ['unticked last', ['skip:result', 'hear:result', 'skip:result', 'hear:result'], false],
]) {
  test(`answers in the wrong order, ${name}: only the newest is played`, async () => {
    const page = loose();
    page.click('open');
    page.asks[0].answer();
    await settle();
    for (const what of presses) page.click(what);
    const [older, newer] = page.asks.slice(1);
    assert.equal(newer.skip, heardSkip);
    assert.equal(older.skip, !heardSkip);
    newer.answer();
    await settle();
    assert.equal(page.plays.length, 1);
    assert.equal(page.playing(), 'opening:result');
    older.answer();
    await settle();
    assert.equal(page.plays.length, 1, 'the older answer starts nothing');
    const greetingPlayed = page.plays[0].some((p) => p.from < WORDS[SENTENCES[0].first].end);
    assert.equal(greetingPlayed, !heardSkip, JSON.stringify(page.plays[0]));
  });
}

test('a long first sentence: what he hears goes on past the place where the greeting was', () => {
  const clock = { starts: [0, 4, 8.2, 9.5, 12], ends: [3.8, 8, 9.3, 11.8, 14], end: 14 };
  assert.ok(firstSeconds(clock).to <= HEAR + 0.2, 'without a place to reach, the first seconds');
  const past = firstSeconds(clock, 8.2);
  assert.ok(past.to >= 9.3 && past.from === 0, JSON.stringify(past));
});

test('the black button names the result he ticked also when a sentence of his own stands before it', () => {
  const kept = valid(recording()).takePlan.lines.find((l) => l.text === textOf(4));
  const answer = answerFor(valid(recording()), 3, { greeting: true, line: kept.id });
  assert.equal(blackOf(stripsOf(answer), null), 'hear:own');
  assert.equal(blackOf(stripsOf(answer, true), null), 'hear:result');
  assert.equal(blackOf(stripsOf(answer, true), 'result'), 'use:result');
});

test('another opening or sentence chosen while the video without the greeting is on its way: that one is never played', async (t) => {
  for (const choose of ['another opening', 'another sentence']) {
    let held = null;
    const page = await opened(t, { answer: async (state, line, plan, skip) => { if (skip) await held?.wait; return served(state, line, plan, skip); } });
    await press(page, 'open');
    await press(page, 'skip:result');
    held = gate();
    await press(page, 'hear:result');
    if (choose === 'another opening') await press(page, 'hear:straight');
    else { await press(page, 'pick'); await page.click({ w: String(SENTENCES[4].first) }); }
    held.open();
    held = null;
    await settle();
    assert.doesNotMatch(strip(page, 'result'), new RegExp(`>${O.stop}<|${O.getting}`), choose);
    assert.equal(page.video.paused, choose === 'another sentence', choose);
    assert.equal(page.writes.length, 0);
    page.unmount();
  }
});

test('Use pressed while the other video is on its way: what is ticked at that press is what is saved', async (t) => {
  for (const [ticks, skipped] of [[1, true], [2, undefined]]) {
    let held = null;
    const page = await opened(t, { answer: async (state, line, plan, skip) => { if (plan) await held?.wait; return served(state, line, plan, skip); } });
    await press(page, 'open');
    held = gate();
    await press(page, 'hear:result');
    for (let n = 0; n < ticks; n += 1) await press(page, 'skip:result');
    await press(page, 'use:result');
    held.open();
    held = null;
    await settle();
    assert.equal(page.writes.length, 1);
    assert.equal(page.writes[0].body.command.skipGreeting, skipped);
    assert.equal(page.video.paused, true);
    page.unmount();
  }
});
