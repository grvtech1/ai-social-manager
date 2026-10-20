// What the app can learn from him: a closed list. A rule exists only if it is named here, with the sentence that
// goes into a prompt (written here, never his own words: his feedback text never goes to any AI, his decision of
// 18 Oct), the QC warning it may mute, or the Setup value it may change, within hard limits. Nothing learned
// approves a video, ticks a manual check, changes Human-only, or loosens a fail.

/** The tags the decoder (decode.js) gives his words: what he is talking about, and which way. */
export const TAGS = Object.freeze({
  story: 'a part of the story missing',
  pace_down: 'too fast or rushed',
  pace_up: 'too slow or dragging',
  pace_unsure: 'the speed feels off (faster or slower?)',
  cut_style: 'the joins and transitions',
  edge: 'a line or edge round the cut-out',
  blank_band: 'an empty or white band on a card',
  literal: 'B-roll that is not literal',
  audio_missing: 'no voice or sound',
  audio_loud: 'too loud',
  audio_quiet: 'too quiet',
  word_cut: 'a word cut off',
  cover_eyes: 'eyes closed on the cover',
  hook_face: 'his face on the hook',
  hook_long: 'the hook too long',
  look_polish: 'colour, sharpness, noise',
  background: 'the background',
  layout: 'which half shows what',
  length: 'the video too long or cut too short',
  good: 'he liked it',
});

/**
 * The rules. kind: 'prompt' (a sentence for the storyboard and take prompts; with stage 'script', for the script
 * writer too), 'qc_mute' (a QC warning he always ticks, shown as noted instead), 'setting' (a Setup value, changed on
 * his confirm and put back on undo), 'param' (a number in Setup moved one step on his confirm, never past its hard
 * limits, put back on undo), 'note' (a lesson of his own results, shown with his rules; it changes nothing by itself).
 * from: the tags that suggest it (experiments suggest theirs: src/learning/experiments-live.js). seed: in the starter
 * pack he can confirm in one go.
 */
