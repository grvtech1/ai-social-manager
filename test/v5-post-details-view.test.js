// Post, "Before it goes out": the markup of the slip, closed, open, read only and asking. Pure: no DOM. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { defaultSettings } from '../src/core/settings.js';
import { slipView, tagListView } from '../public/v5/features/post/details.view.js';

const BOTH = Object.freeze({ youtube: true, meta: ['instagram', 'facebook'] });
const PKG = () => {
  const pkg = packageFromIdea(getIdea('agents-explained'), defaultSettings());
  return { ...pkg, disclosures: { ...pkg.disclosures, syntheticVoice: true }, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, tags: ['ai', 'ai tools'] } } };
};
const view = (more = {}) => String(slipView({ pkg: PKG(), on: BOTH, ...more }));
const text = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

test('closed: the heading, the true sentence and one button that says it is closed', () => {
  const m = view();
  assert.match(text(m), /Before it goes out .*YouTube: 2 tags, not marked as altered\. .*No paid partnership\./);
  assert.match(m, /<button[^>]*data-bg="toggle"[^>]*aria-expanded="false"[^>]*aria-controls="bg-more"/);
  assert.doesNotMatch(m, /<input|<select|role="switch"/, 'nothing to change while it is closed');
  assert.doesNotMatch(m, / style=/);
});

test('open: AI labels first, then tags, the partnership, the cover and the last line', () => {
  const m = view({ open: true });
  const at = ['AI labels', 'YouTube tags', 'Paid partnership', 'Words on the cover', 'The last line that asks for something'].map((h) => m.indexOf(`>${h}</h4>`));
  assert.ok(at.every((i) => i > 0), at.join(' '));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.match(m, /aria-expanded="true"/);
  assert.match(m, /role="switch"[^>]*aria-checked="false"[^>]*data-bg="yt"/);
  assert.match(m, /data-bg="meta"/);
  assert.match(text(m), /In this video: an AI voice\./);
  assert.match(m, /<input[^>]*id="bg-cover"[^>]*maxlength="60"/);
  assert.match(m, /<select[^>]*id="bg-ctaKind"/);
  assert.match(m, /data-bg="save" disabled/, 'nothing to save yet');
  assert.doesNotMatch(m, / style=/);
});

test('each tag is a paper label with its own remove button, and every word of his is escaped', () => {
  const m = String(tagListView(['ai tools', '<img src=x>']));
  assert.match(m, /<button[^>]*data-bg="untag"[^>]*data-i="0"[^>]*aria-label="Remove tag ai tools"/);
  assert.doesNotMatch(m, /<img/);
  assert.match(String(tagListView([])), /No tags yet\./);
});

test('a forced label that is on has no switch: it says why', () => {
  const pkg = PKG();
  const on = { ...pkg, disclosures: { ...pkg.disclosures, syntheticPresenter: true }, platforms: { youtube: { ...pkg.platforms.youtube, containsSyntheticMedia: true }, instagram: { ...pkg.platforms.instagram, isAiGenerated: true } } };
  const m = String(slipView({ pkg: on, on: BOTH, open: true }));
  assert.doesNotMatch(m, /data-bg="yt"|data-bg="meta"/);
  assert.match(text(m), /On, and it stays on: this video has an AI voice and an AI presenter\./);
});

test('the changed slip stays open, says it is not saved, and offers Save and Undo', () => {
  const m = view({ draft: { meta: false, yt: true }, open: false });
  assert.match(m, /id="bg-more"/);
  assert.match(m, /data-bg="toggle" hidden/, 'a slip with changes cannot be folded away');
  assert.match(text(m), /Changes are not saved yet\./);
  assert.match(m, /data-bg="save">Save changes</);
  assert.match(m, /data-bg="undo">Undo changes</);
  assert.match(view({ open: true }), /data-bg="undo" hidden/);
  assert.match(view({ open: true }), /class="bg-unsaved" hidden/);
});

