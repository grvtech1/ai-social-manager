// My videos: the folder hint and the "not linked" note must render real <code>/<a>/<strong> elements, not escaped
// tag text. Since C1 moved the copy to strings.js, the strings carried raw HTML that html`` escaped, so Home showed
// "<code>C:\…</code> … <a href=…>" as text (seen on the 1 Nov screens). The folder and file name stay escaped.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} } };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { myVideosSection, notLinkedNote } = await import('../public/js/views/home-my-videos.js');

test('folder hint renders a real <code> folder and a real Stats link, with the folder escaped', () => {
  const out = String(myVideosSection({ folder: 'C:\\Videos\\<mine>', videos: [], posts: [] }));
  assert.ok(!out.includes('&lt;code&gt;'), 'no escaped <code> tag text');
  assert.ok(!out.includes('&lt;a href'), 'no escaped <a> tag text');
  assert.match(out, /<code>C:\\Videos\\&lt;mine&gt;<\/code>/, 'folder inside a real <code>, its < > escaped');
  assert.match(out, /<a href="#\/analytics">Stats → Published links<\/a>/);
});

test('"not linked yet" note renders the file name in a real <strong>, escaped', () => {
  const note = String(notLinkedNote('a<b>.mp4'));
  assert.ok(!note.includes('&lt;strong&gt;'), 'no escaped <strong> tag text');
  assert.match(note, /<strong>a&lt;b&gt;\.mp4<\/strong>/);
});
