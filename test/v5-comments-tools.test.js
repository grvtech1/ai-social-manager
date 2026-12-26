// v5 Comments, the three smaller tools: their rules and markup, and Two versions against a stand-in server. Nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { videoChoices, formView as pasteForm, resultView } from '../public/v5/features/comments/paste.page.js';
import { correctionOf, clean } from '../public/v5/features/comments/corrections.model.js';
import { listView } from '../public/v5/features/comments/corrections.page.js';
import { splitMessage, joinMessage, formOf, ruleOf, problemOf, asksFirst, askText, sameRule, readiness } from '../public/v5/features/comments/dm.model.js';
import { ruleView, askView, checkView, readyView } from '../public/v5/features/comments/dm.page.js';
import { createController } from '../public/v5/features/comments/comments.ctl.js';
import { createSession } from '../public/v5/features/comments/comments.session.js';
import { POLL_MS } from '../public/v5/features/comments/compare.flow.js';
import { fakeClock, fakeServer, httpError, row } from './v5-comments-fake.mjs';

test('paste: only videos of that platform that are up; what was added is said', () => {
  const posts = [{ id: '1', platform: 'youtube', state: 'published', title: 'A' }, { id: '2', platform: 'instagram', state: 'published', title: 'B' }, { id: '3', platform: 'youtube', state: 'scheduled', title: 'C' }];
  assert.deepEqual(videoChoices(posts, 'youtube'), [{ id: '1', title: 'A' }]);
  assert.match(String(pasteForm()), /value="youtube" checked.*value="instagram"/s);
  assert.match(String(resultView({ added: 2 })), /2 comments added\./);
  assert.match(String(resultView({ added: 0 })), /Nothing was added/);
  assert.match(String(resultView({ problem: 'Could not add them: x.' })), /role="alert"/);
});

test('corrections: the text to copy has no long dash and no note to him inside it', () => {
  assert.equal(clean('Correction: price \u2014 it is 99.. Thanks.'), 'Correction: price. it is 99. Thanks.');
  assert.equal(clean('Correction: wrong (edit the caption in the Instagram app \u2014 the API cannot edit captions)'), 'Correction: wrong');
  const c = correctionOf({
    id: 'corr_1', claim_text: 'free', reason: 'it costs money', status: 'review_required',
    affected: [{ contentId: 'c1', title: 'Phone tricks', posts: [{ platform: 'youtube', remote_url: 'https://youtu.be/abc' }, { platform: 'instagram', remote_url: 'javascript:alert(1)' }] }],
    draft: { pinnedComment: 'P', youtubeDescriptionNote: 'Y', instagramCaptionNote: 'I', followUpTopic: 'F', unpublishAdvice: 'x' },
  });
  assert.deepEqual(c.videos[0].links, [{ platform: 'youtube', url: 'https://youtu.be/abc' }]);
  const out = String(listView([c]));
  assert.match(out, /To do.*Text you can copy.*Pinned comment.*Follow up video/s);
  assert.match(out, /href="#\/post\/c1"/);
  assert.match(out, /data-to="applied">Mark as done/);
  assert.match(out, /data-to="dismissed">Not needed/);
  assert.match(out, /aria-label="Copy: Pinned comment"/);
  assert.match(String(listView([correctionOf({ id: 'x', status: 'applied', affected: [] })])), /No video of yours says these words.*Open again/s);
  assert.match(String(listView([])), /No corrections yet/);
});

const RULE = { keywords_json: '["plus"]', message: 'Here it is\nhttps://example.com/a', public_reply: 'Sent', enabled: 0, every_comment: 0 };

test('Comment to DM: the link is the last line; the form and the body say the same', () => {
  assert.deepEqual(splitMessage(RULE.message), { text: 'Here it is', link: 'https://example.com/a' });
  assert.deepEqual(splitMessage('No link here'), { text: 'No link here', link: '' });
  assert.equal(joinMessage('Hi ', 'https://x.test'), 'Hi\nhttps://x.test');
  const form = formOf(RULE);
  assert.deepEqual(ruleOf(form), { keywords: ['plus'], message: 'Here it is\nhttps://example.com/a', publicReply: 'Sent', enabled: false, everyComment: false });
  assert.equal(sameRule(form, RULE), true);
  assert.equal(sameRule({ ...form, words: 'other' }, RULE), false);
  assert.deepEqual([formOf(null).enabled, formOf(null).words], [false, ''], 'off and empty by default');
});

