// App v5 P1D (PR D4): the Make screen views (pure markup). Every value escaped (his line text is data), no style attribute,
// no emoji, every unavailable tile shows its reason AND its Fix, every failed state shows a Fix, phone = laptop note.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { makePageView } from '../public/v5/features/make/make.view.js';
import { boardView, shotCardView } from '../public/v5/features/make/board.view.js';
import { looksBarView } from '../public/v5/features/make/looks-bar.view.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { optionsView } from '../public/v5/features/make/options.view.js';
import { voiceView } from '../public/v5/features/make/voice.view.js';
import { loadingView, errorView, stateView, bandsView } from '../public/v5/features/make/states.view.js';
import { playView } from '../public/v5/features/make/play.view.js';
import { shotCards } from '../public/v5/features/make/board.model.js';
import { optionTiles, selectedLine } from '../public/v5/features/make/shot.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const EVIL = '<img src=x onerror="alert(1)"> & \'quoted\'';
const make = (change = (m) => m, opts = {}) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts });
const page = (state, ui = {}) => String(makePageView(state, { selected: 'l4', peaks: FIX.waveform.peaks, ...ui }));
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u;
const textOf = (markup) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('the whole page: no style attribute, no emoji, no inline handler', () => {
  const markup = page(make());
  assert.doesNotMatch(markup, /\sstyle=/i);
  assert.doesNotMatch(markup, EMOJI);
  assert.doesNotMatch(markup, /\son[a-z]+=/i);
});

test('the page has the heading, the readout, Play all with its length, the next step and the stage track', () => {
  const t = textOf(page(make()));
  for (const s of ['Your video, shot by shot', '6 of 8 ready', 'about 4 min left', 'Play all · 0:48', 'Go to shot 2', 'Looks in this video', 'Mix looks for me', 'One look for all', 'Show this line as', 'Make it again', 'Undo last change', 'All 8 lines match the voice']) {
    assert.ok(t.includes(s), s);
  }
  assert.ok(page(make()).includes('href="#/script/cnt_makefixture01"'), 'the stage track links back to Script');
  assert.doesNotMatch(page(make()), /data-act="next"/, 'four shots stop the video, so there is no Next to press yet: the button opens the first of them');
});

test('the hint says AI chose every look only when every line is an AI pick and none is Paper drawing (his hand pick)', () => {
  assert.doesNotMatch(page(make()), /AI gave each line/, 'the fixture has his own Paper drawing on shot 5');
  assert.ok(textOf(page(make())).includes('Each line is one shot. Change any shot below.'));
  const allAi = make((m) => { Object.assign(m.lines[4], { look: 'text', source: 'ai' }); return m; });
  assert.match(page(allAi), /AI gave each line the look that explains it best, so <b>no two shots look the same<\/b>/);
  const aiRiso = make((m) => { m.lines[4].source = 'ai'; return m; });
  assert.doesNotMatch(page(aiRiso), /AI gave each line/, 'a Paper drawing is never an AI pick, whatever the answer says');
});

test('Paper drawing is a hand pick only: the panel never shows AI PICK on it, even when the answer says source "ai"', () => {
  const state = make((m) => { Object.assign(m.lines[4], { source: 'ai', reason: 'Steps read best as a drawing.', pickId: 'pck_x' }); return m; });
  const t = textOf(String(detailView(state, selectedLine(state, 'l5'), {})));
  assert.ok(t.includes('You chose this look'));
  assert.ok(!t.includes('AI pick'));
  assert.ok(!t.includes('Steps read best as a drawing.'));
});

test('the panel AI PICK carries no Undo: one plan pick covers every line, so the side "Undo last change" is the shot\'s undo', () => {
  const state = make();
  assert.doesNotMatch(String(detailView(state, selectedLine(state, 'l4'), {})), /data-undo=/);
});

test('a Mix that left lines out does not claim "no two shots look the same"', () => {
  const bar = textOf(String(looksBarView(make(), { note: { kind: 'mix', pickId: 'pck_2', text: 'Mixed so no two shots look the same.', skipped: ['AI clip left out: the Kaggle hours are used up.'] } })));
  assert.ok(!bar.includes('no two shots look the same'), bar);
  assert.ok(bar.includes('Mixed the looks, except what is listed here.'));
  assert.ok(bar.includes('AI clip left out'));
  const full = textOf(String(looksBarView(make(), { note: { kind: 'mix', pickId: 'pck_2', text: 'Mixed so no two shots look the same.', skipped: [] } })));
  assert.ok(full.includes('Mixed so no two shots look the same.'));
});

