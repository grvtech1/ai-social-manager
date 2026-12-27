// "Edit your recording" (#/recording) and every way to it: the labels under the bar, the search, the way back from Settings, and the
// screens that name it. The page itself with real files: test/v5-recording-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES } from '../public/v5/core/routes.js';
import { pageTitle, screenName } from '../public/v5/core/page-title.js';
import { screenLines } from '../public/v5/core/find.model.js';
import { backLabel, makeReturn, parseReturn } from '../public/v5/core/return-target.js';
import { labelsFor } from '../public/v5/ui/sub-labels.js';
import { linked } from '../public/v5/ui/text-links.js';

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
