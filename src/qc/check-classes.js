// Which failing quality checks he may accept with his one tick ("I watched this version and it is fine as it is") and
// which must be fixed. ONE table, the single source of truth: OVERRIDABLE (src/qc/override.js) is read from it.
//
//   taste - a check that CAN fail today and measures how the video looks or sounds, or a craft rule. His eyes and ears
//           decide: a failing one may be accepted, for this exact version only.
//   hard  - everything else: a platform would refuse the file or the post, or publishing it would be unsafe, illegal or
//           misleading (privacy, rights, honesty, AI disclosure, his Human-only rule, a broken or unreadable file); and
//           every check that only warns or asks for his own tick today, so that one which starts failing one day blocks
//           until someone classifies it here, with a review.
//   owner_review - privacy.media only: never covered by the tick, cleared only by his explicit look at each flagged
//           screen (src/qc/privacy-confirm.js), bound to the render and the finding like the tick.
//   finding - decided per finding (sources.fresh: only his own "older than N days" limit is taste).
//
// Every check id a QC report can carry is listed (test/qc-check-classes.test.js scans src/qc, src/critic and the
// fact checks, fails when one is missing, and checks every taste row has a real fail path). An id that is NOT here is
// hard. The tick only ever covers checks whose status is 'fail': warnings and manual checks keep their own ticks,
// whatever their class. `why` is plain English: for a hard check the video page shows it as the reason no tick is offered.
const taste = (why) => Object.freeze({ kind: 'taste', why });
const hard = (why) => Object.freeze({ kind: 'hard', why });
// A row decided by what the check found: decide(check) returns taste or hard. Without a finding to read, it is hard.
const byFinding = (decide) => Object.freeze({ kind: 'finding', decide });
// owner_review: hard for the tick, and satisfiable ONLY by its own explicit confirmation on the video page (privacy.media:
// "I looked at the flagged moments and nothing private is shown", src/qc/privacy-confirm.js). No other check has one.
const ownerReview = (why) => Object.freeze({ kind: 'owner_review', why });

// sources.fresh: ONLY "Source(s) s1, s3 are older than 7 days. Every source was re-checked in the last 24h." is his own limit
// (Setup → research), so his eyes decide. Old news that was NOT re-checked (the age fail hides that warning, src/qc/checks.js),
// a missing, unverifiable, changed, removed or disputed source, a report written before the re-check sentence, or a finding of
// any other shape, is hard.
const SOURCE_AGE = /^Source\(s\) [\w-]+(?:, [\w-]+)* are older than \d{1,4} days\. Every source was re-checked in the last \d{1,5}h\.$/;
const AGE_LIMIT = taste('The news is older than your own limit in Setup; you may decide it still holds.');

const PRIVACY = 'Privacy: a person must check it, a tick cannot.';
const HONEST = 'Honesty: the video would state something that is not true or not backed.';
const PLATFORM = 'The platforms refuse this, so the post would fail.';
const BROKEN = 'The video file itself is broken or missing.';
const LOOK = 'How it looks or sounds: your eyes and ears decide.';
const CRAFT = 'A craft rule: you may decide it works as it is.';
// A check that never blocks today (a warning, or a check you tick yourself): if it ever fails, it is fixed, not ticked.
const WARN_ONLY = 'This check only warns or asks you to look today; if it ever blocks, it must be fixed.';

