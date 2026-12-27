// App v5 P1D (PR D8): the Post screen links back to Make (the step bar) for a video made from a script, and not for one that starts from
// his recording (that one goes back to Edit only). The id is escaped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { postTopView } from '../public/v5/features/post/post.view.js';

const SETTINGS = { publishing: { timezone: 'Asia/Kolkata', platforms: ['youtube'], postTimes: {} } };
const detail = (pkg) => ({ item: { id: 'cnt_1', title: 'A video', language: 'english', current_version_id: 'v1' }, version: { id: 'v1', package: pkg }, render: null, approvals: [], posts: [], urls: {} });
const fromScript = (pkg) => fromDetail({ detail: detail(pkg), accounts: null, settings: SETTINGS, now: Date.parse('2026-12-07T04:30:00Z') }).madeFromScript;

test('a video made from a script is a script video; one from his recording, or with no package, is not', () => {
  assert.equal(fromScript({ generation: { method: 'template', provider: 'template' }, scenes: [] }), true);
  assert.equal(fromScript({ scenes: [] }), true, 'no generation note: still a script');
  assert.equal(fromScript({ generation: { method: 'manual', provider: 'recording' } }), false);
  assert.equal(fromScript(null), false);
});

test('the top row has no "Back to" links: the done steps of the bar are the way back', () => {
  const out = String(postTopView({ title: 'A', id: 'cnt_1', make: true }));
  assert.match(out, /<a class="st-link" href="#\/script\/cnt_1">/);
  assert.match(out, /<a class="st-link" href="#\/make\/cnt_1">/);
  assert.doesNotMatch(out, /Back to/);
  assert.doesNotMatch(out, /\sstyle=/i);
});

test('a video from his recording goes back through the Edit step; no id, no links', () => {
  const rec = String(postTopView({ title: 'A', id: 'cnt_1' }));
  assert.match(rec, /<a class="st-link" href="#\/edit\/cnt_1">/);
  assert.doesNotMatch(rec, /#\/make\/|Back to/);
  const none = String(postTopView({ title: 'A', make: true }));
  assert.doesNotMatch(none, /st-link|Back to/);
});

test('the id is escaped in the link', () => {
  const out = String(postTopView({ title: 'A', id: 'a"><img src=x>', make: true }));
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('%22%3E%3Cimg'));
});
