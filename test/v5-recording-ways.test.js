// "Edit your recording" (#/recording) and every way to it: the labels under the bar, the search, the way back from Settings, and the
// screens that name it. The page itself with real files: test/v5-recording-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROUTES } from '../public/v5/core/routes.js';
import { pageTitle, screenName } from '../public/v5/core/page-title.js';
import { screenLines } from '../public/v5/core/find.model.js';
import { backLabel, makeReturn, parseReturn } from '../public/v5/core/return-target.js';
import { labelsFor } from '../public/v5/ui/sub-labels.js';
import { linked } from '../public/v5/ui/text-links.js';
import { filmedView, filmedLine } from '../public/v5/features/recording/ways-in.js';
import { chooserView } from '../public/v5/features/record/chooser.view.js';
import { recordChoices } from '../public/v5/features/record/chooser.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';

const HERE = '#/recording';

test('the page is a screen of its own under Videos, with its name on the tab and in the labels', () => {
  assert.deepEqual([ROUTES.recording.place, ROUTES.recording.video], ['videos', undefined]);
  assert.equal(pageTitle('recording'), 'Edit your recording · AI PopUp');
  assert.deepEqual(labelsFor('#/videos'), { names: ['recording', 'pictures'], current: '' });
  assert.equal(labelsFor(HERE).current, 'recording');
});

test('the search finds it by every word he would type for a video from his phone', () => {
  const found = (query) => screenLines(query, ROUTES, screenName).map((l) => l.href);
  for (const word of ['recording', 'record', 'phone', 'video', 'upload', 'add', 'footage', 'camera', 'take', 'takes', 'clip', 'edit', 'phone video', 'add footage', 'upload video']) assert.ok(found(word).includes(HERE), word);
  assert.equal(found('edit your recording')[0], HERE);
});

test('Settings leads back to it, in its own words', () => {
  const back = makeReturn({ route: 'recording' });
  assert.equal(back, HERE);
  assert.equal(backLabel(parseReturn(back)), 'Back to Edit your recording');
});

test('a sentence that names the page links to it', () => {
  assert.equal(String(linked('Open Edit your recording to add them.')), 'Open <a class="tlink" href="#/recording">Edit your recording</a> to add them.');
});

test('Home without a video: "Already filmed it?" is a sheet beside the topic box, with a white button', () => {
  assert.match(String(filmedView(true)), /^<section class="filmed" aria-labelledby="filmed-h"><h2 id="filmed-h">Already filmed it\?<\/h2><p>[^<]+<\/p><a class="btn" href="#\/recording"[^>]*>Edit your recording<\/a><\/section>$/);
});

test('Home with videos: one short line at the topic box, and the same in the box for a script he has', () => {
  const line = /^<p class="filmed-line">Already filmed it\? <a class="link" href="#\/recording"[^>]*>Edit your recording<\/a><\/p>$/;
  assert.match(String(filmedView(false)), line);
  assert.match(String(filmedLine), line);
  const script = { id: 'a1', title: 'One', lang: 'en', state: 'scripted', jobs: [], posts: [], updatedAt: '2026-12-11', editable: false, fromRecording: false };
  for (const list of [[], [script]]) assert.ok(String(chooserView(recordChoices(list))).includes(String(filmedLine)), `${list.length} scripts`);
});

test('Home draws it at once and again when the first video comes: it never waits for the list', () => {
  const route = fs.readFileSync('public/v5/features/home/home.route.js', 'utf8');
  assert.match(route, /<div id="prompt-slot"><div id="topic-slot"><\/div><div id="filmed-slot">\$\{filmedLine\}<\/div><\/div>/);
  assert.match(route, /put\('filmed', filmedView\(/);
});

test('Videos without a video: the way stands beside Go to Home', () => {
  const page = String(pageView(videosPage([], {})));
  assert.match(page, /<span>No videos yet\. [^<]*<\/span><a class="btn" href="#\/home">Go to Home<\/a><a class="btn" href="#\/recording"[^>]*>Edit your recording<\/a>/);
});
