// The learning loop (src/learning): his words kept and sorted on this PC, rules he confirms, and the guardrails.
// Decoder: his own phrases (reviews 84–104 and this week) must get the right tags, and words it does not know get
// chips, never a guess. Ledger: every source lands once (a second sync adds nothing). Rules: only from the closed
// list, nothing happens before his confirm, undo puts Setup back, protected checks can never be muted. Privacy: his
// words never reach a prompt or a cloud bundle.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decode, normalise } from '../src/learning/decode.js';
import { RULES, PROTECTED_CHECKS } from '../src/learning/registry.js';
import { addFeedback, feedbackFor, pickTag, recordDelivery, syncLedger, tagCounts } from '../src/learning/ledger.js';
import { applyMutes, confirmRule, listRules, mutedChecks, promptLines, seedPack, suggestFromFeedback, undoRule, expireRules, ruleChange } from '../src/learning/rules.js';
import { loadSettings } from '../src/core/settings.js';
import { freshDb, settingsFor } from './helpers.js';

// [what he wrote, the tags it must get]. Phrases from his messages (17–18 Oct) and the notes of reviews 84–104.
const SAID = [
  ['isme voice nhi aye ?', ['audio_missing']],
  ['the unresolved murder case segment appears to be missing', ['story']],
  ['The tips form shown in the original video is also not present in this version', ['story']],
  ['the pacing/speed feels slightly off, and some parts seem to be missing', ['pace_unsure', 'story']],
  ['Please review and fix the video transitions and connections more carefully', ['cut_style']],
  ['was this version created because of the 60-minute limitation?', ['length']],
  ['ye phele se sahi hai', ['good']],
  ['speed thodi off hai', ['pace_unsure']],
  ['1.15x bahut tez laga, rushed', ['pace_down']],
  ['card par safed patti aa rahi hai', ['blank_band']],
  ['baalon ke paas safed lakeer dikh rahi hai', ['edge']],
  ['metaphor nahi chahiye, jo bol raha hu wahi dikhao', ['literal']],
  ['background bookshelf set karna hai achhe se', ['background']],
  ['colour polish, sharper, less noise', ['look_polish']],
  ['cover pe aankh band hai', ['cover_eyes']],
  ['awaaz bahut tez hai', ['audio_loud']],
  ['आवाज़ नहीं आई', ['audio_missing']],
  ['achha hai lekin jod thoda jhatka de raha hai', ['good', 'cut_style']],
  ['hook bahut lamba hai', ['hook_long']],
  ['last word kat gaya', ['word_cut']],
  ['bohot dheema hai, bore ho raha hai', ['pace_up']],
  ['perfect, mast bana hai', ['good']],
];

test('decode: his phrases get the right tags (at least 90 %), and nothing is invented', () => {
  let right = 0;
  const wrong = [];
  for (const [text, want] of SAID) {
    const got = decode(text).tags.map((t) => t.tag).sort();
    if (JSON.stringify(got) === JSON.stringify([...want].sort())) right += 1;
    else wrong.push(`${text}: ${got.join(',') || '-'} (want ${want.join(',')})`);
    for (const g of got) assert.ok(want.includes(g), `invented "${g}" for "${text}"`);
  }
  assert.ok(right / SAID.length >= 0.9, `${right}/${SAID.length}: ${wrong.join(' | ')}`);
});

test('decode: negation in its own clause; unsure wording and unknown words ask with chips; his own sorting wins', () => {
  assert.deepEqual(decode('tez nahi tha').tags, [], '"it was not fast": no pace tag');
  assert.deepEqual(decode('speed thik hai, lekin jod kharab hai').tags.map((t) => t.tag).sort(), ['cut_style', 'good']);
  const unsure = decode('speed thodi off lagi');
  assert.equal(unsure.ask.question, 'The speed: too fast or too slow?');
  assert.deepEqual(unsure.ask.chips.map((c) => c.tag), ['pace_down', 'pace_up']);
  const unknown = decode('kuch samajh nahi aaya video mein');
  assert.deepEqual(unknown.tags, []);
  assert.ok(unknown.ask.chips.length >= 5, 'he is asked, not guessed for');
  const remembered = decode('kuch samajh nahi aaya video mein', { phrases: [{ phrase: normalise('kuch samajh nahi aaya video mein'), tag: 'story' }] });
  assert.deepEqual(remembered.tags.map((t) => [t.tag, t.by]), [['story', 'phrase']]);
  assert.equal(normalise('Bohot TEZ, nhi!'), 'bahut tez nahi');
});

function item(db, settings) {
  return import('../src/content/store.js').then(async ({ createContentItem, addVersion }) => {
    const { packageFromIdea } = await import('../src/scripting/template.js');
    const { getIdea } = await import('../src/research/ideas.js');
    const idea = getIdea('counter-arguments');
    const it = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    const v = addVersion(db, it.id, packageFromIdea(idea, settings), { createdBy: 'template' });
    return { id: it.id, versionId: v.id };
  });
}

