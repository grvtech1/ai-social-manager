// A made-up storyboard answer for the picture plan tests (the shape src/web/api-storyboard.js sends). Not a test file.
export const MADE = '2026-12-25T10:00:00.000Z';

export const point = (n, o = {}) => ({ n, sceneId: `s${n}`, role: 'explanation', narration: `Line ${n} is said here.`, onScreen: [], kind: 'face', show: 'face', storyboard: { kind: 'face', by: 'rules', why: 'Your face.', notes: [], changed: false }, page: null, motion: null, start: (n - 1) * 4, seconds: 4, approx: true, flags: [], ...o });

const checks = [['hook.length', 'pass'], ['hook.formula', 'pass'], ['hook.opener_style', 'warn'], ['hook.early_value', 'pass']].map(([id, status]) => ({ id, status }));

export const answer = (o = {}) => ({
  versionId: 'ver_1',
  storyboard: { madeAt: MADE, by: 'rules', approvedAt: null, outdated: false },
  points: [1, 2, 3, 4].map((n) => point(n)),
  splitOrder: { now: 'faceTop', own: false, presenter: 'none' },
  plan: { approved: false, outdated: false, totalSeconds: 16, approx: true, opening: { sceneId: 's1', checks, notes: [] }, afterApprove: { renders: true, aiClips: null, waitsFor: null } },
  video: { locked: null, working: false, finished: false },
  canWrite: true,
  job: null,
  ...o,
});

export const page = (looked) => ({ assetId: 'ast_1', url: '/media/p.png', name: 'page.png', privacyChecked: looked, capturedAt: MADE, marks: [], stamps: [], typing: null, click: null });