export const RULES = Object.freeze({
  'story.keep_lines': { kind: 'prompt', from: ['story', 'length'], seed: true, text: 'Never leave a line of his script out of the video; if the video must be shorter, ask him which line goes.' },
  'pace.natural': { kind: 'prompt', from: ['pace_down'], seed: true, text: 'Keep his natural pace: never speed his voice up past 1.05x, and keep the pauses between his sentences (at least 0.25 s).' },
  'cuts.clean': { kind: 'prompt', from: ['cut_style'], seed: true, text: 'Change pictures with clean cuts: no crossfades, no see-through overlaps between two pictures.' },
  'takes.same_piece': { kind: 'prompt', from: ['cut_style'], seed: true, text: 'Keep a line from one take in one piece; join takes only between sentences.' },
  'broll.literal': { kind: 'prompt', from: ['literal'], seed: true, text: 'B-roll shows literally what he is saying (the real page, the real thing); never a metaphor.' },
  'hook.face': { kind: 'prompt', from: ['hook_face'], seed: true, text: 'Open the video on his face for the hook.' },
  'hook.short': { kind: 'prompt', stage: 'script', from: ['hook_long'], seed: true, text: 'Keep the hook line to 10 words or fewer when he records it himself.' },
  // What his experiments find (src/learning/experiments-live.js): the opening for the script writer, and lessons.
  'hook.benefit_first': { kind: 'prompt', stage: 'script', from: [], seed: false, text: 'Open with what the viewer gains or saves, in 8 words or fewer; names of companies or models come only after that.' },
  'hook.surprise_first': { kind: 'prompt', stage: 'script', from: [], seed: false, text: 'Open with the most surprising true fact of the story, in 8 words or fewer; names of companies or models come only after that.' },
  // (Notes are only shown to him, so they are in his words' language; prompt rules stay English for the writer.)
  'presenter.face_more': { kind: 'note', from: [], seed: false, text: 'Apne chehre wale videos zyada banao: aapke numbers mein aapka chehra pehle 3 second mein AI awaaz se zyada log rokta hai.' },
  'presenter.ai_more': { kind: 'note', from: [], seed: false, text: 'Aapke numbers mein AI awaaz wale videos pehle 3 second mein chehre jitne ya zyada log rokte hain: inhe banate raho.' },
  'topic.problem_fix': { kind: 'note', from: [], seed: false, text: '"Problem → fix" videos (jo problem log search karte hain, aur uska fix) news se zyada banao: aapke numbers mein ye zyada views laate hain.' },
  'topic.news': { kind: 'note', from: [], seed: false, text: 'Aapke numbers mein news videos "problem → fix" se zyada views laate hain: news ko mix mein rakho.' },
  'qc.mute.writing_spoken': { kind: 'qc_mute', from: [], seed: true, check: 'writing.spoken', text: 'On Hinglish scripts, the "every line ends on a verb" warning is noted, not asked.' },
  // Craft warnings his QC ticks may show he leaves as they are (src/learning/calibrate.js suggests them from the
  // videos he approved). Never a check of honesty, rights or privacy: those are always asked.
  'qc.mute.hook_formula': { kind: 'qc_mute', from: [], seed: false, check: 'hook.formula', text: 'The "hook talks to the viewer, has stakes, opens a loop" warning is noted, not asked: you leave it as it is.' },
  'qc.mute.hook_length': { kind: 'qc_mute', from: [], seed: false, check: 'hook.length', text: 'The hook-length warning is noted, not asked: you leave it as it is.' },
  'qc.mute.hook_first_frame': { kind: 'qc_mute', from: [], seed: false, check: 'hook.first_frame', text: 'The first-frame warning (face or movement, promise on screen, no greeting) is noted, not asked: you leave it as it is.' },
  'qc.mute.title_keyword': { kind: 'qc_mute', from: [], seed: false, check: 'title.keyword', text: 'The "topic in the first 40 characters of the YouTube title" warning is noted, not asked: you leave it as it is.' },
  'qc.mute.writing_human': { kind: 'qc_mute', from: [], seed: false, check: 'writing.human', text: 'The script-phrasing warning is noted, not asked: you leave it as it is.' },
  'qc.mute.recording_quality': { kind: 'qc_mute', from: [], seed: false, check: 'recording.quality', text: 'Advice on the recording itself (light, lens, sound) is noted, not asked: it is for your next take.' },
  'length.max_88': { kind: 'setting', from: ['story', 'length'], seed: true, path: ['production', 'durationMaxSeconds'], value: 88, limits: [60, 90], text: 'His videos may run up to 88 s (Facebook Reels stop at 90 s).' },
  'layout.clip_top': { kind: 'setting', from: ['layout'], seed: false, path: ['presenter', 'splitOrder'], value: 'clipTop', allowed: ['faceTop', 'clipTop'], text: 'On a half screen the clip goes on top and he goes below.' },
  // The line-by-line edit of his takes (src/edit): his pace and the pauses it keeps. "Too fast" moves them one way,
  // "dragging" the other; each confirm is one step, undo puts the old value back.
  'edit.pace_slower': { kind: 'param', from: ['pace_down'], seed: false, path: ['aiEdit', 'speed'], step: -0.02, limits: [1, 1.05], text: 'His pace a touch slower when his takes are joined: 0.02x less (never slower than as recorded).' },
  'edit.pace_faster': { kind: 'param', from: ['pace_up'], seed: false, path: ['aiEdit', 'speed'], step: 0.02, limits: [1, 1.05], text: 'His pace a touch faster when his takes are joined: 0.02x more (never past 1.05x).' },
  'edit.pauses_longer': { kind: 'param', from: ['pace_down'], seed: false, path: ['aiEdit', 'pauseScale'], step: 0.1, limits: [0.6, 1.4], text: 'The pauses kept between his sentences 10 % longer (over his face and over B-roll alike).' },
  'edit.pauses_shorter': { kind: 'param', from: ['pace_up'], seed: false, path: ['aiEdit', 'pauseScale'], step: -0.1, limits: [0.6, 1.4], text: 'The pauses kept between his sentences 10 % shorter (over his face and over B-roll alike).' },
});

/** QC checks no rule may ever mute: privacy, honesty, rights, Human-only, and every critic measurement. */
export const PROTECTED_CHECKS = Object.freeze(new Set([
  'privacy.media', 'disclosure.ai', 'disclosure.voice_match', 'human.only', 'assets.voice', 'presenter.review', 'creator.voice',
  'facts.spoken', 'cta.spoken', 'facebook.version', 'video.duration', 'audio.loudness', 'audio.clipping', 'video.format',
  'critic.loudness', 'critic.word_ends', 'critic.transitions', 'critic.broll', 'critic.cover', 'critic.story',
]));

/** A rule's definition, or null for a key that is not in the list. */
export const ruleDef = (key) => (Object.prototype.hasOwnProperty.call(RULES, key) ? RULES[key] : null);

/** The rules a tag suggests. */
export const rulesForTag = (tag) => Object.entries(RULES).filter(([, r]) => r.from.includes(tag)).map(([key]) => key);
