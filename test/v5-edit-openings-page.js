// The real Edit route (v5-edit-route-kit.js) on the made-up recording of v5-edit-openings-fixture.js, with a server that answers for its openings.
import { ID, fakeVideo, open } from './v5-edit-route-kit.js';
import { TAKE, WORDS, answerFor, planOf, raw, recording, useOpening } from './v5-edit-openings-fixture.js';
import { baseProject } from './edit-diff-helpers.js';

export const OPENINGS_AT = `/api/content/${ID}/editor/openings`;

/** The made-up recording on a package the real command function takes. */
export function valid(pkg) {
  const base = baseProject().package;
  const [scene] = base.scenes;
  return { ...base, ...pkg, scenes: pkg.scenes.map((s, n) => ({ ...(base.scenes[n] ?? scene), ...s })), takePlan: { ...base.takePlan, ...pkg.takePlan, pieces: [], leftOut: [], lineChoices: [] } };
}

/** order: the sentences in the order of the video; light: the light copy is there; answer(state, line, planFor): what GET .../editor/openings says (a function that throws or gives { status, error } is a read that failed). */
export async function opened(t, { order, light = true, pkg = valid(recording(order)), answer = (state, line) => answerFor(state.pkg, state.rev, { line }), ...over } = {}) {
  const files = raw(pkg, { file: light }).takes;
  const page = await open(t, {
    pkg, words: WORDS, video: fakeVideo(),
    editorTakes: [{ id: TAKE, name: 'rec.mp4', seconds: files.takes[0].seconds, clock: 'file', words: WORDS }],
    plan: (state) => ({ rev: state.rev, ...planOf(state.pkg) }),
    commands: { 'opening.use': useOpening },
    answers: { [OPENINGS_AT]: (state, query) => answer(state, query.get('line'), query.get('plan'), query.get('skip')) },
    ...over,
    reads: { [`/api/content/${ID}/takes`]: () => files, [`/api/assets/${TAKE}/waveform`]: () => ({ peaks: [0.1, 0.5, 0.9, 0.2] }), ...over.reads },
  });
  return { ...page, asked: () => page.gets.filter((p) => p.startsWith(OPENINGS_AT)) };
}

/** What a person reads in a piece of markup. */
export const plain = (markup) => markup.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** The sentences on the page: { k, text, words (their numbers) }. */
export const sentences = (page) => [...page.shown('#e-doc').matchAll(/<p class="ln(?: focus)?" data-line="(\d+)".*?<\/p>/gs)].map(([p, k]) => ({ k: Number(k), text: plain(p), words: [...p.matchAll(/data-w="(\d+)"/g)].map((m) => Number(m[1])) }));
