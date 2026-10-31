// Feedback from the phone (Telegram 💬 under a review video): the next message he sends is kept in the ledger,
// sorted on this PC; /skip keeps nothing; Approve and Reject stay where they were. Telegram is SIMULATED.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { feedbackFor } from '../src/learning/ledger.js';

function fakeBot() {
  const calls = [];
  return { calls, call: async (method, params = {}) => { calls.push({ method, params }); return method === 'getMe' ? { username: 'my_test_bot' } : { message_id: calls.length }; } };
}
const fakeSecrets = { has: () => true, get: async () => '123456:ABC' };
const log = { info() {}, warn() {}, error() {} };

test('telegram feedback: 💬 asks, his next message is kept and sorted; /skip keeps nothing', async () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    const bot = fakeBot();
    const tg = createTelegramService({ db, secrets: fakeSecrets, getSettings: () => settingsFor(db), log, client: bot });
    const st = await tg.pair();
    const msg = (text, chatId = 111) => ({ update_id: 1, message: { chat: { id: chatId, type: 'private' }, text } });
    const cb = (data, chat = 111) => ({ callback_query: { id: 'cb', data, message: { message_id: 5, chat: { id: chat } } } });
    await tg.handleUpdate(msg(`/start ${st.pairing.code}`));
    const item = createContentItem(db, { title: getIdea('token-basics').title, series: 'ai-in-30', pillar: 'tutorial' });
    const v = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
    await fakeRenderAndQc(db, item.id, v.id);
    assert.equal(await tg.sendReview(item.id), true);
    const kb = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard;
    assert.match(kb[0].map((b) => b.text).join(' '), /Reject/, 'Approve and Reject stay in the first row');
    const fbBtn = kb[1][0];
    assert.match(fbBtn.text, /Feedback/);
    await tg.handleUpdate(cb(fbBtn.callback_data, 999));
    assert.equal(feedbackFor(db, item.id).length, 0, 'a button from another chat does nothing');
    await tg.handleUpdate(cb(fbBtn.callback_data));
    assert.match(bot.calls.filter((c) => c.method === 'sendMessage').at(-1).params.text, /What did you think of/);
    await tg.handleUpdate(msg('speed thodi off lagi aur ek line gayab hai'));
    const [fb] = feedbackFor(db, item.id);
    assert.equal(fb.source, 'telegram');
    assert.equal(fb.text, 'speed thodi off lagi aur ek line gayab hai');
    assert.deepEqual(fb.tags.map((t) => t.tag).sort(), ['pace_unsure', 'story']);
    assert.match(bot.calls.filter((c) => c.method === 'sendMessage').at(-1).params.text, /pick a tag/, 'unsure words: he is pointed to the chips');
    assert.equal(getItem(db, item.id).state, 'review_required', 'feedback never approves or rejects');
    await tg.handleUpdate(cb(fbBtn.callback_data));
    assert.ok(bot.calls.some((c) => c.method === 'answerCallbackQuery' && /already used/.test(c.params.text)), 'the button is single-use');
    // A fresh review message: /skip keeps nothing.
    await tg.sendReview(item.id);
    const again = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard[1][0];
    await tg.handleUpdate(cb(again.callback_data));
    await tg.handleUpdate(msg('/skip'));
    assert.equal(feedbackFor(db, item.id).length, 1);
  } finally {
    db.close();
  }
});

test('telegram: Reject then 💬 Feedback: his words are feedback, never a reason to reject (and the reverse asks why)', async () => {
  // Security review, 18 Oct: with both questions open, his feedback text rejected the video.
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    const bot = fakeBot();
    const tg = createTelegramService({ db, secrets: fakeSecrets, getSettings: () => settingsFor(db), log, client: bot });
    const st = await tg.pair();
    const msg = (text) => ({ update_id: 1, message: { chat: { id: 111, type: 'private' }, text } });
    const cb = (data) => ({ callback_query: { id: 'cb', data, message: { message_id: 5, chat: { id: 111 } } } });
    await tg.handleUpdate(msg(`/start ${st.pairing.code}`));
    const item = createContentItem(db, { title: getIdea('token-basics').title, series: 'ai-in-30', pillar: 'tutorial' });
    const v = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
    await fakeRenderAndQc(db, item.id, v.id);
    await tg.sendReview(item.id);
    const kb = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard;
    const rejectBtn = kb[0].find((b) => /Reject/.test(b.text));
    await tg.handleUpdate(cb(rejectBtn.callback_data));
    await tg.handleUpdate(cb(kb[1][0].callback_data));
    await tg.handleUpdate(msg('colour thoda dull hai, baaki theek'));
    assert.equal(getItem(db, item.id).state, 'review_required', 'not rejected');
    assert.equal(feedbackFor(db, item.id)[0].text, 'colour thoda dull hai, baaki theek');
    // Feedback first, then Reject: the reason goes to the rejection.
    await tg.sendReview(item.id);
    const kb2 = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard;
    await tg.handleUpdate(cb(kb2[1][0].callback_data));
    await tg.handleUpdate(cb(kb2[0].find((b) => /Reject/.test(b.text)).callback_data));
    await tg.handleUpdate(msg('hook dheema hai'));
    assert.equal(getItem(db, item.id).state, 'rejected');
    assert.equal(feedbackFor(db, item.id).filter((f) => f.source === 'telegram').length, 1, 'no second feedback row');
  } finally {
    db.close();
  }
});
