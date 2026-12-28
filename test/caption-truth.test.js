// A caption he corrects is the script's own sentence once he saves, everywhere it stands, and the pair is kept for his next
// recording; a text of his own, a hidden and a moved caption stay captions. Made-up words only.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion } from '../src/content/store.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { forScreen } from '../src/content/caption-anchor-context.js';
import { finished } from '../src/content/heard-words.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { learnWords, putBack, removePair, saidFine, keepFine, twoWays, wordPairs } from '../src/content/word-fixes.js';
import { asWritten, correctionsIn, runsOf, spelledAs, swappedIn } from '../src/edit/respelled.js';
import { correctionOf, withCorrections } from '../src/content/caption-truth.js';
import { keptTakeWords } from '../src/content/caption-words.js';
import { savedTranscript } from '../src/media/transcript.js';
import { parseJson } from '../src/core/util.js';
import { DOWN_40 } from '../src/db/migrations-down.js';
import { addTake } from './first-edit-db-helpers.js';
import { take } from './first-edit-helpers.js';
import { recordingVideo } from './heard-words-helpers.js';
import { morePlaces } from '../public/v5/features/edit/words.model.js';

const OPENS = 'nimbora app aaj bahut kaam aata hai';
const SAYS = ['maine kal nimbora se poora bill banaya', 'grahak ko paisa wapas turant milta hai', 'dukaan ka hisaab ab seedha hai', 'agle hafte phir milenge dosto'];
const wordsAt = (texts) => texts.split(' ').map((text, i) => ({ text, start: i / 2, end: i / 2 + 0.4 }));

const video = (sentences = [OPENS, ...SAYS], title) => recordingVideo(sentences, { title });
const pairsOf = (db) => wordPairs(db).map((p) => [p.heard, p.right]);

test('where two texts differ, and which differences are only the right spelling', () => {
  assert.deepEqual(runsOf('a b c d'.split(' '), 'a x d'.split(' ')), [{ from: 1, to: 3, at: 1, end: 2 }]);
  const fixes = (a, b, opts) => correctionsIn(a.split(' '), b.split(' '), opts)?.map((r) => [r.heard, r.right]) ?? null;
  assert.deepEqual(fixes('ye nimbora hai', 'ye Nimbura hai'), [['nimbora', 'Nimbura']]);
  assert.deepEqual(fixes('ye nimbora hai', 'Ye nimbora hai!'), [], 'marks and capitals alone');
  assert.deepEqual(fixes('ghar phila delfia mein', 'ghar Philadelphia mein'), [['phila delfia', 'Philadelphia']]);
  assert.deepEqual(fixes('ye versionthree hai', 'ye version three hai'), [], 'the same letters');
  assert.equal(fixes('ye nimbora hai', 'ye sabse accha hai'), null, 'a text of his own');
  assert.equal(fixes('ye nimbora hai', 'ye nimbora'), null, 'a word taken away');
  assert.equal(fixes('kul 150 rupaye', 'kul 15 rupaye'), null, 'another number');
  assert.equal(correctionsIn(['kul', '15,', 'gaadi'], ['kul', '15', 'dollar']), null, 'the same number of something else');
  assert.deepEqual(fixes('kul 1 ,500 rupaye', 'kul 1,500 rupaye'), [], 'the same number');
  assert.equal(fixes('ye nahi hai', 'ye naya hai'), null, 'a "no" never goes by its sound');
  assert.deepEqual(fixes('isko xyz bola', 'isko Claude bola', { isName: (t) => t === 'Claude' }), [['xyz', 'Claude']]);
});

test('a correction he saves is in the plan, the narration, the hook and the card, and the caption entry goes', () => {
  const v = video();
  v.say('nimbora app', 'Nimbura app aaj bahut kaam aata hai.');
  assert.deepEqual(v.screen().filter((r) => r.fix).map((r) => r.text), ['Nimbura app aaj bahut kaam aata hai.']);
  const at = v.pkg().takePlan.lines[0];
  const saved = v.save();
  assert.equal(saved.takePlan.lines[0].text, 'Nimbura app aaj bahut kaam aata hai.');
  assert.deepEqual([saved.takePlan.lines[0].start, saved.takePlan.lines[0].end], [at.start, at.end], 'the voice is where it was');
  assert.ok(saved.scenes[0].narration.startsWith('Nimbura app aaj'), saved.scenes[0].narration);
  assert.ok(saved.hooks.every((h) => h.text === 'Nimbura app aaj bahut kaam aata hai.'));
  assert.equal(saved.editSettings?.captions?.lines, undefined);
  assert.deepEqual(pairsOf(v.db), [['nimbora', 'Nimbura']]);
  assert.ok(saved.scenes.some((s) => s.narration.includes('nimbora se')), 'the same word elsewhere waits for his own press');
});

