// One made-up recording for "Try another opening": six sentences in four points, a false start between two of them. recording() is it as he said it,
// recording([...]) the same with the sentences in another order (what the server's opening.use leaves behind: the sentence first in the first point, every
// line numbered anew). planOf() is a small stand-in for the join's own plan. Nothing here is anybody's words.
import { captionLinesFor } from '../src/content/caption-lines.js';

const r3 = (x) => Math.round(x * 1000) / 1000;
export const TAKE = 'tk_a';

const SAID = [
  ['Namaste doston, kaise ho aap?', 'hook', 0.7],
  ['Aaj hum file ka naam badalna seekhenge.', 'hook', 0.6],
  ['Phir right click', null, 0.9], // a false start: in no line
  ['Pehle right click karo aur rename dabao.', 'p1', 0.6],
  ['Isse har mahine do ghante bachte hain.', 'p1', 0.7],
  ['Ab save karna mat bhoolna.', 'p2', 0.6],
  ['Aise aur tips ke liye follow karo.', 'cta', 0.4],
];

const spoken = SAID.reduce((so, [text, point, after]) => {
  const words = text.split(' ').map((word, n) => ({ text: word, start: r3(so.t + n * 0.36), end: r3(so.t + n * 0.36 + 0.3) }));
  return { t: words.at(-1).end + after, words: [...so.words, ...words], runs: [...so.runs, { text, point, first: so.words.length, last: so.words.length + words.length - 1 }] };
}, { t: 1.2, words: [], runs: [] });

export const WORDS = Object.freeze(spoken.words.map((w, index) => Object.freeze({ index, ...w })));
export const SECONDS = r3(WORDS.at(-1).end + 2.5); // he takes a moment to switch the camera off
/** The sentences as he said them: { text, point, first, last } (numbers of the take's words). */
export const SENTENCES = Object.freeze(spoken.runs.filter((r) => r.point));
export const MOVED = 3; // "Isse har mahine do ghante bachte hain."

const range = (first, last) => ({ from: WORDS[first].start, to: WORDS[last].end });

/** The package. order: the sentences in the order of the video; the first one stands in the first point, wherever it was said. */
export function recording(order = SENTENCES.map((_, n) => n), { cut = [], inserts = [], effects = [], drop = [] } = {}) {
  const lines = order.map((n, at) => ({ ...SENTENCES[n], n, sceneId: at === 0 ? 'hook' : SENTENCES[n].point }));
  const points = ['hook', 'p1', 'p2', 'cta'].filter((id) => lines.some((l) => l.sceneId === id));
  const placed = points.flatMap((id) => lines.filter((l) => l.sceneId === id).map((l, k) => ({
    id: `${id}:${k}`, sceneId: id, text: l.text, status: drop.includes(l.n) ? 'dropped' : 'kept', takeId: TAKE, start: WORDS[l.first].start, end: WORDS[l.last].end, why: 'found',
  })));
  return {
    language: 'hinglish',
    generation: { method: 'manual', provider: 'recording', model: 'made-up', at: '2026-12-28T00:00:00.000Z' },
    scenes: points.map((id) => ({ id, role: id === 'hook' ? 'hook' : id === 'cta' ? 'cta' : 'demo', headline: id, narration: placed.filter((l) => l.sceneId === id).map((l) => l.text).join(' ') })),
    takePlan: { engine: 'lines', lines: placed, ...(cut.length ? { wordCuts: [{ takeId: TAKE, ranges: cut.map(([a, b]) => ({ firstWord: a, lastWord: b, ...range(a, b) })) }] } : {}) },
    editSettings: {
      ...(inserts.length ? { inserts: inserts.map(([a, b]) => ({ takeId: TAKE, fromWord: a, toWord: b, ...range(a, b), look: 'text', by: 'owner', text: 'Do ghante' })) } : {}),
      ...(effects.length ? { effects: effects.map(([a, b], n) => ({ id: `fx${n}`, effect: 'stamp', v: 1, params: {}, anchor: { sceneId: 'p1', takeId: TAKE, firstWord: a, lastWord: b, ...range(a, b) } })) } : {}),
    },
  };
}
export const FIRST_MOVED = Object.freeze([3, 0, 1, 2, 4, 5]); // sentence 3 opens the video