export const CHECK_CLASSES = Object.freeze({
  // ---- taste: can fail today, and only his eyes and ears can say whether it matters ----
  'audio.clipping': taste(LOOK),
  'captions.fit': taste(LOOK),
  'captions.followed': hard('A hand-made caption was left out or may stand on other words: it has to be looked at and saved again.'),
  'captions.face_clearance': taste(LOOK),
  'slides.fit': taste(LOOK),
  'critic.loudness': taste(LOOK),
  'critic.broll': taste(LOOK),
  'hook.matches': taste(CRAFT),
  'content.takeaway': taste(CRAFT),
  'content.cta': taste(CRAFT),
  'series.length': taste(CRAFT),
  // ---- hard: the file and the platforms' limits (src/qc/checks.js renderChecks) ----
  'video.present': hard(BROKEN),
  'video.format': hard('The file is not the 1080 x 1920 H.264 video with AAC sound that the platforms are sent.'),
  'video.faststart': hard('Instagram refuses an MP4 whose index sits at the end of the file.'),
  'video.size': hard('Instagram refuses a file over 300 MB.'),
  'video.duration': hard('Outside 3 seconds to 3 minutes the platforms refuse the video.'),
  'video.stream_durations': hard('Sound and picture must end together, or the last frame freezes on the platforms.'),
  'audio.intelligible': hard('The sound is almost silent: the narration is missing or broken.'),
  'instagram.safe': hard(PLATFORM),
  'facebook.version': hard('Facebook takes 90 seconds at most: the Facebook version is confirmed with its own button.'),
  'metadata.limits': hard(PLATFORM),
  'instagram.caption_hashtags': hard(PLATFORM),
  'youtube.chapters': hard(PLATFORM),
  // ---- hard: privacy, rights, AI labels and his own rules ----
  'privacy.media': ownerReview('Privacy: look at each flagged screen yourself and confirm nothing private is shown.'),
  'privacy.screen_scan': hard(PRIVACY),
  'privacy.text': hard(PRIVACY),
  'content.links': hard(PRIVACY),
  'presenter.review': hard(PRIVACY),
  'assets.rights': hard('Rights: every picture, clip and music track needs recorded usage rights for each platform.'),
  'assets.voice': hard('Rights: the voice licence (and consent for a cloned voice) must be confirmed.'),
  'disclosure.stock': hard('Rights: stock clips must be credited.'),
  'disclosure.ai': hard('The platforms require the AI label to be on when AI made the presenter or the clips.'),
  'disclosure.voice_match': hard('The descriptions must say truthfully whether the voice is synthetic.'),
  'human.only': hard('Your Human-only rule is on: record the narration yourself, or switch the rule off in Settings (only you can).'),
  'creator.voice': hard('A person must confirm the voice is really yours.'),
  'creator.avatar_identity': hard('A person must confirm the avatar is really you.'),
  // ---- hard: honesty, and what the video says matching the script ----
  'claims.sourced': hard(HONEST),
  'claims.rumor': hard(HONEST),
  'claims.attribution': hard(HONEST),
  'claims.prediction': hard(HONEST),
  'claims.numbers': hard(HONEST),
  'post.facts': hard(HONEST),
  'claims.quoted': hard(HONEST),
  'claims.dates': hard(HONEST),
  'sources.fresh': byFinding((c) => (SOURCE_AGE.test(String(c?.detail ?? '')) ? AGE_LIMIT : hard(HONEST))),
  'sources.verified': hard(HONEST),
  'facts.onscreen': hard(HONEST),
  'facts.spoken': hard(HONEST),
  'facts.pack': hard(HONEST),
  'motion.quotes': hard(HONEST),
  'motion.quote_who': hard(HONEST),
  'content.no_fake_experience': hard(HONEST),
  'demo.present': hard(HONEST),
  'demo.real': hard(HONEST),
  'language.hype': hard('Exaggerated promises ("guaranteed", "get rich") mislead viewers and break platform rules.'),
  'content.original_value': hard('A person must confirm the video adds something of its own, not a restated announcement.'),
  'cta.spoken': hard('The call to action in the script must be said or shown.'),
  'narration.matches_script': hard('What is said must match the script it was checked against.'),
  'captions.match': hard('The captions must show the words that are spoken.'),
  // Script lines missing from the video: a missing line may carry a claim, a hedge, an attribution or a disclosure, and
  // the finding does not say which scene each line came from, so it is never ticked away.
  'critic.story': hard('A missing script line may carry a claim, a source or a label, so put it back or leave it out on purpose.'),
  // ---- hard: a broken script, and every check that never blocks today (warnings and checks he ticks himself) ----
  'package.valid': hard('The script is incomplete, so the titles and captions cannot be sent.'),
  'content.placeholders': hard('The script still has [EDIT] placeholders that would be published.'),
  'audio.loudness': hard(WARN_ONLY),
  'audio.silence': hard(WARN_ONLY),
  'cuts.frames': hard(WARN_ONLY),
  'motion.fit': hard(WARN_ONLY),
  'pages.highlights': hard(WARN_ONLY),
  'demo.recording_fit': hard(WARN_ONLY),
  'moves.warnings': hard(WARN_ONLY),
  'edit.ai_skipped': hard(WARN_ONLY),
  'edit.over_words': hard('A clip or picture you put over your words is not in this video: choose another one or take it off.'),
  'recording.quality': hard(WARN_ONLY),
  'recording.unheard': hard(WARN_ONLY),
  'effects.missing': hard(WARN_ONLY),
  'captions.long': hard(WARN_ONLY),
  'captions.gaps': hard(WARN_ONLY),
  'look.applied': hard(WARN_ONLY),
  'content.language': hard(WARN_ONLY),
  'content.repeat_story': hard(WARN_ONLY),
  'hook.formula': hard(WARN_ONLY),
  'hook.length': hard(WARN_ONLY),
  'hook.early_value': hard(WARN_ONLY),
  'hook.opener_style': hard(WARN_ONLY),
  'hook.rehook': hard(WARN_ONLY),
  'hook.title_words': hard(WARN_ONLY),
  'hook.first_frame': hard(WARN_ONLY),
  'hook.first_change': hard(WARN_ONLY),
  'title.keyword': hard(WARN_ONLY),
  'writing.human': hard(WARN_ONLY),
  'writing.rhythm': hard(WARN_ONLY),
  'writing.spoken': hard(WARN_ONLY),
  'facts.page': hard(WARN_ONLY),
  'creator.delivery': hard(WARN_ONLY),
  'creator.visuals': hard(WARN_ONLY),
  'creator.payoff': hard(WARN_ONLY),
  'critic.cover': hard(WARN_ONLY),
  'critic.transitions': hard(WARN_ONLY),
  'critic.word_ends': hard(WARN_ONLY),
  'critic.first_word': hard(WARN_ONLY),
  'critic.first_frame_motion': hard(WARN_ONLY),
  'critic.static_stretch': hard(WARN_ONLY),
  'audio.true_peak': hard(WARN_ONLY),
  'cuts.per_min': hard(WARN_ONLY),
  'motion.mean': hard(WARN_ONLY),
  'motion.still_run': hard(WARN_ONLY),
  'quality.numbers': hard(WARN_ONLY),
  'video.black_frames': hard(WARN_ONLY),
  'cost.summary': hard(WARN_ONLY),
  'qc.unexplained_fail': hard('The report says failed but names no check: run the quality checks again.'),
});

