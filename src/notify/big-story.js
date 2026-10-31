// Telegram "badi khabar": one message when a story enters the Ideas big-story lane (src/research/story.js bigStory: a
// personal-AI-agent launch, or since 29 Oct a big lab's AI-model launch, that 3+ trusted outlets covered within 48 h;
// the lane is public/js/picks.js bigStoryLane).
// 25 Oct 2026: the Dots and Muse launches expired before he ever saw them, so the phone says it the first time.
//   - which: candidate topics with demand.bigStory that he has not seen yet (bigStory.seenAt: the Ideas page listed it);
//   - once per story: the dedup row `bigstory:{story key}` in health_alerts (the Doctor / pulse pattern), claimed BEFORE
//     the send, so two topics of one story, a second tick or a crash mid-send never send it twice;
//   - a failed send is noted once (the row says 'failed', one log line) and not retried; the other stories still go;
//   - called from the Telegram alert tick (src/notify/telegram.js), which runs only while Telegram is paired and on.
// The research job itself never sends anything, so a Telegram problem can never fail it.
import { BIG_STORY_HOURS } from '../research/story.js';
import { tgEscape as e } from './telegram-api.js';
import { nowIso, parseJson } from '../core/util.js';
import { PORT } from '../config.js';

const SOURCE = 'bigstory';
const MAX_PER_TICK = 3;
const TITLE_MAX = 160;

const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** The lane's stories he has not seen: [{ id, title, key, bigStory }], most outlets first. */
export function unseenBigStories(db) {
  const rows = db.all(`SELECT id, title, demand_json FROM topics WHERE status = 'candidate'
    AND json_extract(CASE WHEN json_valid(demand_json) THEN demand_json END, '$.bigStory.lane') IS NOT NULL`);
  return rows
    .map((t) => ({ t, d: parseJson(t.demand_json, {}) ?? {} }))
    .filter(({ d }) => d.bigStory && !d.bigStory.seenAt)
    .map(({ t, d }) => ({ id: t.id, title: t.title, key: d.story?.key || t.id, bigStory: d.bigStory }))
    .sort((a, b) => (b.bigStory.outlets ?? 0) - (a.bigStory.outlets ?? 0));
}

/** The message (Telegram HTML): the title, why it is big, and the link to Ideas. */
export function bigStoryText({ title, bigStory }) {
  const outlets = Number(bigStory?.outlets) || 0;
  return [
    `🔔 <b>Big story</b>: <b>${e(clip(String(title ?? ''), TITLE_MAX))}</b>`,
    `Why it matters: ${outlets} trusted outlets covered it within ${BIG_STORY_HOURS} h — ${e(bigStory?.lane ?? '')} launch (big story lane).`,
    `<a href="http://localhost:${PORT}/#/research">Open in Ideas</a>`,
  ].join('\n');
}

/** One message per new story in the lane; never throws (a failed send is noted once and the next story still goes). */
export async function sendBigStoryAlerts(db, sendFn, { log } = {}) {
  let sent = 0;
  for (const story of unseenBigStories(db)) {
    if (sent >= MAX_PER_TICK) break;
    const id = `${SOURCE}:${story.key}`;
    const claimed = Number(db.run('INSERT OR IGNORE INTO health_alerts (id, source, status, sent_at) VALUES (?, ?, ?, ?)', id, SOURCE, 'sending', nowIso()).changes ?? 0);
    if (!claimed) continue;
    try {
      await sendFn(bigStoryText(story));
      db.run("UPDATE health_alerts SET status = 'sent', sent_at = ? WHERE id = ?", nowIso(), id);
      sent += 1;
    } catch (err) {
      try { db.run("UPDATE health_alerts SET status = 'failed' WHERE id = ?", id); } catch { /* best effort: the claimed row already stops a resend */ }
      log?.warn?.('badi khabar Telegram alert failed (not retried; the story is in Ideas)', { story: story.key, error: String(err?.message ?? err).slice(0, 200) }); // hinglish-ok: internal log label, not shown to user
    }
  }
  return { sent };
}
