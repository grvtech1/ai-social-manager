// A small made-up recording for "Show over these words" on the Edit screen: 40 words, one every half second, each 0.4 s
// long. Three sentences in the video (words 0-11, 12-23, 28-39) and a false start between the last two (24-27).
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';

export const WORDS = Array.from({ length: 40 }, (_, i) => ({ text: `w${i}`, start: i / 2, end: i / 2 + 0.4 }));
const line = (id, sceneId, a, b) => ({ id, sceneId, takeId: 'tk1', status: 'kept', text: WORDS.slice(a, b + 1).map((w) => w.text).join(' '), start: a / 2, end: b / 2 + 0.4 });

/** `cut`: [[first, last]] word ranges that are cut; `inserts`: as the draft holds them (their times are filled in here). */
export function world({ inserts = [], cut = [], speed = 1 } = {}) {
  const span = (a, b) => ({ from: WORDS[a].start, to: WORDS[b].end });
  const pkg = {
    takePlan: {
      engine: 'lines',
      lines: [line('l1', 's1', 0, 11), line('l2', 's2', 12, 23), line('l3', 's3', 28, 39)],
      ...(cut.length ? { wordCuts: [{ takeId: 'tk1', ranges: cut.map(([a, b]) => ({ firstWord: a, lastWord: b, ...span(a, b) })) }] } : {}),
    },
    scenes: ['s1', 's2', 's3'].map((id) => ({ id, role: 'context' })),
    presenter: { layout: 'face', focusY: 0.4 },
    editSettings: { inserts: inserts.map((x) => ({ takeId: 'tk1', by: 'owner', look: 'file', ...span(x.fromWord, x.toWord), ...x })) },
  };
  const doc = buildDoc({ pkg, take: { id: 'tk1', words: WORDS }, rules: pauseRules() });
  return { pkg, doc, clock: outputClock(doc, { rules: pauseRules(), speed }) };
}

export const CLIP = Object.freeze({ id: 'ast_clip01', kind: 'screen_recording', name: 'settings page.mp4', addedAt: '2026-12-20T10:00:00.000Z', moving: true, seconds: 30, ai: false, url: '/files/uploads/ast_clip01.mp4' });
export const PICTURE = Object.freeze({ id: 'ast_pic001', kind: 'screenshot', name: 'receipt.png', addedAt: '2026-12-19T10:00:00.000Z', moving: false, seconds: null, ai: false, url: '/files/uploads/ast_pic001.png' });
export const LAY = Object.freeze({ half: { presH: 820, clipH: 1100, seamY: 1100, seamBand: 132, faceAt: 0.28, captionBottom: 1172, x: 60, top: 236 }, corner: { x: 60, y: 244 }, ink: '#0B1F4B', faceY: 0.4, zone: { x: 72, y: 260, w: 936, h: 455 } });
export const PLACES = Object.freeze([{ key: 'full' }, { key: 'above' }, { key: 'print' }]);
