// Wave 4 real-data preview, Videos > More tools at 390: the open tab "Checks" ended 16 px from the right end of the tab row, under the 40 px fade that says "more this way",
// and read "Check|s". keepTabInView() (public/js/lib.js) now leaves room for the fade. Also: a version made by "owner" is shown as "you". No browser.
import test from 'node:test';
import assert from 'node:assert/strict';

// UI helpers only read the CSRF meta tag at import.
const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const { keepTabInView, EDGE_FADE_PX } = await import('../public/js/lib.js');
const { createdByLabel } = await import('../public/js/strings.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;

/** A scrolling row 358 px wide holding tabs; `tab` = where the active tab is (left, right) in the row's own box. */
const row = (tab, { scrollLeft = 0, scrollWidth = 900 } = {}) => {
  const b = { getBoundingClientRect: () => ({ left: tab[0] - r.scrollLeft, right: tab[1] - r.scrollLeft }) };
  const r = { scrollLeft, scrollWidth, clientWidth: 358, getBoundingClientRect: () => ({ left: 0, right: 358 }), querySelector: (s) => (s === 'button.active' ? b : null) };
  return { r, b };
};

test('keepTabInView: a tab that is partly or wholly beyond the right end is brought in with room for the fade (not 16 px: the fade is 40 px)', () => {
  assert.equal(EDGE_FADE_PX, 40);
  const { r } = row([300, 380]);
  keepTabInView(r);
  assert.equal(380 - r.scrollLeft <= 358 - EDGE_FADE_PX, true, `the tab ends ${358 - (380 - r.scrollLeft)} px before the right end`);
  assert.ok(380 - r.scrollLeft > 100, 'and it is still whole inside the row, not scrolled away');
});

test('keepTabInView: a tab inside the fade zone (it fits, but under the fade) is moved clear of it', () => {
  const { r } = row([270, 340]); // wholly visible, but its last 18 px are inside the 40 px fade
  keepTabInView(r);
  assert.equal(340 - r.scrollLeft <= 358 - EDGE_FADE_PX, true);
});

test('keepTabInView: a tab that is already clear of the fade, a tab at the left, and a row that does not scroll are left alone', () => {
  const clear = row([100, 200]);
  keepTabInView(clear.r);
  assert.equal(clear.r.scrollLeft, 0);
  const noScroll = row([300, 380], { scrollWidth: 358 });
  keepTabInView(noScroll.r);
  assert.equal(noScroll.r.scrollLeft, 0);
  const left = row([10, 90], { scrollLeft: 60 }); // scrolled right by 60: the tab is cut off at the left
  keepTabInView(left.r);
  assert.ok(left.r.scrollLeft < 60, 'scrolled back to show it');
});

test('createdByLabel: "owner" reads "you"; anything else is shown as it is; nothing shows as nothing', () => {
  assert.equal(createdByLabel('owner'), 'you');
  assert.equal(createdByLabel('ai:gemini-3.8-flash'), 'ai:gemini-3.8-flash');
  assert.equal(createdByLabel('test'), 'test');
  assert.equal(createdByLabel(undefined), '');
  assert.equal(createdByLabel(null), '');
});