test('a card and a title made from the sentence get the right word, a text of his own does not', () => {
  const v = video();
  const line = v.line('kal nimbora');
  const { words } = savedTranscript(v.db.get('SELECT * FROM assets WHERE id = ?', v.takeId));
  const first = words.findIndex((w) => w.start >= line.start - 0.001);
  v.send({ type: 'insert.set', takeId: v.takeId, fromWord: first + 1, toWord: first + 5, look: 'text', text: 'KAL NIMBORA SE' });
  v.say('kal nimbora', 'maine kal Nimbura se poora bill banaya.');
  const saved = v.save();
  assert.equal(saved.editSettings.inserts[0].text, 'KAL NIMBURA SE');
  const scene = saved.scenes.find((s) => s.id === line.sceneId);
  assert.ok(!scene.visual.headline.includes('nimbora'), scene.visual.headline);
});

test('a text of his own, a hidden caption and a move stay captions; a corrected sentence keeps its move', () => {
  const v = video();
  v.say('grahak ko', 'Paisa turant wapas!');
  v.send({ type: 'caption.line', lineId: v.line('dukaan ka').id, hide: true });
  v.say('kal nimbora', 'maine kal Nimbura se poora bill banaya.', { shift: -2 });
  const id = v.line('kal nimbora').id;
  const saved = v.save();
  const entries = saved.editSettings.captions.lines;
  assert.deepEqual(entries.map((e) => [e.text ?? null, e.hide ?? null, e.shift ?? null]).sort(), [['Paisa turant wapas!', null, null], [null, true, null], [null, null, -2]].sort());
  assert.equal(entries.find((e) => e.shift).was, 'maine kal Nimbura se poora bill banaya.');
  assert.equal(entries.find((e) => e.shift).lineId, id);
  assert.ok(saved.takePlan.lines.some((l) => l.text === 'grahak ko paisa wapas turant milta hai.'));
});

test('nothing is learned before he saves, nor from a common word', () => {
  const v = video();
  v.say('nimbora app', 'Nimbura app aaj bahut kaam aata hai.');
  assert.deepEqual(pairsOf(v.db), []);
  v.undo();
  v.say('dukaan ka', 'dukan ka hisaab ab seedha hai.');
  const saved = v.save();
  assert.ok(saved.takePlan.lines.some((l) => l.text.startsWith('dukan ka')));
  assert.deepEqual(pairsOf(v.db), []);
});

test('a word cut out of the sentence stays in the script, and the correction beside it is taken', () => {
  const v = video();
  const { words } = savedTranscript(v.db.get('SELECT * FROM assets WHERE id = ?', v.takeId));
  const poora = words.findIndex((w) => w.text === 'poora');
  v.send({ type: 'words.cut', takeId: v.takeId, ranges: [{ firstWord: poora, lastWord: poora }], cut: true });
  v.say('kal nimbora', 'maine kal Nimbura se bill banaya.');
  const saved = v.save();
  assert.ok(saved.takePlan.lines.some((l) => l.text === 'maine kal Nimbura se poora bill banaya.'));
  assert.equal(saved.editSettings?.captions?.lines, undefined);
  assert.equal(v.screen().find((r) => r.text.includes('Nimbura')).text, 'maine kal Nimbura se bill banaya.');
});

test('"nahi" that he heard as "ne" is corrected in the script and never taught', () => {
  const v = video([...SAYS, 'app nahi police ko tips di thi']);
  v.say('app nahi', 'app ne police ko tips di thi.');
  assert.ok(v.save().takePlan.lines.some((l) => l.text === 'app ne police ko tips di thi.'));
  assert.deepEqual(pairsOf(v.db), []);
});

test('the voice is joined from the same words after a correction, also of the last word and of a sentence of one word', async () => {
  const v = video([...SAYS, 'sabse pehle dekho qwertal', 'zimbolu']);
  const rows = Object.fromEntries(v.db.all("SELECT * FROM assets WHERE kind = 'take_video'").map((a) => [a.id, { ...a, meta: parseJson(a.meta_json, {}) }]));
  const levels = new Float64Array(6000).fill(-20);
  const join = (pkg) => planStoryJoin({ db: v.db, settings: v.settings, pkg, takeRows: rows, transcriptOf: (t) => savedTranscript(t), levelsOf: async () => levels, shiftOf: async () => 0 });
  const before = await join(currentVersion(v.db, v.contentId).package);
  v.say('qwertal', 'sabse pehle dekho Kohinoor.');
  v.say('zimbolu', 'Samosa.');
  const saved = v.save();
  assert.ok(saved.takePlan.lines.some((l) => l.text === 'Samosa.'));
  const after = await join(saved);
  const spans = ({ story }) => story.lines.map((l) => [l.id, l.status, l.start, l.end]);
  assert.deepEqual(spans(after), spans(before));
  assert.deepEqual(after.story.pieces.map((p) => [p.start, p.end, p.cutouts.length]), before.story.pieces.map((p) => [p.start, p.end, p.cutouts.length]));
});