test('ledger: every source lands once; a second sync adds nothing; a chip is remembered for next time', async () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const a = await item(db, settings);
    const b = await item(db, settings);
    // Already in the app's tables: a rejection, an approval with a note and ticked checks, a decision, a chat job.
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, note, created_at) VALUES ('apr_r', ?, ?, 'h', 'rejected', 'owner', 'tip form wala hissa gayab hai', '2026-10-17T10:00:00Z')", a.id, a.versionId);
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, note, acknowledged_json, created_at) VALUES ('apr_a', ?, ?, 'h', 'approved', 'owner', 'ye phele se sahi hai', '[\"writing.spoken\"]', '2026-10-17T11:00:00Z')", b.id, b.versionId);
    db.run("INSERT INTO edit_decisions (id, content_id, kind, detail_json, created_at) VALUES ('dec_1', ?, 'layout.split_order', '{\"to\":\"clipTop\"}', '2026-10-17T12:00:00Z')", b.id);
    db.run("INSERT INTO jobs (id, type, status, payload_json, run_after, created_at, updated_at) VALUES ('job_c', 'content.edit_chat', 'succeeded', ?, '2026-10-17T13:00:00Z', '2026-10-17T13:00:00Z', '2026-10-17T13:00:00Z')", JSON.stringify({ contentId: a.id, text: 'point 3 full screen' }));
    const first = syncLedger(db);
    assert.equal(first, 5, 'the rejection, the note, the ticks, the decision and the chat');
    assert.equal(syncLedger(db), 0, 'a second sync adds nothing');
    const rows = feedbackFor(db, a.id);
    assert.deepEqual(rows.map((r) => r.source).sort(), ['chat', 'reject']);
    assert.deepEqual(rows.find((r) => r.source === 'reject').tags.map((t) => t.tag), ['story']);
    assert.deepEqual(feedbackFor(db, b.id).find((r) => r.source === 'qc_tick').detail.checks, ['writing.spoken']);
    // Typed in the feedback box: unknown words ask; his chip is remembered for the same words next time.
    const fb = addFeedback(db, { source: 'box', contentId: b.id, rating: 'meh', text: 'kuch jama nahi' });
    assert.ok(fb.ask, 'unknown words: he is asked');
    pickTag(db, fb.id, 'cut_style');
    const again = addFeedback(db, { source: 'box', contentId: a.id, text: 'kuch jama nahi' });
    assert.deepEqual(again.tags.map((t) => [t.tag, t.by]), [['cut_style', 'phrase']]);
    assert.throws(() => pickTag(db, fb.id, 'not_a_tag'), /offered/);
    assert.throws(() => addFeedback(db, { source: 'box', rating: 'great' }), /up, meh or down/);
    // One delivery row per checked render (the same result twice: one row).
    recordDelivery(db, { contentId: a.id, versionId: a.versionId, renderId: 'rnd_x', result: 'warn', critic: { 'critic.loudness': 'pass' } });
    recordDelivery(db, { contentId: a.id, versionId: a.versionId, renderId: 'rnd_x', result: 'warn', critic: { 'critic.loudness': 'pass' } });
    assert.equal(db.get("SELECT COUNT(*) AS n FROM feedback WHERE source = 'delivery'").n, 1);
    // "gayab" on one video and on another: the story tag counts two videos.
    addFeedback(db, { source: 'box', contentId: b.id, text: 'ek line gayab thi' });
    assert.equal(tagCounts(db).story.videos, 2);
  } finally {
    db.close();
  }
});

