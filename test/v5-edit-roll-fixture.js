// A video made of several takes, made up, for the Edit screen's roll tests: threeTakes() is one small one by hand,
// madeUp(seed) is one of many random plans. Nothing here is anybody's words.
const r3 = (x) => Math.round(x * 1000) / 1000;

/** A take's words: [[text, silence after it]] from `from` seconds, each word 0.3 s long. */
export function said(list, from = 0.5) {
  let t = from;
  return list.map(([text, gap = 0.1], index) => {
    const w = { index, text, start: r3(t), end: r3(t + 0.3) };
    t += 0.3 + gap;
    return w;
  });
}
const words = (s) => s.split(' ').map((text) => [text, /[.?!]$/.test(text) ? 0.6 : 0.1]);

export const A = said(words('Hello friends today. Umm wait. Here is the old intro. Last tip here.'));
export const B = said(words('Open the settings page. Then press the green button.'));
export const C = said(words('Thanks for watching. See you soon.'));
export const TAKES = [{ id: 'ta', words: A }, { id: 'tb', words: B }, { id: 'tc', words: C }];

const line = (id, takeId, list, first, last, status = 'kept') => ({ id, sceneId: id.split(':')[0], text: list.slice(first, last + 1).map((w) => w.text).join(' '), status, takeId, start: list[first].start, end: list[last].end, why: 'found' });
/** The video's order: A's greeting, B's two sentences, A's last tip (said in the first take, standing third), C's two. */
export const LINES = [line('hook:0', 'ta', A, 0, 2), line('p1:0', 'tb', B, 0, 3), line('p1:1', 'ta', A, 10, 12), line('p1:2', 'tb', B, 4, 8), line('p2:0', 'tc', C, 0, 2), line('p2:1', 'tc', C, 3, 5, 'dropped')];

export const PKG = { generation: { method: 'manual', provider: 'recording' }, takePlan: { engine: 'lines', lines: LINES }, editSettings: {} };

/** The roll: the three copies one after the other; `from` as the server reads it from the joined file. */
export const ROLL = { state: 'ready', url: '/files/uploads/roll_1.mp4', key: 'k1', takes: [{ id: 'ta', from: 0, seconds: 8 }, { id: 'tb', from: 8.033, seconds: 6 }, { id: 'tc', from: 14.066, seconds: 4 }] };

/** A small seeded random number source (mulberry32): the same plans on every run. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random video: 2 to 4 takes, lines in any order with words left between them, cuts, speeds, inserts and effects. */
export function madeUp(seed) {
  const rnd = random(seed);
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const takes = Array.from({ length: int(2, 4) }, (_, n) => {
    const list = Array.from({ length: int(3, 30) }, (__, i) => [`w${n}_${i}${rnd() < 0.2 ? '.' : ''}`, rnd() < 0.15 ? r3(rnd() * 2) : rnd() < 0.3 ? 0 : r3(rnd() * 0.3)]);
    return { id: `take${n}`, words: said(list, r3(rnd())) };
  });
  const spans = takes.flatMap((t) => {
    const out = [];
    let i = int(0, 2);
    while (i < t.words.length) {
      const last = Math.min(t.words.length - 1, i + int(0, 5));
      out.push({ takeId: t.id, words: t.words, first: i, last });
      i = last + 1 + (rnd() < 0.3 ? int(1, 3) : 0);
    }
    return out;
  });
  const order = spans.map((s) => ({ s, at: rnd() })).sort((x, y) => x.at - y.at).map((x) => x.s);
  const lines = order.map((s, n) => ({ ...line(`p${n % 4}:${n}`, s.takeId, s.words, s.first, s.last, rnd() < 0.2 ? 'dropped' : 'kept') }));
  const pick = (t) => { const first = int(0, t.words.length - 1); return { first, last: Math.min(t.words.length - 1, first + int(0, 6)) }; };
  const range = (t, p) => ({ firstWord: p.first, lastWord: p.last, from: t.words[p.first].start, to: t.words[p.last].end });
  // ranges of one take that neither overlap nor touch, as the server keeps them
  const apart = (t) => {
    const out = [];
    let i = int(0, 3);
    while (i < t.words.length && out.length < 4) {
      const last = Math.min(t.words.length - 1, i + int(0, 3));
      out.push(range(t, { first: i, last }));
      i = last + 2 + int(0, 4);
    }
    return out;
  };
  const wordCuts = takes.map((t) => ({ takeId: t.id, ranges: rnd() < 0.7 ? apart(t) : [] })).filter((c) => c.ranges.length);
  const speedRanges = takes.flatMap((t) => (rnd() < 0.5 ? apart(t).map((r) => ({ takeId: t.id, ...r, speed: 1.2 })) : []));
  const inserts = takes.flatMap((t) => (rnd() < 0.5 ? apart(t).slice(0, 2).map((r) => ({ takeId: t.id, fromWord: r.firstWord, toWord: r.lastWord, from: r.from, to: r.to, look: 'text', by: 'ai' })) : []));
  const effects = takes.flatMap((t, n) => (rnd() < 0.5 ? [{ id: `fx${n}`, effect: 'stamp', v: 1, params: {}, anchor: { sceneId: 'p1', takeId: t.id, ...range(t, pick(t)) } }] : []));
  let from = 0;
  const roll = { state: 'ready', url: '/files/uploads/r.mp4', key: 'k', takes: takes.map((t) => { const seconds = r3(t.words.at(-1).end + 0.2); const x = { id: t.id, from: r3(from), seconds }; from += seconds + 0.033; return x; }) };
  return {
    takes,
    roll,
    pkg: { takePlan: { engine: 'lines', lines, ...(wordCuts.length ? { wordCuts } : {}), ...(speedRanges.length ? { speedRanges } : {}) }, editSettings: { inserts, effects } },
    int,
    rnd,
  };
}