test('Comment to DM: what is missing, and switching on asks first in words', () => {
  const form = formOf(RULE);
  assert.match(problemOf({ ...form, words: ' ' }), /Write the word first/);
  assert.match(problemOf({ ...form, message: '' }), /Write the message first/);
  assert.match(problemOf({ ...form, link: 'example.com' }), /full web address/);
  assert.equal(problemOf(form), '');
  assert.equal(asksFirst({ ...form, enabled: true }, RULE), true);
  assert.equal(asksFirst({ ...form, enabled: true }, { ...RULE, enabled: 1 }), false);
  assert.equal(asksFirst(form, RULE), false);
  assert.match(askText({ ...form, enabled: true }), /by itself to each person who comments "plus" under this video/);
  assert.match(String(askView(form)), /role="alertdialog".*Turn it on.*data-cancel.*Not now/s);
});

test('Comment to DM: what is connected and what is not, the form, and an honest check', () => {
  assert.deepEqual(readiness({ globalEnabled: false, connected: true, scope: false }).map((r) => r.ok), [false, true, false]);
  assert.match(String(readyView({})), /Instagram is not connected.*Open Settings/s);
  const out = String(ruleView({ rule: null, posts: [], counts: {} }));
  assert.doesNotMatch(out, / checked/);
  assert.match(out, /Not on Instagram yet/);
  const why = (e) => `${e.message}.`;
  assert.match(String(checkView({ problems: [{ problem: 'no access' }], wouldSend: [] }, why)), /Could not check: no access\./);
  assert.match(String(checkView({ wouldSend: [{ username: 'asha', text: 'plus' }], checkedPosts: 1 }, why)), /1 person would get the message now/);
  assert.match(String(checkView({ wouldSend: [], checkedPosts: 1 }, why)), /Nobody new/);
  assert.match(String(checkView({ wouldSend: [], checkedPosts: 0 }, why)), /not on Instagram yet/);
});

async function desk(answers) {
  const clock = fakeClock();
  const server = fakeServer({ 'GET /api/comments?waiting=1': [row('a', 'question')], ...answers });
  const session = createSession({ api: server.comments, clock });
  const ctl = createController({ api: server.comments, session, clock, storage: null });
  await ctl.load();
  return { ctl, server, clock, session };
}
const PLAN = 'GET /api/ai/compare/plan?task=comments&target=a';

test('Two versions: ask, wait for the run, pick one; it only fills his box', async () => {
  let looks = 0;
  const t = await desk({
    [PLAN]: { canRun: true, summary: '2 AI calls, free.', notice: null },
    'POST /api/ai/compare': { runId: 'run_1', jobId: 'job_1' },
    'GET /api/ai/compare/run_1': () => (++looks < 2 ? { status: 'running', entries: [] } : { status: 'ready', entries: [{ label: 'A', preview: { reply: 'First' } }, { label: 'B', preview: { reply: 'Second' } }] }),
  });
  await t.ctl.openCompare('a');
  assert.equal(t.ctl.state.compare.phase, 'ready');
  const running = t.ctl.startCompare();
  await t.clock.tick(3 * POLL_MS);
  await running;
  assert.equal(t.ctl.state.compare.phase, 'results');
  await t.ctl.pickCompare('B');
  assert.equal(t.ctl.textOf(t.ctl.look().item), 'Second');
  assert.equal(t.ctl.state.compare, null);
  assert.deepEqual(t.server.writes().map((c) => [c.path, c.body]), [['/api/ai/compare', { task: 'comments', target: 'a' }], ['/api/ai/compare/run_1/pick', { label: 'B' }]]);
});

test('Two versions: AI not set up says why, and he can still write himself; a phone is told where', async () => {
  const none = await desk({ [PLAN]: { canRun: false, why: 'Free AI is off (Setup → AI)' } });
  await none.ctl.openCompare('a');
  assert.deepEqual([none.ctl.state.compare.phase, none.ctl.state.compare.why], ['cannot', 'Free AI is off (Settings, under AI).']);
  assert.equal(none.server.writes().length, 0);
  none.ctl.setText('a', 'My own words');
  assert.equal(none.ctl.textOf(none.ctl.look().item), 'My own words');

  const phone = await desk({ [PLAN]: { canRun: true }, 'POST /api/ai/compare': httpError(403, 'AI compare is laptop only', 'laptop_only') });
  await phone.ctl.openCompare('a');
  await phone.ctl.startCompare();
  assert.equal(phone.ctl.state.compare.phase, 'laptop');
});

test('Make a video about this: asked once, with a way to the Calendar; a refusal is said', async () => {
  const t = await desk({ 'POST /api/comments/a/topic': { id: 'top_1' } });
  await t.ctl.topic('a');
  await t.ctl.topic('a');
  assert.equal(t.server.writes().length, 1);
  assert.equal(t.ctl.state.strip.link, '#/calendar');
  const no = await desk({ 'POST /api/comments/a/topic': httpError(500, 'No room', 'internal_error') });
  await no.ctl.topic('a');
  assert.match(no.ctl.state.strip.text, /Could not save the video idea: No room\./);
  assert.equal(no.session.topics.has('a'), false);
});