test('the closed sentence keeps telling what is SAVED while a change waits', () => {
  assert.match(text(view({ draft: { yt: true } })), /YouTube: 2 tags, not marked as altered\./);
});

test('paid partnership: the name field and the line the viewer will see', () => {
  const off = view({ open: true });
  assert.doesNotMatch(off, /id="bg-partner"/);
  assert.match(text(off), /Viewers see nothing about a partner\./);
  const on = view({ open: true, draft: { paid: true, partner: 'Acme' } });
  assert.match(on, /<input[^>]*id="bg-partner"[^>]*value="Acme"[^>]*maxlength="120"/);
  assert.match(text(on), /The line is not in the captions yet\. Saving adds it\./);
  assert.doesNotMatch(text(on), /Viewers see the line/);
  assert.match(text(on), /The app cannot switch on the paid label on Instagram, YouTube, and Facebook\. Do that yourself there\./);
  assert.match(text(view({ open: true, draft: { paid: true, partner: 'Acme' }, on: { youtube: false, meta: ['instagram'] } })), /paid label on Instagram\. Do that yourself there\./);
});

test('only the platforms of this video get controls', () => {
  const m = view({ open: true, on: { youtube: false, meta: ['instagram'] } });
  assert.doesNotMatch(m, /data-bg="yt"|id="bg-tag"/);
  assert.match(text(m), /Add the AI label on Instagram/);
});

test('a finished video keeps its cover words', () => {
  const m = view({ open: true, finished: true });
  assert.doesNotMatch(m, /id="bg-cover"/);
  assert.match(text(m), /This video is finished, so the words on its cover stay as they are\./);
});

test('read only: the values as sentences, one reason, no control that changes anything', () => {
  const m = view({ open: true, lock: 'This video is already posted, so these can no longer change it.' });
  assert.match(text(m), /already posted/);
  assert.match(text(m), /ai tools/);
  assert.doesNotMatch(m, /<input|<select|role="switch"|data-bg="save"|data-bg="untag"/);
  assert.match(m, /data-bg="toggle"/);
});

test('the question before a save: the cost in lines, the safe way out, and a box that holds the focus', () => {
  const m = view({ draft: { yt: true }, step: 'warn', ask: ['Your OK is taken back.', 'The video is made again.'] });
  assert.match(m, /class="confirm" role="alert" tabindex="-1" data-hold="bg"/);
  assert.match(text(m), /Saving this needs a new OK Your OK is taken back\. The video is made again\./);
  assert.match(m, /data-bg="confirm"/);
  assert.match(m, /data-bg="save-cancel"/);
});

test('saving: the fields do not take typing, and the button says it', () => {
  const m = view({ draft: { cover: 'New' }, busy: true });
  assert.match(m, /id="bg-cover"[^>]*readonly/);
  assert.match(m, /data-bg="save" disabled[^>]*>Saving\.\.\.</);
});

test('leaving with changes: the question, with keep first', () => {
  const m = view({ draft: { yt: true }, step: 'leave' });
  assert.match(m, /data-hold="bg"/);
  assert.ok(m.indexOf('data-bg="leave-cancel"') < m.indexOf('data-bg="leave-go"'));
});

test('a stale tab gets a Reload button', () => {
  const m = view({ draft: { yt: true }, error: 'This video changed since you opened it. Reload to see the latest version.', stale: true });
  assert.match(m, /data-bg="reload"/);
});

// A saved partner, with or without the line in the words.
const partner = (inCaption, inDescription = inCaption) => {
  const pkg = PKG();
  const line = (on) => (on ? '\n\nPaid partnership: Acme' : '');
  const { youtube, instagram } = pkg.platforms;
  return {
    ...pkg, disclosures: { ...pkg.disclosures, sponsorship: 'Acme' },
    platforms: { ...pkg.platforms, youtube: { ...youtube, description: youtube.description + line(inDescription) }, instagram: { ...instagram, caption: instagram.caption + line(inCaption) } },
  };
};

