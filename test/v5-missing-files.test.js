// A file of his that has no words is in no edit: Home says it in the line of the video, Check names it once with the way to Edit. Pure: made-up answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toVideo } from '../public/v2/shared/status-model.js';
import { missingText } from '../public/v5/core/missing.model.js';
import { nextItems } from '../public/v5/features/home/next.model.js';
import { wordsOf } from '../public/v5/features/home/now.view.js';
import { makingPage } from '../public/v5/features/review/making.model.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { problemsView } from '../public/v5/features/review/checks.view.js';
import { home } from '../public/v5/strings/en.home.js';

const some = { files: 3, names: ['b.mp4'] };
const row = (noWords) => ({ id: 'c1', title: 'Made up', state: 'scripted', language: 'en', current_version_id: 'v1', editable: true, fromRecording: true, noWords });
const lineOf = (noWords) => wordsOf(nextItems({ videos: [toVideo(row(noWords))] })[0]).line;
const steps = [{ id: 'edit', state: 'done' }, { id: 'video', state: 'later', about: null }, { id: 'check', state: 'later', about: null }];

test('the sentence: one file, more, his only one and all of them', () => {
  assert.equal(missingText(some, 'edit'), '1 of your 3 files has no words yet, so it is not in the edit.');
  assert.equal(missingText({ files: 3, names: ['b.mp4', 'c.mp4'] }, 'video', { named: true }), '2 of your 3 files have no words yet, so they are not in this video. They are called b.mp4 and c.mp4.');
  assert.equal(missingText({ files: 1, names: ['b.mp4'] }, 'edit'), 'Your file has no words yet, so there is no edit.');
  assert.equal(missingText({ files: 2, names: ['a.mp4', 'b.mp4'] }, 'edit', { named: true }), 'Your files have no words yet, so there is no edit.');
  assert.equal(missingText(null, 'edit'), '');
});

test('Home says it for the edit that waits for him; with every file in it the line stays as it was', () => {
  assert.equal(lineOf(some), missingText(some, 'edit'));
  assert.equal(lineOf(null), home.now.edit.line);
});

test('Check before the video is made: one line with the name, and the way to Edit', () => {
  const page = (state, noWords) => makingPage({ item: { id: 'c1' }, noWords, making: { state, steps: state === 'failed' ? [steps[0], { ...steps[1], state: 'failed', why: null }, steps[2]] : steps, seconds: 20, where: 'laptop', ahead: 0, paused: false, stop: null } }, { workshop: 'edit' });
  for (const state of ['notMade', 'failed']) {
    const p = page(state, some);
    assert.equal(p.lines.filter((l) => l.includes('b.mp4')).length, 1, state);
    assert.equal(p.to.href, '#/edit/c1');
    assert.ok(!page(state, null).lines.some((l) => l.includes('no words')));
  }
});

test('Check with the video: it stands first in "worth a look", once, with a link to Edit; it holds nothing', () => {
  const d = (noWords) => ({ item: { id: 'c1', title: 'Made up', state: 'review_required', current_version_id: 'v1' }, version: { id: 'v1', version_no: 1, package: { generation: { method: 'manual', provider: 'recording' } } }, render: { id: 'r1', status: 'succeeded' }, qc: { render_id: 'r1', status: 'warn', checks: [{ id: 'audio.loudness', status: 'warn', label: '', detail: '' }] }, posts: [], approvals: [], urls: { video: '/files/media/c1/r1/v.mp4' }, noWords });
  const warn = (m) => m.groups.find((g) => g.key === 'warn').checks;
  const m = reviewModel(d(some));
  assert.deepEqual(warn(m).map((c) => c.id), ['files.no_words', 'audio.loudness']);
  assert.equal(m.firstOpen, null);
  const markup = String(problemsView(m));
  assert.match(markup, /not in this video\. It is called b\.mp4\.<\/span><\/span><span class="rv-ways"><a class="btn sm" href="#\/edit\/c1">Open Edit<\/a>/);
  assert.deepEqual(warn(reviewModel(d(null))).map((c) => c.id), ['audio.loudness']);
});

test('beside a finished video it never says there is no edit', () => {
  assert.equal(missingText({ files: 1, names: ['a.mp4'] }, 'video'), 'Your file has no words yet.');
  assert.equal(missingText({ files: 2, names: ['a.mp4', 'b.mp4'] }, 'video'), 'Your files have no words yet.');
  assert.equal(missingText({ files: 1, names: ['a.mp4'] }, 'edit'), 'Your file has no words yet, so there is no edit.');
});
