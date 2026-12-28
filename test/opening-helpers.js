// A made-up recording for the tests of "Try another opening" (src/content/opening-move.js, editor-openings.js): two takes, a greeting on the first
// sentence, a result later. Made-up words only.
import { createRouter, fail } from '../src/web/http.js';
import { registerEditorPlan } from '../src/web/api-editor-plan.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { takesOf } from '../src/content/takes-job.js';
import { savedTranscript } from '../src/media/transcript.js';
import { levelsOf, recordedVideo, saidAs, sentences } from './real-clock-helpers.js';

export const TALK = Object.freeze([
  ['Namaste dosto, meri dukaan ka hisaab roz gadbad hota tha', 'printer subah chalta hi nahi tha', 'grahak bahar khade rehte the'],
  ['maine purani machine ko saaf kiya', 'yeh dekho poora hisaab ek minute mein ban gaya', 'chai garam rakhna mat bhoolo', 'naya board kal yahan laga diya'],
]);

/** A video of these takes, with what a test does with its draft. */
export function shop(talk = TALK, options = {}) {
  return withDraft(recordedVideo(talk.map((said) => saidAs(sentences(said, 1.2))), options));
}

/** `video` ({ db, settings, id }) with its draft at hand. */
export function withDraft(video) {
  const { db, id } = video;
  const draft = () => getEditorDraft(db, id);
  const pkg = () => draft().project.package;
  const send = (command) => commandEditorDraft(db, id, draft().rev, command);
  /** The id of the sentence that starts with `start`. */
  const idOf = (start, of = pkg()) => of.takePlan.lines.find((l) => l.text.toLowerCase().startsWith(start.toLowerCase()))?.id;
  const use = (start, kind = 'own') => send({ type: 'opening.use', kind, lineId: idOf(start) });
  const wordsByTake = Object.fromEntries(takesOf(db, id).map((t) => [t.id, savedTranscript(t).words]));
  /** [take, first word, last word] of the words of the sentence that starts with `start`. */
  const wordsOf = (start) => {
    const line = pkg().takePlan.lines.find((l) => l.id === idOf(start));
    const at = wordsByTake[line.takeId].flatMap((w, i) => (w.start >= line.start - 0.001 && w.end <= line.end + 0.001 ? [i] : []));
    return { takeId: line.takeId, firstWord: at[0], lastWord: at.at(-1) };
  };
  return { ...video, draft, pkg, send, idOf, use, wordsByTake, wordsOf };
}

/** The route on the made-up sound: ask('?rev=0') -> { status, body }. */
export function openingsRoute(video) {
  const byPath = Object.fromEntries(takesOf(video.db, video.id).map((t) => [t.path, levelsOf(video.said[t.id])]));
  const router = createRouter();
  registerEditorPlan(router, { db: video.db, getSettings: () => video.settings, levelsOf: async (file) => byPath[file] });
  return async (query, id = video.id) => {
    const found = router.match('GET', `/api/content/${id}/editor/openings`);
    const reply = {};
    const res = { setHeader() {}, writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
    try { await found.handler({ headers: {} }, res, found.params, new URL(`http://127.0.0.1/${query}`)); } catch (err) { fail(res, err); }
    return reply;
  };
}

/** The sentences the video says, in its order. */
export const spoken = (pkg) => pkg.scenes.flatMap((s) => pkg.takePlan.lines.filter((l) => l.sceneId === s.id && l.status === 'kept')).map((l) => l.text);
