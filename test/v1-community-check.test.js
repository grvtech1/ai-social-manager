// The older Inbox page (public/js/views/community.js) cannot do the check-and-confirm step of a send that may already be on the platform; the server's 409
// says "send again and confirm", which this page has no button for. It must point to the new Inbox instead, in simple English. Only the HTML-free helper is
// run (no browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// UI helpers only read the CSRF meta tag at import.
const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const { checkInNewInbox, inNewApp } = await import('../public/js/views/community.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;

const serverCheck = Object.assign(new Error('The last try to reply on YouTube may already have gone out before it failed. Open the comment on YouTube and check. If your reply is there, mark it as sent. If it is not there, send again and confirm.'), { status: 409, code: 'conflict', details: { lastJobId: 'job_0aaaaaaaa1111111111' } });

test('a send that needs the check: the message points to the new Inbox (#/inbox, switched on with ?ui=2), not to a "confirm" this page cannot do', () => {
  const out = checkInNewInbox(serverCheck);
  assert.ok(out instanceof Error);
  assert.match(out.message, /may already be on/i);
  assert.match(out.message, /#\/inbox/);
  assert.match(out.message, /\?ui=2/);
  assert.doesNotMatch(out.message, /send again and confirm/i);
  assert.doesNotMatch(out.message, /job_|conflict|HTTP/i, 'plain words');
});

test('the same refusal with no send job to name (a reply left "sending") gets the same message', () => {
  assert.match(checkInNewInbox(Object.assign(new Error('x'), { status: 409, details: { lastJobId: null } })).message, /#\/inbox/);
});

test('every other error is passed through untouched', () => {
  const sent = Object.assign(new Error('This reply was already sent.'), { status: 409, code: 'conflict', details: null });
  const bad = Object.assign(new Error('Approve the reply first'), { status: 422, details: [] });
  const other409 = Object.assign(new Error('Only approved replies are sent'), { status: 409, details: { x: 1 } });
  for (const err of [sent, bad, other409, new Error('boom'), null, undefined]) assert.equal(checkInNewInbox(err), err);
});

test('the Send button of the older page runs its error through it', () => {
  const src = readFileSync(new URL('../public/js/views/community.js', import.meta.url), 'utf8');
  assert.match(src, /on\('data-send',[^\n]*checkInNewInbox/);
});

// ---------- the same page also runs inside the new Inbox ("More tools"): there, "add ?ui=2 to the address" would be wrong (review M4) ----------
test('inside the new app the message says go back to Inbox, and asks him to edit no address', () => {
  const out = checkInNewInbox(serverCheck, { inNewApp: true });
  assert.ok(out instanceof Error);
  assert.match(out.message, /may already be on the platform/i);
  assert.match(out.message, /Go back to Inbox, find this comment there and choose\./);
  assert.doesNotMatch(out.message, /\?ui=2|#\/inbox|address/i, 'he is already in the new app');
  assert.doesNotMatch(out.message, /send again and confirm|job_|conflict|HTTP/i, 'plain words');
});

test('on the older app (no flag) the message keeps the ?ui=2 wording: its menu has no link to the new Inbox', () => {
  for (const options of [undefined, {}, { inNewApp: false }]) {
    const out = checkInNewInbox(serverCheck, options);
    assert.match(out.message, /\?ui=2/);
    assert.match(out.message, /#\/inbox/);
  }
  const menu = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(menu, /#\/inbox|ui=2/, 'if the older menu ever gets a link to the new Inbox, this wording should use it');
});

test('inNewApp: the page is inside the new app when its element sits in a bridge host', () => {
  assert.equal(inNewApp({ closest: (sel) => (sel === '[data-bridge]' ? {} : null) }), true);
  assert.equal(inNewApp({ closest: () => null }), false);
  assert.equal(inNewApp({}), false, 'an element with no closest()');
  assert.equal(inNewApp(null), false);
});

test('the Send button of the older page tells the helper whether it runs inside the new app', () => {
  const src = readFileSync(new URL('../public/js/views/community.js', import.meta.url), 'utf8');
  assert.match(src, /checkInNewInbox\(err, \{ inNewApp: insideNew \}\)/);
  assert.match(src, /const insideNew = inNewApp\(el\)/);
});
