// Made-up data for the footage-fx tests: a 15 s upright video, a word every 0.3 s, one change of picture at 10 s.
export const clip = (extra = {}) => ({ frames: 450, cuts: [300], ...extra });

/** Word k starts at k * 0.3 s (frame 9 * k) and lasts 0.2 s (6 frames). */
export const WORDS = Array.from({ length: 50 }, (_, k) => ({ takeId: 'tk_a', index: k, sceneId: 's1', start: k * 0.3, end: k * 0.3 + 0.2 }));

export const anchor = (firstWord, lastWord = firstWord, extra = {}) => ({
  sceneId: 's1', takeId: 'tk_a', firstWord, lastWord, from: firstWord * 0.3, to: lastWord * 0.3 + 0.2, heard: 'word', lead: 0, lag: 0, ...extra,
});

const effect = (name) => (id, firstWord, lastWord = firstWord, size = 'medium', params = {}) => ({ id, effect: name, v: 1, anchor: anchor(firstWord, lastWord), params: { size, ...params }, by: 'owner' });
export const zoom = effect('zoom');
export const push = effect('push');
export const snap = effect('snap');
export const whip = (id, firstWord, lastWord = firstWord, params = {}) => ({ id, effect: 'whip', v: 1, anchor: anchor(firstWord, lastWord), params, by: 'owner' });
