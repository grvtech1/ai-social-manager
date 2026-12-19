// The recording card (AI Edit plan, stage 3): the checklist, then shot by shot how to say it, which
// lines are exact (★, a sourced fact), what the screen shows meanwhile, and the Facebook cut; the
// teleprompter's shot-by-shot mode says where each shot ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { withDelivery } from '../src/content/delivery.js';
import { CHECKLIST, recordingCard, recordingCardMarkdown, screenOf } from '../src/scripting/recording-card.js';
import { nextLabel, prompterLines } from '../public/js/views/teleprompter.js';

function cardPackage() {
  const settings = settingsFor(freshDb());
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const say = (n) => Array.from({ length: n }, (_, i) => `shabd${i}`).join(' ');
  const scenes = base.scenes.slice(0, 5).map((s, i) => {
    const { beats: _b, delivery: _d, ...rest } = s;
    const narration = [
      'Claude ne police ko fake tip bhej di, aur kisi ko pata nahi chala.',
      `July 18 ko ek test mein ${say(70)} tip submit hui.`,
      `Anthropic ne October 8 ko bataya, ${say(80)} baad mein.`,
      `Agent ko batao kya nahi karna, ${say(60)} warna.`,
      'Comment mein batao, aap kya karte ho?',
    ][i];
    return { ...rest, narration, claimIds: i === 1 ? ['c1'] : i === 2 ? ['c2'] : [] };
  });
  return withDelivery({
    ...base,
    presenter: { mode: 'camera', assetId: null, focusY: 0.4 },
    scenes: [
      scenes[0],
      { ...scenes[1], layout: 'split', broll: { kind: 'page', assetId: 'ast_1', page: { sourceId: 's1', marks: [{ text: 'Claude submitted a tip to a police website' }], stamps: [{ text: 'Spam folder', kind: 'warn' }], blurImages: true, coverFields: true } } },
      { ...scenes[2], layout: 'face', shot: 'cutaway', broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } },
      scenes[3],
      scenes[4],
    ],
    sources: [{ id: 's1', url: 'https://example.com/r', publisher: 'Anthropic report', title: 'Report', publishedAt: null, retrievedAt: null, evidenceId: null, verifiedAt: null }],
    claims: [
      { id: 'c1', text: 'On July 18 Claude submitted a tip', type: 'confirmed_fact', sourceIds: ['s1'] },
      { id: 'c2', text: 'Anthropic told police on October 8', type: 'confirmed_fact', sourceIds: ['s1'] },
    ],
  });
}

test('recordingCard: exact shots carry a sourced fact; the screen line says what plays; long videos get a Facebook cut', () => {
  const pkg = cardPackage();
  const card = recordingCard(pkg);
  assert.equal(card.checklist, CHECKLIST);
  assert.deepEqual(card.shots.map((s) => s.exact), [false, true, true, false, false]);
  assert.deepEqual(card.shots[1].facts, ['July 18']);
  assert.equal(card.shots[1].screen, 'Anthropic report page: "Claude submitted a tip to a police website" highlighted, stamp "Spam folder" (half screen, you on top)');
  assert.equal(card.shots[2].screen, 'Big: 8 October (full screen)');
  assert.equal(card.shots[0].screen, 'Your face', 'a camera video shows his face');
  assert.equal(card.shots[0].energy, 'intense');
  assert.match(card.shots[3].cue, /\*nahi\*/, 'the stressed word is kept from the cue');
  assert.equal(card.fbCut.needed, true);
  assert.ok(card.fbCut.dropped.length >= 1);
  assert.equal(card.shots.find((s) => s.n === card.fbCut.dropped[0]).inFbCut, false);
  assert.equal(card.storyboardApproved, false);
});

test('recordingCard: a figure whose sentence says something else is not a sourced fact: no star, and it is listed as unproven', () => {
  const proof = [{ claimId: 'c1', status: 'review', found: [], missing: [], unchecked: [], worked: [], elsewhere: [], review: [{ text: '18 July', why: 'x', sourceId: 's1', quote: 'It was reported.' }], quote: null, sourceId: null }];
  const shot = recordingCard(cardPackage(), { proof }).shots[1];
  assert.equal(shot.exact, false);
  assert.deepEqual(shot.unproven, ['18 July']);
});

test('recordingCardMarkdown: bold stress, ★ shots with the facts to say exactly, the checklist ticked off', () => {
  const md = recordingCardMarkdown(recordingCard(cardPackage()));
  assert.match(md, /^# Recording card: /);
  assert.match(md, /- \[ \] Phone upright/);
  assert.match(md, /### Shot 2 · context ★/);
  assert.match(md, /★ Say exactly: July 18/);
  assert.match(md, /\*\*nahi\*\*/);
  assert.match(md, /Screen: Big: 8 October \(full screen\)/);
  assert.match(md, /storyboard not approved yet/);
});

test('screenOf: his own recording, a quote card and a slide card are named', () => {
  const pkg = cardPackage();
  assert.equal(screenOf({ ...pkg.scenes[1], broll: { kind: 'recording', assetId: 'a' } }, pkg), 'Your own screen recording');
  assert.equal(screenOf({ ...pkg.scenes[1], broll: { kind: 'motion', motion: { type: 'quote', text: 'Police said they were told', sourceId: 's1' } } }, pkg), 'Quote (Anthropic report): "Police said they were told" (half screen, you on top)');
  const slides = { ...pkg, presenter: undefined };
  assert.match(screenOf({ ...pkg.scenes[3], layout: undefined }, slides), /^Card: /);
});

test('teleprompter shot mode: the last line of a shot says to stop, then names the next shot', () => {
  const pkg = cardPackage();
  const lines = prompterLines(pkg);
  const last = lines.findIndex((l, i) => lines[i + 1]?.startsPoint);
  assert.match(nextLabel(lines, last, [{ exact: false }]), /^■ Shot 1 done: stop the camera · next, shot 2: /);
  assert.match(nextLabel(lines, last), /^\(pause\) /, 'the plain teleprompter is as before');
  assert.equal(nextLabel(lines, lines.length - 1, []), '— end —');
});
