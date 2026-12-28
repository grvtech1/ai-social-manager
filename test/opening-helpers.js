// A made-up recording for the tests of "Try another opening" (src/content/opening-move.js, editor-openings.js): two takes, a greeting on the first
// sentence, a result later. Made-up words only.
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerEditorPlan } from '../src/web/api-editor-plan.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { applyPresenter } from '../src/content/presenter.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { storyPlan } from '../src/content/story-plan.js';
import { takesOf } from '../src/content/takes-job.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { savedTranscript } from '../src/media/transcript.js';
import { addSpoken, joinedClip, levelsOf, recordedVideo, saidAs, sentences } from './real-clock-helpers.js';

export const TALK = Object.freeze([
  ['Namaste dosto, meri dukaan ka hisaab roz gadbad hota tha', 'printer subah chalta hi nahi tha', 'grahak bahar khade rehte the'],
  ['maine purani machine ko saaf kiya', 'yeh dekho poora hisaab ek minute mein ban gaya', 'chai garam rakhna mat bhoolo', 'naya board kal yahan laga diya'],
]);

/** A video of these takes, with what a test does with its draft. */
export function shop(talk = TALK, options = {}) {
  return withDraft(recordedVideo(talk.map((said) => saidAs(sentences(said, 1.2))), options));
}

/** The points of a script and who says them: the first take the points before the last two, the second one the hook again and the end. */
export const SCRIPT = Object.freeze([
  { id: 'hook', role: 'hook', narration: 'Your shop loses one hour every day. Nobody tells you where it goes.' },
  { id: 'why', role: 'context', narration: 'The old printer stops twice in the morning. Your customers wait outside for it.' },
  { id: 'fix', role: 'explanation', narration: 'This small tool saved ₹300 on the first day.' },
  { id: 'how', role: 'demo', narration: 'Open the settings and choose the second tray. Then print one empty page.' },
  { id: 'keep', role: 'takeaway', narration: 'Clean the printer once in a week.' },
  { id: 'cta', role: 'cta', narration: 'Follow for more small shop fixes.' },
]);

/** A video made from a script and two takes that say it, `pause` seconds between two sentences. `change(pkg)`: the package he had when he recorded. */
export function scriptShop(change = (pkg) => pkg, { pause = 1.2 } = {}) {
  const db = freshDb('opening-script');
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' } });
  const { id } = createContentItem(db, { title: 'My shop', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = SCRIPT.map((s) => ({ ...s, layout: 'face', claimIds: [], visual: { type: 'title', headline: 'My shop' } }));
  const pkg = change({ ...base, scenes, claims: [], sources: [], experiment: null, recommendedHook: 0, hooks: base.hooks.map((h, i) => ({ text: i ? h.text : 'Your shop loses one hour every day.', angle: h.angle, rationale: h.rationale })) });
  const lines = pkg.scenes.map((s) => s.narration.split(/(?<=\.) /).map((x) => x.slice(0, -1)));
  const video = { db, settings, id, said: {} };
  for (const said of [saidAs(sentences(lines.slice(0, -2).flat(), pause)), saidAs(sentences([...lines[0], ...lines.at(-2), ...lines.at(-1)], pause), 2)]) video.said[addSpoken(db, id, said)] = said;
  const assetId = joinedClip(video, { id: 'none' });
  const takes = takesOf(db, id).map((t) => ({ id: t.id, words: savedTranscript(t).words }));
  const planned = { ...pkg, takePlan: storyPlan({ scenes: pkg.scenes, takes }) };
  addVersion(db, id, applyPresenter(planned, { mode: 'camera', assetId, layout: 'face', background: 'original' }), { createdBy: 'test' });
  return withDraft(video);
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
