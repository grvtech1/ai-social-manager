// S0 (W3.2): the phone never ticks the checks only he can judge by watching the video (creator review, presenter
// review, privacy screens). The caption says "approve in the app", there is no Approve button, and an old button
// that was made before this rule cannot approve either. Telegram is SIMULATED.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { reviewCaption } from '../src/notify/messages.js';
import { contentDetail } from '../src/content/store.js';
import { CREATOR_ONLY_CHECK_IDS } from '../src/qc/check-classes.js';

const manual = (id) => ({ id, status: 'manual', label: id, group: 'g', detail: 'look at it' });
const PHONE_SAFE = [{ id: 'disclosure.ai', status: 'manual', label: 'AI label', group: 'g', detail: 'shown' }];

function fakeBot() {
  const calls = [];
  return { calls, call: async (method, params = {}) => { calls.push({ method, params }); return method === 'getMe' ? { username: 'my_test_bot' } : { message_id: calls.length }; } };
}
const fakeSecrets = { has: () => true, get: async () => '123456:ABC' };
const log = { info() {}, warn() {}, error() {} };

async function reviewItem(db, checks) {
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: getIdea('token-basics').title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const fake = await fakeRenderAndQc(db, item.id, v.id, { checks });
  return { item, version: v, ...fake };
}

test('the shared list holds exactly the checks only he can judge', () => {
  assert.deepEqual([...CREATOR_ONLY_CHECK_IDS].sort(), [
    'creator.avatar_identity', 'creator.delivery', 'creator.payoff', 'creator.visuals', 'creator.voice', 'presenter.review', 'privacy.media',
  ]);
});

test('reviewCaption: any creator-only check makes the review not phone-approvable; phone-safe checks stay approvable', async () => {
  for (const id of CREATOR_ONLY_CHECK_IDS) {
    const db = freshDb();
    try {
      const { item } = await reviewItem(db, [...PHONE_SAFE, manual(id)]);
      assert.equal(reviewCaption(contentDetail(db, item.id)).phoneApprovable, false, `${id} must need the app`);
    } finally { db.close(); }
  }
  const db = freshDb();
  try {
    const { item } = await reviewItem(db, PHONE_SAFE);
    assert.equal(reviewCaption(contentDetail(db, item.id)).phoneApprovable, true, 'a phone-safe check can still be approved from the phone');
  } finally { db.close(); }
});

test('sendReview: with a creator-only check the keyboard has Reject and Feedback only', async () => {
  const db = freshDb();
  try {
    const bot = fakeBot();
    const tg = createTelegramService({ db, secrets: fakeSecrets, getSettings: () => settingsFor(db), log, client: bot });
    const st = await tg.pair();
    await tg.handleUpdate({ update_id: 1, message: { chat: { id: 111, type: 'private' }, text: `/start ${st.pairing.code}` } });
    const { item } = await reviewItem(db, [...PHONE_SAFE, manual('creator.visuals')]);
    assert.equal(await tg.sendReview(item.id), true);
    const kb = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard;
    const texts = kb.flat().map((b) => b.text).join(' ');
    assert.match(texts, /Reject/);
    assert.match(texts, /Feedback/);
    assert.doesNotMatch(texts, /Approve/);
  } finally { db.close(); }
});

test('an old Approve button on a video with creator-only checks changes nothing', async () => {
  const db = freshDb();
  try {
    const bot = fakeBot();
    const tg = createTelegramService({ db, secrets: fakeSecrets, getSettings: () => settingsFor(db), log, client: bot });
    const st = await tg.pair();
    await tg.handleUpdate({ update_id: 1, message: { chat: { id: 111, type: 'private' }, text: `/start ${st.pairing.code}` } });
    const { item, version } = await reviewItem(db, [...PHONE_SAFE, manual('creator.delivery'), manual('creator.visuals')]);
    const qc = db.get('SELECT id FROM qc_reports WHERE version_id = ?', version.id);
    // A button made before the rule existed: written straight into the table, like an old message still on his phone.
    db.run("INSERT INTO telegram_actions (token, action, content_id, version_id, qc_id, created_at) VALUES ('oldtoken00001', 'approve', ?, ?, ?, ?)", item.id, version.id, qc.id, new Date().toISOString());
    await tg.handleUpdate({ callback_query: { id: 'cb', data: 'a:oldtoken00001', message: { message_id: 5, chat: { id: 111 } } } });
    assert.equal(getItem(db, item.id).state, 'review_required', 'still waiting for him');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', item.id).n, 0, 'no approval row');
    assert.ok(bot.calls.some((c) => c.method === 'answerCallbackQuery' && /dashboard|app/i.test(c.params.text)), 'he is told to use the app');
  } finally { db.close(); }
});