const UNKNOWN = hard('This check is new and not classified yet, so it must be fixed.');

const rowOf = (id) => (typeof id === 'string' && Object.hasOwn(CHECK_CLASSES, id) ? CHECK_CLASSES[id] : UNKNOWN);

/** { kind: 'taste' | 'hard' | 'owner_review', why } of one check as it was found (a finding row reads check.detail); unknown ids are hard. */
export const classOf = (check) => {
  const row = rowOf(check?.id);
  return row.kind === 'finding' ? row.decide(check) : row;
};

/** { kind, why } of a check id with no finding to read: a finding row is hard here. An id not in the table is hard. */
export const checkClass = (id) => classOf({ id, detail: '' });

/**
 * The checks only he can judge by watching the exact video (creator review, presenter review, the screen confirmation).
 * No phone button, auto-publish rule or other reviewer may acknowledge them: one list, read by Telegram and by approve().
 */
export const CREATOR_ONLY_CHECK_IDS = Object.freeze([
  'creator.visuals', 'creator.payoff', 'creator.delivery', 'creator.voice', 'creator.avatar_identity', 'presenter.review', 'privacy.media',
]);

/** True when a failing check with this id is taste whatever it found; false for hard, finding-dependent and unknown ids. */
export const isTaste = (id) => checkClass(id).kind === 'taste';
