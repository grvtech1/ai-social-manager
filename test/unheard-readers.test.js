// What nobody understood is one marked entry in a take's words (src/edit/unheard.js). Who reads those words on the server and
// what each does with it, where that is not tested beside its own code. Made-up sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { aiFirstPass } from '../src/content/ai-edit-batch.js';
import { captionLinesFor, withCaptions } from '../src/content/caption-lines.js';
import { editorTakeWords } from '../src/content/edit-drafts.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { withDelivery } from '../src/content/delivery.js';
import { packageFromTakes, placeholderPackage } from '../src/content/recording-package.js';
import { createRecording, meaningForRecording } from '../src/content/recording-start.js';
import { onScreenWords } from '../src/edit/captions.js';
import { RULES } from '../src/edit/cut.js';
import { markUnsaid } from '../src/edit/cut-captions.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { addTake } from './first-edit-db-helpers.js';
import { missed, take } from './first-edit-helpers.js';

const [HELLO, BILL, CARE, END] = ['aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai', 'printer subah saaf karna zaroori', 'agle hafte phir milenge dosto'];
const settings = settingsFor(freshDb());

/** The project of one take's first edit, with every entry kept by him. */
function kept(sentences) {
  const t = take('a', sentences);
  const pkg = packageFromTakes(placeholderPackage({ title: 'My recording', language: 'hinglish', settings }), { takes: [t], edit: firstEdit({ takes: [t] }) });
  const lineIds = pkg.takePlan.marks.map((m) => m.lineId);
  return { words: t.words, lineIds, project: applyEditorCommand(createEditProject(withDelivery(pkg)), { type: 'lines.decision', lineIds, decision: null }).project };
}

test('the free AI is asked about what was heard, nothing else', async () => {
  const db = freshDb();
  const all = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId } = createRecording(db, all, { title: 'One minute', language: 'hinglish' });
  addTake(db, contentId, [HELLO, missed(14), BILL]);
  addTake(db, contentId, [missed(2), BILL, CARE, END]);
  let given;
  await meaningForRecording({ db, secrets: {}, settings: all, contentId, ask: async (args) => { given = args; return null; } });
  assert.deepEqual(given.lines.map((l) => l.text), [HELLO, BILL, BILL, CARE, END].map((s) => `${s}.`));
  assert.deepEqual(given.groups, [[1, 2]], 'the places are those of the lines it gets');
});

test('the first pass and the clean up never cut it, and put no card on it', () => {
  const { project, words } = kept([HELLO, BILL, missed(3), missed(3), CARE]);
  const at = words.findIndex((w) => w.unheard);
  const proposals = [{ move: 'checklist', anchor: { wordIdx: at }, duration: 2, params: { items: ['bill', 'printer', 'safai'] } }];
  const { commands } = aiFirstPass({ takeId: 'a', words, lines: project.package.takePlan.lines, proposals, rules: RULES.face });
  assert.deepEqual(commands, [], 'two such lines after one another are no sentence said twice');
});

test('kept it has no caption; what he types there is shown while it plays', () => {
  const { project, words, lineIds: [lineId] } = kept([HELLO, missed(14), BILL, CARE]);
  const rowOf = (p) => captionLinesFor(p.package, { a: words }).lines.find((l) => l.id === lineId);
  assert.deepEqual([rowOf(project).text, rowOf(project).said], ['', '']);
  const typed = applyEditorCommand(project, { type: 'caption.line', lineId, text: 'Pehle printer band karo' }, { takeWords: words }).project;
  assert.equal(rowOf(typed).text, 'Pehle printer band karo');
  const back = applyEditorCommand(typed, { type: 'caption.line', lineId, text: null }, { takeWords: words }).project;
  assert.equal(rowOf(back).text, '');
  // In the finished video: spread over the time it plays.
  const line = { ...project.package.takePlan.lines.find((l) => l.id === lineId), start: 5, end: 19 };
  const scenes = [{ id: line.sceneId, narration: line.text }];
  const mark = (lines) => markUnsaid(lines, {});
  const shown = (p) => onScreenWords({ scenes, lines: withCaptions(mark([line]), p.package, mark), words: [] })[0].words;
  assert.deepEqual(shown(project), []);
  assert.deepEqual([shown(typed).map((w) => w.text).join(' '), shown(typed)[0].start, shown(typed).at(-1).end], ['Pehle printer band karo', 5, 19]);
});

test('the Edit screen gets the entry marked, at its place in the words', () => {
  const db = freshDb();
  const { contentId } = createRecording(db, settingsFor(db), { title: 'One minute', language: 'hinglish' });
  addTake(db, contentId, [HELLO, missed(14), BILL]);
  const words = editorTakeWords(db, contentId)[0].words;
  assert.deepEqual(words.filter((w) => w.unheard).map((w) => [w.index, w.text]), [[7, '(not understood)']]);
});
