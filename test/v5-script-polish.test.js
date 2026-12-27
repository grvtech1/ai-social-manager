// Polish round, the Script screen: the pick says why it is the pick though it has the fewest checks, a sentence that is true for
// the lines stands once above them, and there is one black button.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { hookCards } from '../public/v5/features/script/hooks.model.js';
import { hooksView } from '../public/v5/features/script/hooks.view.js';
import { linesView } from '../public/v5/features/script/lines.view.js';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = (over = {}) => fromLooks({ ...DATA, ...over });
const FACE = 'You say this to the camera.';
const NO_FACE = 'This video has no face, so a card shows this line.';
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const times = (text, needle) => text.split(needle).length - 1;

/** The 2 other hooks have no line that answers them; the one in use has. */
const onlyOneAnswered = () => DATA.hooks.map((h, i) => ({ ...h, chosen: i === 0, supported: i === 0, why: i === 0 ? undefined : 'no_answer', answer: i === 0 ? 'Line two answers it.' : '' }));
const faceLines = (over = () => ({})) => DATA.lines.map((l, i) => ({ ...l, look: 'face', source: 'ai', reason: FACE, ...over(l, i) }));

test('a face script with nothing recorded: Next: Record is the black button, the other ways are beside it', () => {
  const out = String(scriptView(state({ madeAs: 'face', recordNext: true, canWrite: true }), {}, { id: 'c' }));
  assert.match(out, /<a class="btn k" href="#\/record\/c">Next: Record<svg/);
  assert.match(out, /<button type="button" class="link" data-act="next">Other ways to make it<\/button>/, 'quiet beside the black one');
  assert.equal(times(out, 'href="#/record/c"'), 1, 'one way to the recorder, not two');
  assert.doesNotMatch(out, /Next: Make/);
  const phone = String(scriptView(state({ madeAs: 'face', recordNext: true, canWrite: false }), {}, { id: 'c' }));
  assert.match(phone, /<a class="btn" href="#\/make\/c">See it in Make<\/a>/, 'the phone can look at Make; no grey button that cannot be pressed');
  assert.doesNotMatch(phone, /data-act="next"/);
  const other = String(scriptView(state({ madeAs: 'face', recordNext: false, canWrite: true }), {}, { id: 'c' }));
  assert.match(other, /<button type="button" class="btn k" data-act="next">Next: Make/);
  assert.match(other, /<a class="link" href="#\/record\/c">Record it yourself<\/a>/, 'two ways do not compete: one button, one line of text');
});

test('the hook in use says the script answers it, when no line answers another one', () => {
  const s = state({ hooks: onlyOneAnswered() });
  assert.deepEqual(hookCards(s).map((c) => c.answersIt), [true, false, false]);
  const out = textOf(hooksView(s, {}));
  assert.equal(times(out, 'Your script answers this one'), 1);
  assert.ok(out.includes('Line two answers it.'), 'the line that answers is still shown');
});

test('when every hook is answered there is nothing to explain', () => {
  const hooks = DATA.hooks.map((h) => ({ ...h, supported: true }));
  assert.deepEqual(hookCards(state({ hooks })).map((c) => c.answersIt), [false, false, false]);
});

test('the card in use does not repeat the reason the AI pick note already says', () => {
  const reason = DATA.hookPick?.reason ?? state().hookPick.reason;
  const hooks = DATA.hooks.map((h, i) => ({ ...h, chosen: i === 0, rationale: i === 0 ? reason : h.rationale }));
  const out = textOf(hooksView(state({ hooks }), {}));
  assert.equal(times(out, textOf(reason).trim()), 1, out);
});

test('a hook over the hook time says what that means', () => {
  assert.equal(STRINGS.script.hooks.overTime, 'Too long for the first 3 seconds');
});

test('the face sentence stands once above the lines, not under each of them', () => {
  const out = textOf(linesView(state({ lines: faceLines() }), {}));
  assert.equal(times(out, 'You say every line to the camera.'), 1);
  assert.equal(times(out, FACE), 0);
});

test('a line that differs keeps its own sentence, and the one above then names the lines it is about', () => {
  const lines = faceLines((l, i) => (i === 2 ? { look: 'screen', reason: 'The screen shows the site.' } : {}));
  const out = textOf(linesView(state({ lines }), {}));
  assert.equal(times(out, 'You say the lines marked Your face to the camera.'), 1);
  assert.equal(times(out, 'The screen shows the site.'), 1);
  assert.equal(times(out, FACE), 0);
});

test('a video with no face says it once, the same way', () => {
  const lines = faceLines(() => ({ look: 'text', reason: NO_FACE }));
  const out = textOf(linesView(state({ lines }), {}));
  assert.equal(times(out, 'This video has no face, so a card shows every line.'), 1);
  assert.equal(times(out, NO_FACE), 0);
});

test('a sentence only one line has stays under that line', () => {
  const lines = faceLines((l, i) => (i === 0 ? {} : { source: 'owner', reason: '' }));
  const out = textOf(linesView(state({ lines }), {}));
  assert.equal(times(out, FACE), 1);
  assert.doesNotMatch(out, /You say every line|marked Your face/);
});

test('the words matched against are the server\'s own', () => {
  const server = fs.readFileSync(new URL('../src/looks/from-storyboard.js', import.meta.url), 'utf8');
  for (const s of STRINGS.script.shared) assert.ok(server.includes(`'${s.said}'`), s.said);
});

test('the panel heading does not say again that the AI picks the looks', () => {
  const out = textOf(scriptView(state(), {}, { id: 'cnt_madeup1' }));
  assert.doesNotMatch(out, /The AI picks a look for each line/);
  assert.ok(out.includes(STRINGS.script.timesNote));
});
