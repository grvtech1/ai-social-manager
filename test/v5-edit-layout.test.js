// UI3 step 8 S4: the calm Edit screen. The player alone is the sticky part; the transcript comes right after it; "Captions and sound" is one closed fold-out
// with its current values in one line; "Preview this section" and the platform chips sit with it, after the transcript on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionsLine } from '../public/v5/features/edit/cap.view.js';
import { soundLine } from '../public/v5/features/edit/sound.model.js';
import { slipsView } from '../public/v5/features/edit/capsound.route.js';
import { previewView, sideView, previewMetaView, vzoomParts } from '../public/v5/features/edit/preview.view.js';
import { SPRITE } from '../public/v5/ui/icons.js';
import { editSkeleton } from '../public/v5/features/edit/edit.view.js';

const E = STRINGS.edit;
const MIX0 = { voice: 0, music: 0, sfx: 0 };
const noStyle = (out) => assert.doesNotMatch(out, /\sstyle\s*=/);

test('the two slips say in one line what is set now, and hold no control: a press opens their panel', () => {
  const look = (editSettings, place = 'auto') => captionsLine(captionStyle({ editSettings }, {}), place);
  assert.equal(look({ captions: { highlightStyle: 'none' } }), 'Clean, auto place');
  assert.equal(look({ captions: { highlightStyle: 'highlighter', fontSize: 91 } }, 'top'), 'Bold yellow, top, big');
  assert.equal(look({ captions: { highlightStyle: 'none' } }, ''), 'Clean', 'a position he set elsewhere: no place named');
  assert.equal(soundLine({ on: { music: false }, mix: MIX0 }), 'No music');
  assert.equal(soundLine({ on: { music: true }, tune: 'Rain', mix: { voice: 2, music: -6, sfx: 0 } }), 'Rain, your voice 1 step louder, music 2 steps quieter');
  const out = String(slipsView({ captions: 'Clean, auto place', sound: 'No music' }));
  assert.deepEqual([...out.matchAll(/data-cs="([^"]+)" aria-expanded="(\w+)"/g)].map((m) => [m[1], m[2]]), [['open:captions', 'false'], ['open:sound', 'false']]);
  assert.match(String(slipsView({ open: 'sound' })), /data-cs="open:sound" aria-expanded="true"/);
  assert.doesNotMatch(out, /data-cap=|data-place|data-mix/);
  noStyle(out);
});

test('previewView is the player only (the video and its play bar); the chips and Preview this section are in sideView', () => {
  const out = String(previewView({ url: '/files/uploads/a.mp4', chips: { ready: 'x', fixes: [] }, captions: 'clean' }));
  assert.match(out, /<video[^>]*id="e-video"/);
  assert.match(out, /id="e-vplay"/);
  for (const gone of ['e-winbtn', 'e-pmeta', 'data-cap', 'data-place', 'data-mix', 'Captions and sound']) assert.ok(!out.includes(gone), `${gone} is not in the player`);
  const side = String(sideView({ length: '0:32 → 0:25', chips: { ready: 'Instagram ready', fixes: [] } }));
  const at = (s) => side.indexOf(s);
  assert.ok(at('id="e-pmeta"') >= 0 && at('id="e-winbtn"') > at('id="e-pmeta"'), 'chips, then Preview this section');
  assert.match(side, /0:32 → 0:25/);
  assert.match(side, /Instagram ready/);
  noStyle(out + side);
});

test('the frame: top, head, bands, then the player, the Captions and Sound slips, the side and the transcript box, in that order; no insert panel and no separate sentence tools above the words', () => {
  const out = editSkeleton();
  const order = ['id="e-top"', 'id="e-head"', 'id="e-bands"', 'id="e-left"', 'id="e-preview"', 'id="e-fold"', 'id="e-side"', 'id="e-doc"', 'id="e-tline"'].map((s) => out.indexOf(s));
  assert.ok(order.every((n) => n >= 0), 'every slot is there');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in this order');
  assert.ok(!out.includes('id="e-ins"') && !out.includes('id="e-line-actions"'));
  assert.ok(out.indexOf('id="e-audition"') > out.indexOf('id="e-preview"'));
  assert.match(out, /id="e-left"[^>]*>\s*<aside[^>]*id="e-preview"[^>]*><\/aside>\s*<div id="e-fold"><\/div>\s*<aside[^>]*id="e-side"[^>]*><\/aside>\s*<\/div>/, 'the left column holds the player, the slips and its side, and nothing else');
  assert.match(editSkeleton({ pace: true }), /id="e-pace"/);
});

test('a platform chip that says why is a link to the Post page, where the way out is; with no place to go it stays plain text; what went out is no warning', () => {
  const chips = { ready: 'Instagram ready', fixes: [{ text: 'Facebook <not> connected', done: false }, { text: 'Posted on YouTube', done: true }] };
  const link = String(previewMetaView({ length: '0:32 → 0:25', chips, postHref: '#/post/v9' }));
  assert.match(link, /<a class="chip warn" href="#\/post\/v9">Facebook &lt;not&gt; connected<\/a><a class="chip ok" href="#\/post\/v9">Posted on YouTube<\/a>/);
  assert.doesNotMatch(link, /<a class="chip ok"[^>]*>Instagram ready|<a class="chip len/, 'a platform that is ready needs no way out');
  const plain = String(previewMetaView({ length: '', chips }));
  assert.match(plain, /<span class="chip warn"/);
  assert.doesNotMatch(plain, /<a /);
});

test('the player has a button that makes it larger on a small screen and back (named for a screen reader, pressed state shown, arrows out and arrows in); the one Play button stays', () => {
  const out = String(previewView({ url: '/files/a.mp4', playing: false }));
  assert.match(out, /<button type="button" class="pzoom" id="e-vzoom" aria-pressed="false" aria-label="Show the video larger"><svg class="i" aria-hidden="true"><use href="#i-bigger"\/><\/svg><\/button>/);
  assert.equal(vzoomParts(true).label, 'Show the video smaller');
  assert.match(String(vzoomParts(true).icon), /href="#i-smaller"/);
  for (const id of ['bigger', 'smaller']) assert.ok(SPRITE.includes(`<symbol id="i-${id}"`), id);
  assert.match(out, /id="e-vplay"/);
  assert.equal(E.zoomOut, 'Show the video smaller');
  assert.doesNotMatch(String(previewView({ url: '', playing: false })), /e-vzoom/, 'no video, nothing to enlarge');
  noStyle(out);
});
