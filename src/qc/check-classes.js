// Which failing quality checks he may accept with his one tick ("I watched this version and it is fine as it is") and
// which must be fixed. ONE table, the single source of truth: OVERRIDABLE (src/qc/override.js) is read from it.
//
//   taste - a measurement of how the video looks or sounds, or a craft rule. His eyes and ears decide: a failing one may
//           be accepted, for this exact version only.
//   hard  - a platform would refuse the file or the post, or publishing it would be unsafe, illegal or misleading:
//           privacy, rights, honesty, AI disclosure, his Human-only rule, a broken or unreadable file. Never accepted.
//
// Every check id a QC report can carry is listed (test/qc-check-classes.test.js scans src/qc, src/critic and the
// fact checks and fails when one is missing). An id that is NOT here is hard: a new check blocks until someone
// classifies it here, with a review. The tick only ever covers checks whose status is 'fail': warnings and manual
// checks keep their own ticks, whatever their class. `why` is plain English: for a hard check the video page shows it
// as the reason no tick is offered.
const taste = (why) => Object.freeze({ kind: 'taste', why });
const hard = (why) => Object.freeze({ kind: 'hard', why });

const PRIVACY = 'Privacy: a person must check it, a tick cannot.';
const HONEST = 'Honesty: the video would state something that is not true or not backed.';
const PLATFORM = 'The platforms refuse this, so the post would fail.';
const BROKEN = 'The video file itself is broken or missing.';
const LOOK = 'How it looks or sounds: your eyes and ears decide.';
const CRAFT = 'A craft rule: you may decide it works as it is.';

export const CHECK_CLASSES = Object.freeze({
  // ---- the file and the platforms' limits (src/qc/checks.js renderChecks) ----
  'video.present': hard(BROKEN),
  'video.format': hard('The file is not the 1080 x 1920 H.264 video with AAC sound that the platforms are sent.'),
  'video.faststart': hard('Instagram refuses an MP4 whose index sits at the end of the file.'),
  'video.size': hard('Instagram refuses a file over 300 MB.'),
  'video.duration': hard('Outside 3 seconds to 3 minutes the platforms refuse the video.'),
  'video.stream_durations': taste(LOOK),
  'audio.intelligible': hard('The sound is almost silent: the narration is missing or broken.'),
  'audio.clipping': taste(LOOK),
  'audio.loudness': taste(LOOK),
  'audio.silence': taste(LOOK),
  'captions.fit': taste(LOOK),
  'captions.match': taste(LOOK),
  'captions.face_clearance': taste(LOOK),
  'slides.fit': taste(LOOK),
  'cuts.frames': taste(LOOK),
  'motion.fit': taste(LOOK),
  'pages.highlights': taste(LOOK),
  'demo.recording_fit': taste(LOOK),
  'moves.warnings': taste(LOOK),
  'edit.ai_skipped': taste(LOOK),
  'recording.quality': taste(LOOK),
  'look.applied': taste(LOOK),
  'facebook.version': taste('The Facebook cut is your call (YouTube and Instagram get the whole video).'),
  'instagram.safe': taste(LOOK),
  'youtube.chapters': taste(CRAFT),
  'assets.rights': hard('Rights: every picture, clip and music track needs recorded usage rights for each platform.'),
  'assets.voice': hard('Rights: the voice licence (and consent for a cloned voice) must be confirmed.'),
  'privacy.media': hard(PRIVACY),
  'privacy.screen_scan': hard(PRIVACY),
  // ---- the script and its metadata (src/qc/checks.js contentChecks) ----
  'package.valid': hard('The script is incomplete, so the titles and captions cannot be sent.'),
  'content.placeholders': hard('The script still has [EDIT] placeholders that would be published.'),
  'metadata.limits': hard(PLATFORM),
  'instagram.caption_hashtags': hard(PLATFORM),
  'privacy.text': hard(PRIVACY),
  'content.links': hard(PRIVACY),
  'disclosure.ai': hard('The platforms require the AI label to be on when AI made the presenter or the clips.'),
  'disclosure.stock': hard('Rights: stock clips must be credited.'),
  'disclosure.voice_match': hard('The descriptions must say truthfully whether the voice is synthetic.'),
  'presenter.review': hard(PRIVACY),
  'claims.sourced': hard(HONEST),
  'claims.rumor': hard(HONEST),
  'claims.attribution': hard(HONEST),
  'claims.prediction': hard(HONEST),
  'claims.numbers': hard(HONEST),
  'claims.quoted': hard(HONEST),
  'claims.dates': hard(HONEST),
  'sources.fresh': hard(HONEST),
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
  'human.only': hard('Your Human-only rule is on: the narration and presenter must be your own recording.'),
  'hook.matches': taste(CRAFT),
  'content.takeaway': taste(CRAFT),
  'content.cta': taste(CRAFT),
  'content.language': taste(CRAFT),
  'content.original_value': taste(CRAFT),
  'content.repeat_story': taste(CRAFT),
  'series.length': taste(CRAFT),
  // ---- the hook, the writing and his delivery (src/qc/hook*.js, spoken.js, run.js, creator-review.js) ----
  'hook.formula': taste(CRAFT),
  'hook.length': taste(CRAFT),
  'hook.opener_style': taste(CRAFT),
  'hook.rehook': taste(CRAFT),
  'hook.title_words': taste(CRAFT),
  'hook.first_frame': taste(CRAFT),
  'hook.first_change': taste(LOOK),
  'title.keyword': taste(CRAFT),
  'writing.human': taste(CRAFT),
  'writing.rhythm': taste(CRAFT),
  'writing.spoken': taste(CRAFT),
  'cta.spoken': taste(CRAFT),
  'narration.matches_script': taste(CRAFT),
  'creator.delivery': taste(LOOK),
  'creator.visuals': taste(LOOK),
  'creator.payoff': taste(CRAFT),
  'creator.voice': taste(LOOK),
  'creator.avatar_identity': hard('A person must confirm the avatar is really you.'),
  // ---- the critic: the finished video measured (src/critic) ----
  'critic.loudness': taste(LOOK),
  'critic.broll': taste(LOOK),
  'critic.story': taste('Script lines missing from the video: you may decide it works without them.'),
  'critic.cover': taste(LOOK),
  'critic.transitions': taste(LOOK),
  'critic.word_ends': taste(LOOK),
  'critic.first_word': taste(CRAFT),
  'critic.first_frame_motion': taste(LOOK),
  'critic.static_stretch': taste(LOOK),
  // ---- motion and change numbers, hints only (src/qc/media-metrics.js) ----
  'audio.true_peak': taste(LOOK),
  'cuts.per_min': taste(LOOK),
  'motion.mean': taste(LOOK),
  'motion.still_run': taste(LOOK),
  'quality.numbers': taste(LOOK),
  'video.black_frames': taste(LOOK),
  // ---- bookkeeping ----
  'cost.summary': taste(CRAFT),
  'qc.unexplained_fail': hard('The report says failed but names no check: run the quality checks again.'),
});

const UNKNOWN = hard('This check is new and not classified yet, so it must be fixed.');

/** { kind, why } of a check id; an id that is not in the table is hard. */
export const checkClass = (id) => (Object.hasOwn(CHECK_CLASSES, id) ? CHECK_CLASSES[id] : UNKNOWN);

/** True when a failing check with this id may be accepted with the tick (taste); false for hard and unknown ids. */
export const isTaste = (id) => checkClass(id).kind === 'taste';