/** What GET .../editor/plan answers for this package: pieces 0.1 s before the first and after the last word of a run, without the pauses between two runs. */
export function planOf(pkg, { pace = 1 } = {}) {
  const cut = new Set((pkg.takePlan.wordCuts ?? []).flatMap((c) => c.ranges).flatMap((r) => WORDS.map((_, i) => i).filter((i) => i >= r.firstWord && i <= r.lastWord)));
  const said = pkg.takePlan.lines.filter((l) => l.status === 'kept').flatMap((l) => WORDS.filter((w) => w.start >= l.start - 0.001 && w.end <= l.end + 0.001 && !cut.has(w.index)).map((w) => w.index));
  const runs = said.reduce((out, i) => (out.at(-1)?.at(-1) === i - 1 && WORDS[i].start - WORDS[i - 1].end < 0.3 ? [...out.slice(0, -1), [...out.at(-1), i]] : [...out, [i]]), []);
  const starts = WORDS.map(() => null);
  const ends = WORDS.map(() => null);
  let at = 0;
  const pieces = runs.map((run) => {
    const piece = { takeId: TAKE, in: r3(WORDS[run[0]].start - 0.1), out: r3(WORDS[run.at(-1)].end + 0.1), at: r3(at), rate: pace };
    for (const i of run) { starts[i] = r3(at + (WORDS[i].start - piece.in) / pace); ends[i] = r3(at + (WORDS[i].end - piece.in) / pace); }
    at += (piece.out - piece.in) / pace;
    return piece;
  });
  const lines = pkg.takePlan.lines.filter((l) => l.status === 'kept').map((l) => {
    const own = WORDS.filter((w) => w.start >= l.start - 0.001 && w.end <= l.end + 0.001 && starts[w.index] !== null);
    return { id: l.id, shown: { text: own.map((w) => w.text).join(' '), words: own.map((w) => [w.text, starts[w.index], ends[w.index]]) } };
  });
  return { seconds: r3(at), pace, takes: [{ id: TAKE, starts, ends }], pieces, lines, coldOpen: 0 };
}

/** What loadEdit() gives for it. file: the light copy of his recording is there. */
export const raw = (pkg, { rev = 3, dirty = false, file = true, stale = false, history = [] } = {}) => ({
  detail: { item: { id: 'cnt_1', title: 'File ka naam', language: 'hinglish', current_version_id: 'ver_1' }, version: { id: 'ver_1', package: pkg }, approvals: [], posts: [], urls: {} },
  accounts: {}, settings: {}, posts: [], preflight: null,
  editor: { rev, dirty, stale, canUndo: dirty, canRedo: false, history, project: { package: pkg }, takes: [{ id: TAKE, seconds: SECONDS, words: WORDS }], captionLines: captionLinesFor(pkg, { [TAKE]: WORDS }) },
  takes: { takes: [{ id: TAKE, url: '/files/uploads/tk_a.mp4', ...(file ? { proxyUrl: '/files/uploads/tk_a-light.mp4' } : {}), seconds: SECONDS }], pauses: { face: 1 }, speed: 1 },
});

const say = (n) => SENTENCES[n].text;
/**
 * GET .../editor/openings as the contract has it, for the video in the order he said it. line: the sentence he chose himself (its id). own: more fields of that one.
 * greeting: the result can also leave the first sentence (a greeting) out; stays: why it cannot.
 */