test('his pair is used for the next recording; two answers are asked, not guessed; removed is forgotten', () => {
  const v = video();
  const hear = () => finished(v.db, { content_id: v.contentId }, { method: 'asr', words: wordsAt('ye nimbora hai') }, null).transcript.words.map((w) => w.text).join(' ');
  learnWords(v.db, v.contentId, { pairs: [{ heard: 'nimbora', right: 'Nimbura' }, { heard: 'nimbora', right: 'Nimbura' }] });
  assert.equal(hear(), 'ye Nimbura hai');
  learnWords(v.db, v.contentId, { pairs: [{ heard: 'Nimbora,', right: 'Nimbooda' }] });
  assert.equal(hear(), 'ye nimbora hai');
  assert.deepEqual([...twoWays(wordPairs(v.db))], [['nimbora', ['Nimbura', 'Nimbooda']]]);
  removePair(v.db, wordPairs(v.db)[1].id);
  assert.equal(hear(), 'ye Nimbura hai');
  assert.throws(() => removePair(v.db, 'wfx_none'), /not found/i);
  learnWords(v.db, v.contentId, { again: [{ from: 'Nimbura', right: 'NimBoora' }] });
  assert.deepEqual(pairsOf(v.db), [['nimbora', 'NimBoora']], 'his own correction corrected takes its place');
});

test('a number that gets a unit is not the same number, and a bare number teaches nothing', () => {
  for (const [said, now] of [['kul 20 rupaye', 'kul 20k rupaye'], ['kul 50 ka plan', 'kul 50GB ka plan'], ['wo 12 tarikh thi', 'wo 12th tarikh thi']]) assert.equal(correctionsIn(said.split(' '), now.split(' ')), null, now);
  const v = video();
  learnWords(v.db, v.contentId, { pairs: [{ heard: '20', right: '20k' }, { heard: '4 5', right: '4.5' }] });
  assert.deepEqual(pairsOf(v.db), []);
});

test('one word in more than twelve sentences is changed in all of them with one press and one Undo', () => {
  const things = 'kaam bill paisa grahak hisaab phone app time market video awaaz kamra darwaza khidki kitaab'.split(' ');
  const v = video(things.map((x) => `nimbora se ${x} bahut aasan hai`));
  v.say(things[0], 'Nimbura se kaam bahut aasan hai.');
  const { n, commands } = morePlaces({ lines: v.screen() }, v.line(things[0]).id);
  assert.equal(n, 14);
  v.all(commands);
  const right = () => v.screen().filter((r) => /Nimbura/.test(r.text)).length;
  assert.equal(right(), 15);
  v.undo();
  assert.equal(right(), 1, 'one Undo');
  assert.throws(() => v.all(Array.from({ length: 201 }, () => commands[0])), /between 1 and 200/);
  assert.throws(() => v.all([...commands.slice(0, 12), { type: 'style.set', cardStyle: 'neo' }]), /between 1 and 12/, 'only captions may be so many');
});

test('another name in place of his corrected one does not change what he taught', () => {
  const v = recordingVideo([OPENS, ...SAYS], { title: 'Nimbura and Zentari' });
  v.say('nimbora app', 'Nimbura app aaj bahut kaam aata hai.');
  v.save();
  v.db.run('DELETE FROM jobs');
  v.say('Nimbura app', 'Zentari app aaj bahut kaam aata hai.');
  v.save();
  assert.deepEqual(pairsOf(v.db), [['nimbora', 'Nimbura']]);
});

test('a caption he corrected before this release is not touched by a save of something else', () => {
  const v = video();
  v.say('nimbora app', 'Nimbura app aaj bahut kaam aata hai.');
  const [old, words] = [v.pkg(), keptTakeWords(v.db, v.pkg())];
  assert.equal(withCorrections(old, words, old).package, old);
  assert.deepEqual(withCorrections(old, words, old).pairs, []);
  const { editSettings: _none, ...before } = old;
  assert.equal(withCorrections(old, words, before).pairs.length, 1, 'a new one is taken');
});