test('"Viewers see the line" is said only where the line stands, and names only the platforms of this video', () => {
  assert.match(text(view({ pkg: partner(true), open: true })), /Viewers see the line "Paid partnership: Acme" in the YouTube description and the Instagram and Facebook caption\./);
  assert.match(text(view({ pkg: partner(true), open: true, on: { youtube: false, meta: ['instagram'] } })), /"Paid partnership: Acme" in the Instagram caption\./);
  assert.match(text(view({ pkg: partner(false), open: true })), /The line is not in the captions yet\./);
  const half = text(view({ pkg: partner(true, false), open: true }));
  assert.match(half, /The line is not in the captions yet\./, 'in one place only: not said for both');
  assert.doesNotMatch(half, /Viewers see the line/);
});

test('read only: nothing is promised that the words do not say', () => {
  const m = text(view({ pkg: partner(false), open: true, lock: 'This video is already posted, so these can no longer change it.' }));
  assert.match(m, /The line is not in the captions\./);
  assert.doesNotMatch(m, /Viewers see the line|not in the captions yet|Saving adds it/);
});

test('a line left in the words with no partner saved: it is quoted, and one button takes it out', () => {
  const pkg = partner(true);
  const left = view({ pkg: { ...pkg, disclosures: { ...pkg.disclosures, sponsorship: null } }, open: true });
  assert.match(text(left), /The words still say "Paid partnership: Acme"\./);
  assert.doesNotMatch(text(left), /Viewers see nothing/);
  assert.match(left, /data-bg="write-line"[^>]*>Take the line out of the words</);
});

test('both labels must be on: the switch of a platform the video does not go to is there while one of them is off', () => {
  const pkg = PKG();
  const with_ = (yt, meta) => ({
    ...pkg, disclosures: { ...pkg.disclosures, syntheticPresenter: true },
    platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, containsSyntheticMedia: yt }, instagram: { ...pkg.platforms.instagram, isAiGenerated: meta } },
  });
  const insta = { youtube: false, meta: ['instagram'] };
  const tube = { youtube: true, meta: [] };
  assert.match(view({ pkg: with_(false, true), on: insta, open: true }), /data-bg="yt"/);
  assert.match(view({ pkg: with_(true, false), on: tube, open: true }), /data-bg="meta"/);
  assert.match(text(view({ pkg: with_(true, false), on: tube, open: true })), /Add the AI label on Instagram/);
  assert.doesNotMatch(view({ pkg: with_(true, true), on: insta, open: true }), /data-bg="yt"/);
  assert.doesNotMatch(view({ pkg, on: insta, open: true }), /data-bg="yt"/, 'no forced label: only the platforms of this video');
});

test('export only: the closed slip says these labels are not sent anywhere', () => {
  assert.match(text(view({ exportOnly: true })), /These labels are not sent anywhere: this app only exports your video\./);
  assert.doesNotMatch(text(view()), /not sent anywhere/);
});

test('the asking line has a box of two lines: a whole sentence is seen on a phone', () => {
  assert.match(view({ open: true }), /<textarea class="in" id="bg-ctaText" data-field="ctaText" rows="2" maxlength="120"[^>]*>[^<]+<\/textarea>/);
});

test('"Viewers see" leaves out a platform that already has the video', () => {
  const base = PKG();
  const line = '\n\nPaid partnership: Acme';
  const { youtube, instagram } = base.platforms;
  const pkg = { ...base, disclosures: { ...base.disclosures, sponsorship: 'Acme' }, platforms: { ...base.platforms, youtube: { ...youtube, description: `About.${line}` }, instagram: { ...instagram, caption: `Words.${line}` } } };
  const said = text(String(slipView({ pkg, on: BOTH, sent: ['youtube'], open: true })));
  assert.match(said, /Viewers see the line "Paid partnership: Acme" in the Instagram and Facebook caption\./);
  assert.doesNotMatch(said, /in the YouTube description/);
});
