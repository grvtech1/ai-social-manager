// App v5 P1B (PR B5): My videos links each video to its screen: a draft to Script (or Edit), one being made to Make (or Edit), a ready or
// posted one to Post, one in review to Review, whose "Change something" leads to Make or Edit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { changeBody } from '../public/v5/features/review/change.view.js';

const render = [{ id: 'j', type: 'content.render', status: 'running', payload: { contentId: 'cnt_a&1' } }];
const view = (state, over = {}, jobs = []) => String(pageView(videosPage(buildVideos({ items: [{ id: 'cnt_a&1', title: 'A script', state, updated_at: '2026-12-01T10:00:00Z', ...over }], jobs }))));
// The first row's link is the screen's one black button (polish round, 27 Dec), so its class can carry "btn y".
const main = (out) => /<a class="vl(?: btn y)?" href="([^"]+)"/.exec(out)?.[1];

test('a draft opens the Script screen, with its id encoded; one Edit can open opens Edit', () => {
  assert.equal(main(view('scripted')), '#/script/cnt_a%261');
  assert.equal(main(view('idea')), '#/script/cnt_a%261');
  assert.equal(main(view('scripted', { editable: true })), '#/edit/cnt_a%261');
});

test('Ready and Posted open the Post screen', () => {
  assert.equal(main(view('approved')), '#/post/cnt_a%261');
  assert.equal(main(view('published')), '#/post/cnt_a%261');
});

test('Making links to the Make screen (P1D D8); a video from his recording keeps its Edit link', () => {
  assert.equal(main(view('scripted', {}, render)), '#/make/cnt_a%261');
  assert.equal(main(view('scripted', { editable: true }, render)), '#/make/cnt_a%261', 'a lines video from a script: Make');
  const rec = view('scripted', { editable: true, fromRecording: true }, render);
  assert.equal(main(rec), '#/edit/cnt_a%261');
  assert.doesNotMatch(rec, /#\/make\//);
});

// A video waiting for review opens the Review screen, its one next action; Edit or Make is one step further, under "Change something".
test('a video in review links to Review only; Review leads on to Make or Edit', () => {
  const made = view('rendered');
  assert.equal(main(made), '#/review/cnt_a%261');
  const rec = view('rendered', { fromRecording: true });
  assert.equal(main(rec), '#/review/cnt_a%261');
  for (const out of [made, rec]) assert.doesNotMatch(out, /#\/(make|edit)\//);
  const change = (workshop) => String(changeBody({ id: 'cnt_a&1', workshop, choices: {}, state: { jobs: 'idle' } }));
  assert.match(change('make'), /href="#\/make\/cnt_a%261"/);
  assert.match(change('edit'), /href="#\/edit\/cnt_a%261"/);
  assert.doesNotMatch(view('scripted', {}, render), /#\/review\//);
});