test('rules: nothing before his confirm; a setting rule changes Setup and undo puts it back; protected checks are never muted', async () => {
  const db = freshDb();
  try {
    const { loadSettings } = await import('../src/core/settings.js');
    settingsFor(db, { production: { durationMaxSeconds: 60 } });
    const seeded = seedPack(db);
    assert.ok(seeded.includes('story.keep_lines') && seeded.includes('length.max_88'));
    assert.deepEqual(seedPack(db), [], 'the starter pack once');
    assert.deepEqual(promptLines(db), [], 'suggestions do nothing');
    assert.equal(loadSettings(db).settings.production.durationMaxSeconds, 60);
    confirmRule(db, 'story.keep_lines');
    assert.deepEqual(promptLines(db), [RULES['story.keep_lines'].text], 'a confirmed prompt rule gives the registry sentence');
    confirmRule(db, 'length.max_88');
    assert.equal(loadSettings(db).settings.production.durationMaxSeconds, 88, 'confirmed: Setup changed');
    undoRule(db, 'length.max_88');
    assert.equal(loadSettings(db).settings.production.durationMaxSeconds, 60, 'undone: Setup back as it was');
    const rule = listRules(db).find((r) => r.key === 'length.max_88');
    assert.equal(rule.status, 'refuted');
    assert.deepEqual(rule.history.map((h) => h.to), ['candidate', 'confirmed', 'refuted'], 'every change is in its history');
    assert.throws(() => confirmRule(db, 'make.everything.pass'), /Rule/);
    // Mutes: only a warning, only one not protected.
    confirmRule(db, 'qc.mute.writing_spoken');
    const muted = mutedChecks(db);
    const checks = [
      { id: 'writing.spoken', status: 'warn', detail: 'a line ends without a verb' },
      { id: 'privacy.media', status: 'warn', detail: 'look at the screenshot' },
      { id: 'creator.voice', status: 'manual', detail: 'listen to it' },
    ];
    const out = applyMutes(checks, new Map([...muted, ['privacy.media', 'x'], ['creator.voice', 'x']]));
    assert.equal(out[0].status, 'pass');
    assert.match(out[0].detail, /Noted by your rule/);
    assert.equal(out[1].status, 'warn', 'a protected check is never muted');
    assert.equal(out[2].status, 'manual', 'a manual check is never ticked by a rule');
    for (const r of Object.values(RULES).filter((x) => x.kind === 'qc_mute')) assert.ok(!PROTECTED_CHECKS.has(r.check), `${r.check} is protected`);
    // Suggestions he leaves alone expire.
    db.run("UPDATE learned_rules SET expires_at = '2000-01-01T00:00:00Z' WHERE status = 'candidate'");
    assert.ok(expireRules(db).length >= 1);
  } finally {
    db.close();
  }
});

test('rules from feedback: a point that comes up on two videos is suggested, not used', async () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const a = await item(db, settings);
    const b = await item(db, settings);
    addFeedback(db, { source: 'box', contentId: a.id, text: 'jod thik nahi lage' });
    assert.deepEqual(suggestFromFeedback(db), [], 'one video is not enough');
    addFeedback(db, { source: 'telegram', contentId: b.id, text: 'transitions kharab hain' });
    const added = suggestFromFeedback(db);
    assert.ok(added.includes('cuts.clean'), JSON.stringify(added));
    assert.deepEqual(promptLines(db), [], 'suggested, not used');
  } finally {
    db.close();
  }
});