test('lines with no look: a visible "Pick looks for them" button (nothing is planned just by opening); off on the phone', () => {
  const need = make((m) => { m.unplanned = 2; return m; });
  const bar = String(looksBarView(need, {}));
  assert.ok(textOf(bar).includes('2 lines have no look yet.'));
  assert.match(bar, /<button type="button" class="btn sm" data-act="plan">Pick looks for them<\/button>/);
  assert.ok(textOf(String(looksBarView(make((m) => { m.unplanned = 1; return m; }), {}))).includes('1 line has no look yet.'));
  assert.match(String(looksBarView(make((m) => { m.unplanned = 2; m.canWrite = false; return m; }), {})), /data-act="plan" disabled/);
  assert.doesNotMatch(String(looksBarView(make(), {})), /data-act="plan"/);
});

test('while a change is on its way the controls are aria-disabled, not disabled, so the focus stays on them through the redraw', () => {
  const state = make();
  const sel = String(detailView(state, selectedLine(state, 'l4'), { busy: true }));
  assert.match(sel, /data-act="remake" aria-disabled="true"/);
  assert.match(sel, /data-look="face"[^>]* aria-disabled="true"/);
  const bar = String(looksBarView(state, { busy: true, note: { kind: 'mix', pickId: 'pck_2', text: 'x', skipped: [] } }));
  assert.match(bar, /data-mode="mix"[^>]* aria-disabled="true"/);
  assert.match(bar, /data-undo="pck_2" aria-disabled="true"/, 'the note Undo too: a double click cannot undo twice');
  const one = String(looksBarView(state, { busy: true, note: { kind: 'one', pickId: 'pck_3', text: 'x' } }));
  assert.match(one, /data-undo="pck_3" aria-disabled="true"/);
  const failed = make((m) => { Object.assign(m.shots[1], { state: 'failed', error: { message: 'x', fix: 'y' } }); return m; });
  assert.match(String(boardView(failed, { busy: true })), /data-retry="l2" aria-disabled="true"/, 'each shot\'s Try again too');
  assert.doesNotMatch(sel, /data-(act="remake"|act="undo"|look="face")[^>]* disabled[\s>]/, 'not disabled outright on the laptop while busy');
  assert.doesNotMatch(bar, /data-(mode="mix"|mode="one"|undo="pck_2")[^>]* disabled[\s>]/);
});

test('the side buttons keep the focus when they cannot be used for a reason (aria-disabled + the reason), disabled only on the phone', () => {
  const queued = make();
  const side = String(detailView(queued, selectedLine(queued, 'l8'), {}));
  assert.match(side, /data-act="remake" aria-disabled="true" aria-describedby="mk-remake-why"/);
  assert.match(side, /data-act="undo" aria-disabled="true"/, 'no change yet this session');
});

test('the looks row can be reached and scrolled with the keys at 390 (tabindex 0 and a name)', () => {
  assert.match(String(looksBarView(make(), {})), /<ul class="mk-lookrow" tabindex="0" aria-label="Looks in this video and how many shots use each">/);
});

test('Next: Check names the shots that are not made yet (once every look can go into the video)', () => {
  const state = make((m) => {
    for (const i of [1, 3, 4, 5]) { m.lines[i].look = 'text'; m.shots[i].look = 'text'; }
    m.lines[7].look = 'screen'; // shot 8 waits in the queue, shot 7 is being made
    m.shots[7].look = 'screen';
    return m;
  });
  assert.ok(textOf(page(state)).includes('Shots 7 and 8 are not made yet.'));
});

test('Next: Check says which shots use a look that cannot go into the video yet (3D, Paper drawing)', () => {
  assert.ok(textOf(page(make())).includes('Shots 2, 4, 5 and 8 use looks that cannot go into the video yet.'));
});

