// Fixture move used by the moves engine tests.
// Pure — deterministic, no external state or side effects. Satisfies the moves contract exactly.
// Kept in test/fixtures so the real 5 lib moves can be written in parallel without coupling this branch.
export const move = {
  id: 'count-up-fixture',
  version: 1,
  defaults: { from: 0, to: 100, label: '' },

  validate(params) {
    if (typeof params.to !== 'number') return { ok: false, reason: 'to must be a number' };
    if (typeof params.from !== 'number') return { ok: false, reason: 'from must be a number' };
    return { ok: true };
  },

  size() {
    return { w: 300, h: 120 };
  },

  // pure: only t, d, params, style — deterministic
  frame(t, d, params) {
    const progress = d > 0 ? Math.min(1, t / d) : 1;
    const val = Math.round(params.from + (params.to - params.from) * progress);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120" viewBox="0 0 300 120">`
      + `<rect width="300" height="120" fill="#1C36D6" rx="16"/>`
      + `<text x="150" y="80" font-family="Inter" font-size="48" fill="#fff" text-anchor="middle">${val}</text>`
      + `</svg>`;
  },

  // animation only in the first 0.6 s; after that hold the last drawn frame
  spans(d) {
    const anim = Math.min(0.6, d);
    return [[0, anim]];
  },
};
