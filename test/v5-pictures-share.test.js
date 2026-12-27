// Taking a post to another app: the caption as he has it now with its hashtags, one download per picture in order, nothing to save while the pictures are
// behind his words, and the press that adds no line to the post page. Pure parts only; the sheet itself is pressed in the browser test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionText, pictureFiles, saveProblem, shareSheet } from '../public/v5/features/pictures/share.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { pictureView } from '../public/v5/features/pictures/picture.view.js';
import { MORE } from '../public/v5/strings/en.pictures-more.js';

const S = MORE.share;

test('the caption goes with its hashtags, and words the app does not have yet go too', () => {
  assert.equal(captionText({ caption: ' My words ', hashtags: ['#one', '#two'] }, 'old'), 'My words\n\n#one #two');
  assert.equal(captionText({ caption: 'My words', hashtags: [] }), 'My words');
  assert.equal(captionText(null, 'as shown'), 'as shown');
});

test('one file per picture, named in order; no saving while the app draws or a change is not on the pictures', () => {
  const files = pictureFiles([{ n: 1, src: '/files/media/p/01.jpg' }, { n: 2, src: '/files/media/p/02.png' }]);
  assert.deepEqual(files.map((f) => f.name), ['slide-01.jpg', 'slide-02.png']);
  assert.equal(saveProblem({ making: true, files }), S.drawing);
  assert.equal(saveProblem({ unsaved: true, files }), S.unsaved);
  assert.equal(saveProblem({ files: [] }), S.none);
  assert.equal(saveProblem({ files }), '');
  const open = String(shareSheet({ say: '', text: '' }, { files, problem: '' }));
  assert.equal((open.match(/download="slide-/g) ?? []).length, 2);
  assert.ok(!String(shareSheet({ say: '', text: '' }, { files, problem: S.drawing })).includes('download='));
  assert.ok(String(shareSheet({ say: S.notCopied, text: '</textarea><b>' }, { files, problem: '' })).includes('&lt;/textarea&gt;'));
});

test('the post page has the one press in the heading of the caption, and none for a post without a caption', () => {
  const d = { id: 'ip_a', title: 'Made up', state: 'review', spec: { slides: [{ type: 'cover' }] }, caption: 'Words', slideFiles: [] };
  const page = String(pictureView(pictureModel(d)));
  assert.equal((page.match(/data-share="open"/g) ?? []).length, 1);
  assert.match(page, /class="pic-cap-head">.*data-share="open".*<\/div>/);
  assert.ok(!String(pictureView(pictureModel({ ...d, caption: null }))).includes('data-share'));
});
