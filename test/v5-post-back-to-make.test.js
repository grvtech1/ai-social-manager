// App v5 P1D (PR D8): the Post screen links back to Make for a video that was made from a script, and not for one that starts from
// his recording (that one goes back to Edit only). The link is a plain visible anchor; the id is escaped.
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

test('the top row of a script video has "Back to Make" (a visible link) next to "Back to edit"', () => {
  const out = String(postTopView({ title: 'A', id: 'cnt_1', make: true }));
  assert.match(out, /<a class="back to-make" href="#\/make\/cnt_1">.*Back to Make<\/a>/s);
  assert.match(out, /href="#\/edit\/cnt_1"[^>]*>.*Back to edit/s);
  assert.doesNotMatch(out, /\sstyle=/i);
});

test('a video from his recording goes back to Edit only; no id, no links', () => {
  const rec = String(postTopView({ title: 'A', id: 'cnt_1' }));
  assert.doesNotMatch(rec, /Back to Make/);
  assert.match(rec, /Back to edit/);
  const none = String(postTopView({ title: 'A', make: true }));
  assert.doesNotMatch(none, /Back to Make|Back to edit/);
});

test('the id is escaped in the link', () => {
  const out = String(postTopView({ title: 'A', id: 'a"><img src=x>', make: true }));
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('%22%3E%3Cimg'));
});