export function answerFor(pkg, rev, { line = null, result = true, straight = true, refused = null, own = {}, hidden = 0, greeting = false, stays = null } = {}) {
  const kept = pkg.takePlan.lines.filter((l) => l.status === 'kept');
  const orderOf = (first) => [first, ...SENTENCES.map((_, n) => n).filter((n) => n !== first)];
  const numberOf = (id) => SENTENCES.findIndex((x) => x.text === kept.find((l) => l.id === id)?.text);
  // the plan of the changed video, told with the line ids of the draft
  const told = (changed) => {
    const plan = planOf(changed);
    const ids = new Map(kept.map((l) => [l.text, l.id]));
    const text = new Map(changed.takePlan.lines.map((l) => [l.id, l.text]));
    return { ...plan, coldOpen: hidden, lines: plan.lines.map((l) => ({ ...l, id: ids.get(text.get(l.id)) ?? l.id })) };
  };
  const move = (key, n, more) => {
    const plan = told(recording(orderOf(n)));
    const { starts, ends } = plan.takes[0];
    return { key, lineId: kept.find((l) => l.text === say(n)).id, words: say(n), why: null, advice: [], left: ends[SENTENCES[n - 1].last] + (starts[SENTENCES[n + 1]?.first] === undefined ? 0 : 0.1), plan, command: { type: 'opening.use', kind: key, lineId: kept.find((l) => l.text === say(n)).id }, ...more };
  };
  const chosen = line && !refused ? numberOf(line) : -1;
  /** The result without sentence 0: its own plan, the join it leaves and where the greeting was. */
  const skipping = (found) => {
    if (!greeting) return found;
    const none = { words: say(0), why: stays, command: null, plan: null, left: null, until: null };
    if (stays) return { ...found, greeting: none };
    const plan = told(recording(orderOf(MOVED), { drop: [0] }));
    const { starts, ends } = plan.takes[0];
    return { ...found, greeting: { ...none, command: { ...found.command, skipGreeting: true }, plan, left: ends[SENTENCES[MOVED - 1].last] + 0.1, until: starts[SENTENCES[1].first] } };
  };
  return {
    rev,
    openings: [
      { key: 'asis', lineId: null, words: kept[0].text, why: null, advice: ['greeting', ...(hidden ? ['hidden'] : [])], left: null, plan: told(pkg), command: null },
      ...(result ? [skipping(move('result', MOVED, { why: 'number' }))] : []),
      ...(straight ? [{ key: 'straight', lineId: kept[0].id, words: say(1), why: null, advice: [], left: null, plan: told(recording(undefined, { drop: [0] })), command: { type: 'opening.use', kind: 'straight', lineId: kept[0].id } }] : []),
      ...(chosen > 0 ? [move('own', chosen, own)] : []),
    ],
    refused,
  };
}
/** What the server's opening.use does with the made-up recording: the sentence goes first, or the greeting goes; with skipGreeting, both. */
export const useOpening = (pkg, { kind, lineId, skipGreeting }) => {
  const n = SENTENCES.findIndex((x) => x.text === pkg.takePlan.lines.find((l) => l.id === lineId).text);
  const next = kind === 'straight' ? recording(undefined, { drop: [n] }) : recording([n, ...SENTENCES.map((_, k) => k).filter((k) => k !== n)], { drop: skipGreeting ? [0] : [] });
  return { ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: next.scenes.find((x) => x.id === s.id)?.narration ?? s.narration })), takePlan: { ...pkg.takePlan, lines: next.takePlan.lines } };
};

/** An answer of answerFor() as the app gives it: the plan of the one that was asked for, and of the result without the greeting only when that was asked. */
export function asServed(all, wanted, skip) {
  const bare = (o) => ({ ...o, plan: null, left: null });
  return { ...all, openings: all.openings.map((o) => {
    const asked = o.key === wanted || o.key === 'own';
    const greeting = asked && skip ? o.greeting : o.greeting && { ...bare(o.greeting), until: null };
    return { ...(asked && !skip ? o : bare(o)), ...(o.greeting ? { greeting } : {}) };
  }) };
}
