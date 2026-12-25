// UI3 step 8 S4: the calm Edit screen. The player alone is the sticky part; the transcript comes right after it; "Captions and sound" is one closed fold-out
// with its current values in one line; "Preview this section" and the platform chips sit with it, after the transcript on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { foldLine } from '../public/v5/features/edit/controls.model.js';
import { foldView } from '../public/v5/features/edit/fold.view.js';
import { previewView, sideView, previewMetaView } from '../public/v5/features/edit/preview.view.js';
import { editSkeleton } from '../public/v5/features/edit/edit.view.js';

const E = STRINGS.edit;
const MIX0 = { voice: 0, music: 0, sfx: 0 };
const noStyle = (out) => assert.doesNotMatch(out, /\sstyle\s*=/);

test('foldLine: the current captions, place and sound in one line', () => {
  assert.equal(foldLine({ captions: 'clean', place: 'auto', mix: MIX0 }), 'Captions: Clean, auto place. Sound: as made.');
  assert.equal(foldLine({ captions: 'bold', place: 'top', mix: MIX0 }), 'Captions: Bold yellow, top. Sound: as made.');
  assert.equal(foldLine({ captions: 'clean', place: '', mix: MIX0 }), 'Captions: Clean. Sound: as made.', 'a position he set elsewhere: no place named');
  assert.equal(foldLine({ captions: 'clean', place: 'auto', mix: { voice: 2, music: -6, sfx: 0 } }), 'Captions: Clean, auto place. Sound: your voice 1 step louder, music 2 steps quieter.');
});

test('foldView: one closed fold-out, "Captions and sound", with the line in its summary and every control inside it', () => {
  const out = String(foldView({ captions: 'clean', place: 'auto', mix: MIX0, sound: { music: false, sfx: true } }));
  assert.match(out, /^<details class="efold"(?![^>]*\sopen)[^>]*>\s*<summary>/);
  assert.match(out, /<summary>[\s\S]*Captions and sound[\s\S]*Captions: Clean, auto place\. Sound: as made\.[\s\S]*<\/summary>/);
  for (const part of ['data-cap="clean"', 'data-cap="bold"', 'data-place="auto"', 'data-place="bottom"', 'data-mix="voice-down"', 'data-mix="sfx-up"']) assert.ok(out.includes(part), part);
  assert.match(String(foldView({ captions: 'clean', place: 'auto', mix: MIX0, sound: { music: false, sfx: true }, open: true })), /<details class="efold" open/);
  noStyle(out);
});

test('previewView is the player only (the video and its play bar); the chips, Preview this section and the fold-out are in sideView', () => {
  const out = String(previewView({ url: '/files/uploads/a.mp4', chips: { ready: 'x', fixes: [] }, captions: 'clean' }));
  assert.match(out, /<video[^>]*id="e-video"/);
  assert.match(out, /id="e-vplay"/);
  for (const gone of ['e-winbtn', 'e-pmeta', 'data-cap', 'data-place', 'data-mix', 'Captions and sound']) assert.ok(!out.includes(gone), `${gone} is not in the player`);
  const side = String(sideView({ length: '0:32 → 0:25', chips: { ready: 'Instagram ready', fixes: [] }, captions: 'clean', place: 'auto', mix: MIX0, sound: { music: false, sfx: true } }));
  const at = (s) => side.indexOf(s);
  assert.ok(at('id="e-pmeta"') >= 0 && at('id="e-winbtn"') > at('id="e-pmeta"') && at('id="e-fold"') > at('id="e-winbtn"'), 'chips, then Preview this section, then the fold-out');
  assert.match(side, /0:32 → 0:25/);
  assert.match(side, /Instagram ready/);
  noStyle(out + side);
});

test('the frame: top, head, bands, then the player, the transcript box and the side, in that order; no insert panel and no separate sentence tools above the words', () => {
  const out = editSkeleton();
  const order = ['id="e-top"', 'id="e-head"', 'id="e-bands"', 'id="e-left"', 'id="e-preview"', 'id="e-side"', 'id="e-doc"', 'id="e-tline"'].map((s) => out.indexOf(s));
  assert.ok(order.every((n) => n >= 0), 'every slot is there');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in this order');
  assert.ok(!out.includes('id="e-ins"') && !out.includes('id="e-line-actions"'));
  assert.ok(out.indexOf('id="e-audition"') > out.indexOf('id="e-preview"'));
  assert.match(out, /id="e-left"[^>]*>\s*<aside[^>]*id="e-preview"[^>]*><\/aside>\s*<aside[^>]*id="e-side"[^>]*><\/aside>\s*<\/div>/, 'the left column holds the player and its side, and nothing else');
  assert.match(editSkeleton({ pace: true }), /id="e-pace"/);
  assert.ok(E.foldTitle);
});

test('a platform chip that asks for a fix is a link to the Post page, where the fix is; with no place to go it stays plain text; the reason is on the chip', () => {
  const chips = { ready: 'Instagram ready', fixes: [{ text: 'Facebook needs a fix', why: 'Not <connected>' }] };
  const link = String(previewMetaView({ length: '0:32 → 0:25', chips, postHref: '#/post/v9' }));
  assert.match(link, /<a class="chip warn" href="#\/post\/v9" title="Not &lt;connected&gt;">Facebook needs a fix<\/a>/);
  assert.doesNotMatch(link, /<a class="chip ok|<a class="chip len/, 'only a chip with a fix is pressable');
  const plain = String(previewMetaView({ length: '', chips }));
  assert.match(plain, /<span class="chip warn"/);
  assert.doesNotMatch(plain, /<a /);
});

test('the player has a button that makes it larger on a small screen and back (named for a screen reader, pressed state shown); the one Play button stays', () => {
  const out = String(previewView({ url: '/files/a.mp4', playing: false }));
  assert.match(out, /<button type="button" class="pzoom" id="e-vzoom" aria-pressed="false" aria-label="Show the video larger"><\/button>/);
  assert.match(out, /id="e-vplay"/);
  assert.equal(E.zoomOut, 'Show the video smaller');
  assert.doesNotMatch(String(previewView({ url: '', playing: false })), /e-vzoom/, 'no video, nothing to enlarge');
  noStyle(out);
});