test('privacy: his words never reach a prompt or a cloud bundle', async () => {
  const db = freshDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-learn-'));
  try {
    const settings = settingsFor(db, {});
    const a = await item(db, settings);
    const SECRET = 'mera-niji-shabd tip form gayab jod kharab';
    addFeedback(db, { source: 'box', contentId: a.id, text: SECRET });
    seedPack(db);
    for (const key of ['story.keep_lines', 'cuts.clean']) confirmRule(db, key);
    const { editPreferences } = await import('../src/analytics/edit-learning.js');
    const lines = editPreferences(db);
    assert.ok(lines.includes(RULES['cuts.clean'].text), 'confirmed rules reach the prompts as their own sentences');
    assert.ok(!lines.join(' ').includes('mera-niji-shabd'), 'his words do not');
    // A chat change keeps his words as the version's note ("Chat: ..."), and a state change can repeat it as the
    // video's reason: neither goes with the render to the cloud (19 Oct, security review).
    const { addVersion, currentVersion } = await import('../src/content/store.js');
    addVersion(db, a.id, currentVersion(db, a.id).package, { createdBy: 'owner', note: 'Chat: giraffe-77 wali line hata do' });
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', 'Chat: giraffe-77 wali line hata do', a.id);
    const { buildCloudBundle } = await import('../src/cloud/bundle.js');
    await buildCloudBundle({ db, settings, contentIds: [a.id], dir });
    const job = fs.readFileSync(path.join(dir, 'job.json'), 'utf8');
    assert.ok(!job.includes('mera-niji-shabd'), 'nor the cloud job');
    assert.ok(!job.includes('giraffe-77'), 'nor a chat change\'s note');
    const sent = JSON.parse(job).jobs[0];
    assert.deepEqual([sent.version.change_note, sent.item.state_reason], [null, null]);
    assert.equal(sent.item.title, db.get('SELECT title FROM content_items WHERE id = ?', a.id).title, 'what the render reads stays');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('guardrails: a noted warning still stops auto-publishing; the phone cannot change rules; odd input is refused fast', async () => {
  const { checksNeedingHuman } = await import('../src/jobs/handlers.js');
  const noted = applyMutes([{ id: 'writing.spoken', status: 'warn', detail: 'x' }], new Map([['writing.spoken', 'qc.mute.writing_spoken']]));
  assert.equal(noted[0].status, 'pass');
  assert.deepEqual(checksNeedingHuman(noted).map((c) => c.id), ['writing.spoken'], 'noted for him, still a human decision for auto-publish');
  const { phoneBlocked } = await import('../src/web/phone.js');
  assert.ok(phoneBlocked('POST', '/api/learning/rules/length.max_88/confirm'));
  assert.ok(phoneBlocked('POST', '/api/learning/rules/length.max_88/undo'));
  assert.ok(phoneBlocked('POST', '/api/learning/seed'));
  assert.ok(!phoneBlocked('POST', '/api/content/cnt_1/feedback'), 'feedback from the phone is fine');
  // A long run of invisible joiners decodes at once (it used to block the app for seconds).
  const started = Date.now();
  decode(`${'\u200d'.repeat(1990)}कaक`);
  assert.ok(Date.now() - started < 300, `${Date.now() - started} ms`);
  // Names of built-in object properties are not tags or spelling variants.
  assert.deepEqual(decode('constructor toString __proto__').tags, []);
  const db = freshDb();
  try {
    settingsFor(db, {});
    const fb = addFeedback(db, { source: 'box', text: 'kuch alag sa' });
    for (const bad of ['__proto__', 'constructor', 'toString']) assert.throws(() => pickTag(db, fb.id, bad), /offered/);
    db.run("UPDATE feedback SET tags_json = '[{\"tag\":\"__proto__\"},{\"tag\":\"story\"}]' WHERE id = ?", fb.id);
    assert.doesNotThrow(() => tagCounts(db));
    assert.equal(Object.prototype.feedback, undefined, 'Object.prototype untouched');
  } finally {
    db.close();
  }
});

test('rules, param kind: his pace and pauses move one step per confirm, never past their limits, and undo puts them back', async () => {
  const { loadSettings } = await import('../src/core/settings.js');
  const { settingRulesIn } = await import('../src/learning/rules.js');
  const { scaledRules, RULES: CUT } = await import('../src/edit/cut.js');
  const db = freshDb();
  settingsFor(db, {});
  assert.equal(loadSettings(db).settings.aiEdit.speed, 1);
  confirmRule(db, 'edit.pace_faster');
  assert.equal(loadSettings(db).settings.aiEdit.speed, 1.02, 'one step faster');
  assert.deepEqual(settingRulesIn(db, 'aiEdit').map((r) => r.key), ['edit.pace_faster'], 'the join names the rule that shaped it');
  undoRule(db, 'edit.pace_faster');
  assert.equal(loadSettings(db).settings.aiEdit.speed, 1, 'undone: as recorded again');
  // Never slower than as recorded: the step has nowhere to go.
  assert.throws(() => confirmRule(db, 'edit.pace_slower'), /as far as it goes/);
  confirmRule(db, 'edit.pauses_shorter');
  assert.equal(loadSettings(db).settings.aiEdit.pauseScale, 0.9);
  const shorter = scaledRules(0.9);
  assert.ok(Math.abs(shorter.face.keep - CUT.face.keep * 0.9) < 1e-9 && Math.abs(shorter.broll.long - CUT.broll.long * 0.9) < 1e-9);
  assert.equal(scaledRules(9).face.keep, CUT.face.keep * 1.4, 'the scale never leaves its hard limits');
  assert.ok(Object.values(RULES).filter((r) => r.kind === 'param').every((r) => Array.isArray(r.limits) && Number.isFinite(r.step)), 'every param rule has a step and hard limits');
});

test('a rule that changes a setting says the old and the new value before the press, and what turning it off puts back', () => {
  const db = freshDb('rule-change');
  try {
    settingsFor(db, {});
    const before = loadSettings(db).settings.production.durationMaxSeconds;
    assert.deepEqual(ruleChange(db, 'length.max_88'), { path: 'production.durationMaxSeconds', from: before, to: 88 });
    confirmRule(db, 'length.max_88');
    assert.deepEqual(ruleChange(db, 'length.max_88'), { path: 'production.durationMaxSeconds', from: 88, to: before }, 'on: what Turn off puts back');
    undoRule(db, 'length.max_88');
    assert.deepEqual(ruleChange(db, 'length.max_88'), { path: 'production.durationMaxSeconds', from: before, to: 88 });
    const speed = loadSettings(db).settings.aiEdit.speed;
    const next = ruleChange(db, 'edit.pace_faster');
    confirmRule(db, 'edit.pace_faster');
    assert.equal(loadSettings(db).settings.aiEdit.speed, next.to, 'a step rule does exactly what it said');
    assert.equal(next.from, speed);
    assert.equal(ruleChange(db, 'cuts.clean'), null, 'a rule that changes no setting');
    assert.equal(ruleChange(db, 'no.such'), null);
  } finally {
    db.close();
  }
});
