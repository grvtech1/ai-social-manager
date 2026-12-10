// App v5 P1C (PR C4): one small recording for the Edit screen's pure tests. 18 words, 0.28 s each; the gap after each
// word as listed. Three kept lines, a false start (words 7-8) outside every line, two cut ranges ("Hi dosto, toh" and
// "umm"), one long pause (1.2 s after "PDF"), and two inserts (an AI Text card on line 2, his 3D on line 3).
// Frozen: tests never change it.
const deepFreeze = (value) => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};
const r3 = (x) => Math.round(x * 1000) / 1000;

const SAID = [
  ['Hi', 0.08], ['dosto,', 0.08], ['toh', 1.4], ['ChatGPT', 0.08], ['se', 0.08], ['PDF', 1.2], ['nahi.', 0.6],
  ['Ye', 0.08], ['galti', 1.0], // the false start (said again in full next)
  ['Ye', 0.08], ['galti', 0.08], ['aapki', 0.08], ['hai.', 0.6],
  ['Fix', 0.08], ['number', 0.08], ['one', 0.08], ['umm', 0.08], ['likho.', 0],
];

export const TAKE_ID = 'ast_take1';
export const WORDS = deepFreeze((() => {
  let t = 0.5;
  return SAID.map(([text, gap], index) => {
    const w = { index, text, start: r3(t), end: r3(t + 0.28) };
    t += 0.28 + gap;
    return w;
  });
})());

const at = (i) => WORDS[i];
const line = (id, first, last, extra = {}) => ({ id, sceneId: 's1', text: WORDS.slice(first, last + 1).map((w) => w.text).join(' '), status: 'kept', takeId: TAKE_ID, start: at(first).start, end: at(last).end, why: 'found', ...extra });
const range = (first, last) => ({ firstWord: first, lastWord: last, from: at(first).start, to: at(last).end });

export const LINES = deepFreeze([line('l1', 0, 6), line('l2', 9, 12), line('l3', 13, 17)]);

export const PKG = deepFreeze({
  generation: { method: 'manual', provider: 'recording' },
  takePlan: {
    engine: 'lines',
    lines: LINES,
    wordCuts: [{ takeId: TAKE_ID, ranges: [range(0, 2), range(16, 16)] }],
  },
  editSettings: {
    captions: { highlightStyle: 'highlighter' },
    inserts: [
      { takeId: TAKE_ID, fromWord: 9, toWord: 12, from: at(9).start, to: at(12).end, look: 'text', by: 'ai', why: 'You name a tool here, so a card names it.', text: 'Ye galti' },
      { takeId: TAKE_ID, fromWord: 13, toWord: 15, from: at(13).start, to: at(15).end, look: '3d', by: 'owner' },
    ],
  },
});

export const TAKE = deepFreeze({ id: TAKE_ID, url: '/files/uploads/ast_take1.mp4', seconds: 12, words: WORDS });
export const RULES = deepFreeze({ long: 0.8, keep: 0.3 });

/** A new package from PKG with `patch(takePlan)` applied to its take plan (frozen). */
export const withPlan = (patch) => deepFreeze({ ...PKG, takePlan: patch(PKG.takePlan) });
export { deepFreeze };
