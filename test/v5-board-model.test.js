// App v5 P1A: the Home board. Every stage of the shared status model (public/v2/shared/status-model.js) lands in exactly one of the
// 4 columns (Scripts, Being made, Ready to post, Posted); the counts come from the same videos the v2 snapshot uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, buildVideos, stage } from '../public/v2/shared/status-model.js';
import { COLUMNS, columnOf, buildBoard } from '../public/v5/features/home/board.model.js';

const item = (id, state, extra = {}) => ({ id, title: `Video ${id}`, state, updated_at: `2026-12-0${extra.day ?? 1}T10:00:00Z`, ...extra });

test('the 4 columns, in order, with plain labels', () => {
  assert.deepEqual(COLUMNS.map((c) => c.label), ['Scripts', 'Being made', 'Ready to post', 'Posted']);
  assert.ok(Object.isFrozen(COLUMNS));
});

test('every stage maps to exactly one column', () => {
  const expected = { idea: 'scripts', writing: 'scripts', record: 'scripts', editing: 'making', review: 'making', ready: 'ready', scheduled: 'ready', publishing: 'ready', live: 'posted', learned: 'posted' };
  for (const s of STAGES) assert.equal(columnOf(s), expected[s], s);
  for (const s of STAGES) assert.equal(COLUMNS.filter((c) => c.stages.includes(s)).length, 1, s);
  assert.equal(columnOf('nope'), null);
});

test('buildBoard groups the videos, counts each column and keeps the total', () => {
  const videos = buildVideos({
    items: [item('a', 'idea'), item('b', 'scripted'), item('c', 'rendered'), item('d', 'approved'), item('e', 'scheduled'), item('f', 'published'), item('g', 'cancelled')],
    jobs: [{ id: 'j1', type: 'content.script', status: 'running', payload_json: JSON.stringify({ contentId: 'a' }) }],
  });
  assert.equal(stage(videos[0]), 'writing');
  const board = buildBoard(videos);
  assert.equal(board.total, 6, 'cancelled is not on the board');
  assert.deepEqual(board.columns.map((c) => [c.key, c.count]), [['scripts', 2], ['making', 1], ['ready', 2], ['posted', 1]]);
  const scripts = board.columns[0];
  assert.deepEqual(scripts.rows.map((r) => r.id).sort(), ['a', 'b']);
  assert.equal(scripts.rows.find((r) => r.id === 'a').note, 'Writing the script now');
  assert.equal(board.columns[1].rows[0].note, 'Needs your check');
  assert.equal(board.columns[1].rows[0].tone, 'warn');
  assert.ok(Object.isFrozen(board) && Object.isFrozen(board.columns) && Object.isFrozen(scripts.rows));
});

test('each column shows the newest first, at most `limit` rows, and says how many more there are', () => {
  const videos = buildVideos({ items: [1, 2, 3, 4, 5].map((n) => item(`p${n}`, 'published', { day: n })) });
  const posted = buildBoard(videos, { limit: 3 }).columns[3];
  assert.equal(posted.count, 5);
  assert.deepEqual(posted.rows.map((r) => r.id), ['p5', 'p4', 'p3']);
  assert.equal(posted.hidden, 2);
  assert.equal(buildBoard(videos, { limit: Infinity }).columns[3].rows.length, 5);
});

test('a posted video says where it is live, in full platform names', () => {
  const videos = buildVideos({
    items: [item('x', 'published')],
    posts: [{ id: 'p1', content_id: 'x', platform: 'instagram', state: 'published' }, { id: 'p2', content_id: 'x', platform: 'youtube', state: 'published' }, { id: 'p3', content_id: 'x', platform: 'facebook', state: 'failed' }],
  });
  assert.equal(buildBoard(videos).columns[3].rows[0].note, 'Posted on Instagram and YouTube');
});

test('the search filters rows by title (any case) and the counts follow it', () => {
  const videos = buildVideos({ items: [item('a', 'idea', { title: 'Gemini free tricks' }), item('b', 'idea', { title: 'ChatGPT PDF fix' })] });
  const board = buildBoard(videos, { search: '  GEMINI ' });
  assert.equal(board.columns[0].count, 1);
  assert.equal(board.columns[0].rows[0].id, 'a');
  assert.equal(board.total, 1);
  assert.equal(board.searching, true);
  assert.equal(buildBoard(videos, { search: '' }).searching, false);
});

test('a row says whether the Edit screen can open it (GET /api/content editable: his recording or a lines video)', () => {
  const videos = buildVideos({ items: [item('a', 'rendered', { editable: true }), item('b', 'rendered'), item('c', 'rendered', { editable: 'yes' })] });
  const rows = buildBoard(videos).columns[1].rows;
  assert.equal(rows.find((r) => r.id === 'a').editable, true);
  assert.equal(rows.find((r) => r.id === 'b').editable, false);
  assert.equal(rows.find((r) => r.id === 'c').editable, false, 'only a real true');
});

test('a row says whether the video starts from his recording (GET /api/content fromRecording): only a real true', () => {
  const videos = buildVideos({ items: [item('a', 'rendered', { editable: true, fromRecording: true }), item('b', 'rendered', { editable: true }), item('c', 'rendered', { fromRecording: 'yes' })] });
  const rows = buildBoard(videos).columns[1].rows;
  assert.equal(rows.find((r) => r.id === 'a').fromRecording, true);
  assert.equal(rows.find((r) => r.id === 'b').fromRecording, false, 'a lines video from a script');
  assert.equal(rows.find((r) => r.id === 'c').fromRecording, false, 'only a real true');
});

test('only a same-origin cover reaches a row', () => {
  const videos = buildVideos({ items: [item('a', 'approved', { coverUrl: '/files/media/a/cover.png' }), item('b', 'approved', { coverUrl: 'https://evil.example/x.png' })] });
  const rows = buildBoard(videos).columns[2].rows;
  assert.equal(rows.find((r) => r.id === 'a').coverUrl, '/files/media/a/cover.png');
  assert.equal(rows.find((r) => r.id === 'b').coverUrl, null);
});