test('a word of the app he puts back stays as heard in this video, also when it is heard again', () => {
  const v = video();
  const words = finished(v.db, { content_id: v.contentId }, { method: 'asr', words: wordsAt('wo ab tk nahi aaya') }, null).transcript.words;
  assert.equal(words[2].text, 'tak');
  assert.notEqual(correctionOf('wo ab tak nahi aaya', 'wo ab tk nahi aaya', { words }), null);
  learnWords(v.db, v.contentId, { back: ['tk'] });
  assert.deepEqual(putBack(v.db, v.contentId), ['tk']);
  assert.equal(finished(v.db, { content_id: v.contentId }, { method: 'asr', words: wordsAt('wo ab tk nahi aaya') }, null).transcript.words[2].text, 'tk');
  keepFine(v.db, v.contentId, 'zimbolu');
  assert.deepEqual([...saidFine(v.db, v.contentId)], ['zimbolu']);
  assert.deepEqual([...saidFine(v.db, 'another')], []);
});

test('heard words are read as the sentence is written; another number and a "no" that comes or goes are not', () => {
  const read = (heard, text) => asWritten(wordsAt(heard), text).map((w) => w.text).join(' ');
  assert.equal(read('dekho qwertal abhi', 'Dekho Kohinoor abhi.'), 'dekho Kohinoor abhi');
  assert.equal(read('app nahi bola', 'app ne bola'), 'app ne bola');
  assert.equal(read('ye free nahi hai', 'ye free bhi hai'), 'ye free nahi hai');
  assert.equal(read('kul 500 log', 'kul 900 log'), 'kul 500 log');
  const joined = asWritten(wordsAt('ab phila de phia mein'), 'ab Philadelphia mein');
  assert.deepEqual(joined.map((w) => [w.text, w.start, w.end])[1], ['Philadelphia', 0.5, 1.9]);
  const same = take('x', ['ye wahi hai']).words;
  assert.equal(asWritten(same, 'ye wahi hai.'), same);
});

test('the table of his words comes and goes with its down step', () => {
  const db = freshDb('word-fixes');
  assert.equal(wordPairs(db).length, 0);
  db.raw.exec(DOWN_40);
  db.raw.exec(DOWN_40);
  assert.throws(() => wordPairs(db), /no such table/);
});

test('the screen shows his words spelled right, and knows where else the same words stand', () => {
  assert.deepEqual(spelledAs(['Ye', 'nimbora', 'ab', 'phila', 'delfia', 'mein', 'chatbot'], ['ye', 'Nimbura,', 'ab', 'Philadelphia', 'mein', 'ChatBot']), { words: [[1, 'nimbora', 'Nimbura,'], [6, 'chatbot', 'ChatBot']], joined: ['Philadelphia'] });
  assert.deepEqual(swappedIn('nimbora, aur "nimbora" bhi', 'nimbora', 'Nimbura'), { text: 'Nimbura, aur "Nimbura" bhi', places: 2 });
  const v = video([OPENS, SAYS[0], SAYS[1], 'nimbora sabse aasan app hai', SAYS[2]]);
  assert.ok(v.screen().every((r) => !r.fix && !r.more && !r.spelled), 'nothing before he corrects');
  v.say('nimbora app', 'Nimbura app aaj bahut kaam aata hai.');
  const row = v.screen().find((r) => r.fix);
  assert.deepEqual(row.fix, [{ heard: 'nimbora', right: 'Nimbura' }]);
  assert.deepEqual(row.spelled, [[0, 'nimbora', 'Nimbura']]);
  assert.deepEqual(row.more.map((m) => m.places), [1, 1]);
  assert.match(row.more[0].text, /Nimbura se poora bill/);
  v.send({ type: 'caption.line', lineId: row.more[0].lineId, text: row.more[0].text });
  assert.equal(v.screen().find((r) => r.id === row.id).more.length, 1, 'one place is left');
  v.save();
  const saved = v.screen();
  assert.ok(saved.every((r) => !r.fix && !r.more), 'the script says it now');
  assert.deepEqual(saved.filter((r) => r.spelled).map((r) => r.spelled[0].slice(1)), [['nimbora', 'Nimbura'], ['nimbora', 'Nimbura']], 'and his words still show it');
});

test('a common word he corrects is not looked for elsewhere, and his own text is left alone', () => {
  const v = video([OPENS, 'nimbora se maine kal bill banaya', 'nimbora ke saath kaam aasan hai', SAYS[1]]);
  v.say('ke saath', 'ye nimbora wali baat main baad mein bataunga.');
  v.say('nimbora app', 'Nimbura app aaj bahut kaam aata hai.');
  assert.equal(v.screen().find((r) => r.fix).more.length, 1);
});