test('his line text and the title are escaped everywhere', () => {
  const state = make((m) => { m.lines[3].text = EVIL; m.item.title = EVIL; m.lines[1].look = 'text'; m.lines[1].text = EVIL; m.lines[1].frame = { kind: 'card', text: EVIL }; return m; });
  const markup = page(state, { playOpen: true, playing: true, playIndex: 1 });
  assert.match(markup, /role="dialog"/, 'the play preview is drawn too');
  assert.doesNotMatch(markup, /<img src=x/);
  assert.ok(markup.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;quoted&#39;'));
});

test('a shot card: number badge, look tag, frame, line, time; the selected one is pressed and focusable', () => {
  const cards = shotCards(make());
  const on = String(shotCardView(cards[3], { selected: true }));
  assert.match(on, /aria-pressed="true"/);
  assert.match(on, /tabindex="0"/);
  assert.match(on, /class="tag t-3d"/);
  assert.match(on, /src="\/v5\/looks\/d3b.jpg"/);
  assert.ok(on.includes('0:15'));
  const off = String(shotCardView(cards[2], { selected: false }));
  assert.match(off, /aria-pressed="false"/);
  assert.match(off, /tabindex="-1"/);
});

test('making without a percent (what the server sends today) shows a moving bar and its words; queued shows "after shot 7"', () => {
  const cards = shotCards(make());
  const making = String(shotCardView(cards[6], {}));
  assert.match(making, /class="mk-ot">Making\.\.\.<\/span><span class="mk-od">about 1 min<\/span>/);
  assert.match(making, /class="mk-pb busy" role="progressbar"/);
  assert.doesNotMatch(making, /aria-valuenow/, 'no percent is made up');
  assert.ok(textOf(String(shotCardView(cards[7], {}))).includes('after shot 7'));
});

test('making with a percent shows its bar', () => {
  const state = make((m) => { m.shots.find((s) => s.lineId === 'l7').progress = 62; return m; });
  const making = String(shotCardView(shotCards(state)[6], {}));
  assert.match(making, /class="mk-ot">Making 62%<\/span><span class="mk-od">about 1 min<\/span>/);
  assert.match(making, /width="62%"/);
  assert.match(making, /role="progressbar"[^>]*aria-valuenow="62"/);
});

test('paused shows "Waiting" and its reason on the solid paper chip over the dimmed frame; no progress bar, no Try again', () => {
  const state = make((m) => { Object.assign(m.shots.find((s) => s.lineId === 'l7'), { state: 'paused', progress: null, position: null, ahead: [] }); return m; });
  const card = String(shotCardView(shotCards(state)[6], {}));
  assert.match(card, /k-paused/);
  assert.match(card, /<span class="mk-ov q"><span class="mk-sc"><span class="mk-ot">Waiting<\/span><span class="mk-od">Waits for the second drive or free space on the main drive\.<\/span><\/span><\/span>/);
  assert.doesNotMatch(card, /role="progressbar"/);
  assert.doesNotMatch(card, /data-retry=/);
});

test('failed shows the reason, a visible Fix line and Try again', () => {
  const state = make((m) => { Object.assign(m.shots[1], { state: 'failed', error: { message: 'The 3D engine stopped.', fix: 'Free some memory, then try again.' } }); return m; });
  const card = String(shotCardView(shotCards(state)[1], {}));
  const t = textOf(card);
  assert.ok(t.includes('Could not make this shot'));
  assert.ok(t.includes('The 3D engine stopped.'));
  assert.ok(t.includes('Fix: Free some memory, then try again.'));
  assert.match(card, /data-retry="l2"/);
});

test('not made yet: the sample frame and a ribbon, never a ready look', () => {
  const state = make((m) => { m.shots = m.shots.filter((s) => s.lineId !== 'l3'); return m; });
  const card = String(shotCardView(shotCards(state)[2], {}));
  assert.ok(textOf(card).includes('Not made yet'));
  assert.match(card, /mk-rib/);
  assert.match(card, /src="\/v5\/looks\/scr.jpg"/);
});

test('waits and gone show their reason and Fix', () => {
  const state = make((m) => { m.shots = m.shots.filter((s) => s.lineId !== 'l6'); Object.assign(m.shots[1], { state: 'gone', error: { message: 'The file is not there.', fix: 'Plug in the D: drive.' } }); return m; });
  const cards = shotCards(state);
  const waits = textOf(String(shotCardView(cards[5], {})));
  assert.ok(waits.includes('Waits for Kaggle'));
  assert.ok(waits.includes('Fix: Try again after the hours reset on Monday'));
  const gone = textOf(String(shotCardView(cards[1], {})));
  assert.ok(gone.includes('Preview is gone'));
  assert.ok(gone.includes('Fix: Plug in the D: drive.'));
});

test('every unavailable tile shows its reason AND its Fix as visible text, and is disabled', () => {
  const state = make((m) => {
    m.availability['3d'] = { available: false, reason: 'The D: drive is not connected.', fix: 'Plug in the D: drive.', waits: 'drive' };
    m.availability.riso = { available: false, reason: 'Paper drawing is off in Settings.', fix: 'Turn it on in Settings, under Looks.', waits: 'setup' };
    return m;
  });
  const tiles = optionTiles(state, selectedLine(state, 'l4'));
  const markup = String(optionsView(tiles, {}));
  const off = tiles.filter((t) => t.available === false);
  assert.ok(off.length >= 3);
  for (const t of off) {
    const one = markup.split('<li').find((p) => p.includes(`data-look="${t.key}"`));
    assert.ok(one, t.key);
    assert.ok(textOf(one).includes(t.reason), `${t.key} reason`);
    assert.ok(textOf(one).includes(`Fix: ${t.fix}`), `${t.key} fix`);
    assert.match(one, /disabled/);
  }
  assert.doesNotMatch(markup, /\stitle=/, 'no hover-only help');
});

test('a look that cannot be made draws no time badge, but keeps its reason and Fix; a look that can be made keeps its badge', () => {
  const state = make((m) => {
    m.availability['3d'] = { available: false, reason: 'The D: drive is not connected.', fix: 'Plug in the D: drive.', waits: 'drive' };
    return m;
  });
  const tiles = optionTiles(state, selectedLine(state, 'l4'));
  const markup = String(optionsView(tiles, {}));
  const tileMarkup = (key) => markup.split('<li').find((p) => p.includes(`data-look="${key}"`));
  const off = tiles.filter((t) => t.available === false);
  const on = tiles.filter((t) => t.available === true);
  assert.ok(off.length >= 1 && on.length >= 1);
  for (const t of off) {
    const one = tileMarkup(t.key);
    assert.doesNotMatch(one, /mk-est/, `${t.key} no badge`);
    assert.ok(textOf(one).includes(t.reason), `${t.key} reason`);
    assert.ok(textOf(one).includes(`Fix: ${t.fix}`), `${t.key} fix`);
  }
  for (const t of on) assert.match(tileMarkup(t.key), /mk-est/, `${t.key} badge`);
});

test('tiles: In use badge, the time label, Paper drawing last with "Pick by hand"', () => {
  const state = make();
  const markup = String(optionsView(optionTiles(state, selectedLine(state, 'l4')), {}));
  assert.ok(textOf(markup).includes('In use'));
  const on = markup.split('<li').find((p) => p.includes('mk-opt on'));
  assert.match(on, /mk-tfr[^>]*>(?:(?!mk-nm).)*class="mk-use">In use</s, 'In use sits on the frame, not beside the name');
  assert.doesNotMatch(on, /mk-nm">(?:(?!<\/span><\/span>).)*mk-use/s);
  assert.ok(textOf(markup).includes('about 1 min'));
  const items = markup.split('class="mk-notready"')[0].split('<li').slice(1); // the looks he can use
  assert.match(items.at(-1), /data-look="riso"/);
  assert.ok(textOf(items.at(-1)).includes('Pick by hand'));
});

test('the selected shot panel: "Shot 4", its times, the line in quotes, the AI PICK reason', () => {
  const state = make();
  const t = textOf(String(detailView(state, selectedLine(state, 'l4'), {})));
  assert.ok(t.includes('Shot 4'));
  assert.ok(t.includes('0:15 – 0:21'));
  assert.ok(t.includes('“India mein free hai, bina subscription.”'));
  assert.ok(t.includes('AI pick'));
  assert.ok(t.includes('A short fact with a stamp reads fastest as a 3D card.'));
  const own = textOf(String(detailView(state, selectedLine(state, 'l5'), {})));
  assert.ok(own.includes('You chose this look'));
  assert.ok(!own.includes('AI pick'));
});

test('phone: write buttons are off with "Change this at the laptop"', () => {
  const state = make((m) => { m.canWrite = false; return m; });
  const markup = page(state);
  assert.ok(textOf(markup).includes('Change this at the laptop'));
  assert.match(markup, /data-act="remake"[^>]*disabled/);
  assert.match(markup, /data-mode="mix"[^>]*disabled/);
  assert.match(markup, /data-mode="one"[^>]*disabled/);
});

test('looks bar: every look with its frame and count; a look with 0 shots is dimmed; the mix note shows Undo', () => {
  const state = make();
  const bar = String(looksBarView(state, { note: { kind: 'mix', pickId: 'pck_fixture00000002', text: 'Mixed so no two shots look the same.', skipped: ['AI clip left out: the Kaggle hours for this week are used up.'] } }));
  assert.equal((bar.match(/class="mk-chip/g) ?? []).length, 6);
  assert.match(bar, /mk-chip dim[^"]*" data-count="text"/);
  assert.match(bar, /data-undo="pck_fixture00000002"/);
  assert.ok(textOf(bar).includes('AI pick'));
  assert.ok(textOf(bar).includes('AI clip left out'));
  const one = String(looksBarView(state, { note: { kind: 'one', pickId: 'pck_y', text: 'Every line now uses 3D.' } }));
  assert.ok(!textOf(one).includes('AI pick'), 'One look is his choice: no AI tag');
  assert.match(one, /data-undo="pck_y"/);
});

test('looks bar: One look for all opens a short list, Paper drawing last, unavailable ones off with their reason', () => {
  const bar = String(looksBarView(make(), { oneOpen: true }));
  const items = bar.split('data-one=').slice(1);
  assert.equal(items.length, 6);
  assert.match(items.at(-2), /^"riso"/, 'last of the looks he can use; AI clip waits under them');
  const clip = items.find((p) => p.startsWith('"clip"'));
  assert.match(clip, /disabled/);
  assert.ok(textOf(clip).includes('The Kaggle hours for this week are used up.'));
});

test('voice: the waveform with a mark at each shot start, and the three statuses', () => {
  const ok = String(voiceView(make(), { peaks: FIX.waveform.peaks, selected: 'l4' }));
  assert.equal((ok.match(/class="mk-cut"/g) ?? []).length, 7, 'a mark between each pair of shots');
  assert.match(ok, /class="mk-span"/);
  assert.ok(textOf(ok).includes('All 8 lines match the voice'));
  const plain = (markup) => textOf(markup.replace(/<\/?a[^>]*>/g, '')); // a link inside a sentence adds no space
  const bad = plain(String(voiceView(make((m) => { m.voice.matches = false; return m; }), {})));
  assert.ok(bad.includes('The voice does not match the script: make the voice again'));
  assert.ok(bad.includes('Fix: Make it again here, so it says the new words. Make the voice again'));
  const noneMarkup = String(voiceView(make((m) => { m.voice = null; return m; }), {}));
  const none = plain(noneMarkup);
  assert.ok(none.includes('Voice not made yet'));
  assert.ok(none.includes('Fix: Make it here. Until then the times are a guess. Make the voice'));
  // the voice is made on this page: its button opens the AI voice panel (test/v5-make-stopped.test.js), nothing sends him to the older app
  assert.match(noneMarkup, /<button type="button" class="btn sm" data-start="aivoice">/);
  assert.doesNotMatch(none + bad, /video page|older app/);
});

test('board: the timeline strip has a segment per shot and a playhead', () => {
  const markup = String(boardView(make(), { selected: 'l4' }));
  assert.equal((markup.match(/data-seg="/g) ?? []).length, 8);
  assert.match(markup, /id="mk-ph"/);
});

test('states: loading, an error with Retry and a Fix, recording-first, no script, the bands', () => {
  assert.match(String(loadingView()), /aria-busy="true"|role="status"/);
  const err = textOf(String(errorView('The server said no.')));
  assert.ok(err.includes('The server said no.'));
  assert.ok(err.includes('Try again'));
  assert.ok(err.includes('Fix:'));
  const rec = String(stateView(make((m) => { m.state = 'recording'; return m; })));
  assert.ok(textOf(rec).includes('This video starts from your recording'));
  assert.match(rec, /href="#\/edit\/cnt_makefixture01"/);
  const none = String(stateView(make((m) => { m.state = 'no_script'; return m; })));
  assert.match(none, /href="#\/script\/cnt_makefixture01"/);
  const bands = textOf(String(bandsView(make((m) => m, { preflight: { checks: [{ id: 'disk', level: 'block', message: 'Only 1.1 GB free on C:.', fix: 'Free space on C:.' }] } }), {})));
  assert.ok(bands.includes('The main drive is almost full. Making videos waits.'));
  assert.ok(bands.includes('Free space on C:.'));
  const pc = textOf(String(bandsView(make((m) => m, { preflight: null }), {})));
  assert.ok(pc.includes('Could not check this PC'));
});

test('play: the preview says it is not the final video, shows the shot and the clock', () => {
  const markup = String(playView(make(), { index: 3, t: 16, playing: true }));
  const t = textOf(markup);
  assert.ok(t.includes('Preview of the shots, not the final video'));
  assert.ok(t.includes('Shot 4 of 8'));
  assert.ok(t.includes('0:16'));
  assert.match(markup, /src="\/v5\/looks\/d3b.jpg"/);
  assert.match(markup, /role="dialog"/);
});
