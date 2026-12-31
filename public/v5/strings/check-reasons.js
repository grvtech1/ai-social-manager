// App v5: the one short sentence under a check that is not passed: what was measured, with its number and its place, in simple English.
// Keyed by the check's id. Each row is read from the check's own facts (the server's `detail`), so it can never say more than was found:
//   'a sentence'                       the same words every time
//   [[what to read, (m) => words], …, 'a sentence']   the first that is found, else the sentence that is always true
// test/v5-check-reasons.test.js fails when a check the server knows has no row, when a row reads something the server does not write, and
// when a title and its reason speak of two different things. Pure: no imports.

const tidy = (n, digits = 1) => String(Math.round(Number(n) * 10 ** digits) / 10 ** digits);
const s = (n) => `${tidy(n)} s`;
/** 64.53 -> "1:04", as the player shows it. */
export const at = (t) => `${Math.floor(Number(t) / 60)}:${String(Math.floor(Number(t) % 60)).padStart(2, '0')}`;
const many = (n, one, more) => `${n} ${Number(n) === 1 ? one : more}`;
const cap = (text) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
/** The server's first sentences as they are: only for the checks whose words are written for him (own-words.js, over-words.js, …). */
const own = (detail) => String(detail ?? '').trim()
  .replace(/(\d+(?:\.\d+)?) s to (\d+(?:\.\d+)?) s\b/g, (_, from, to) => `${at(from)} to ${at(to)}`)
  .replace(/\bat (\d+(?:\.\d+)?) s\b/g, (_, t) => `at ${at(t)}`);
const OWN = [[/^[\s\S]+$/, (m) => own(m[0])]];

const MOVES = 'A cut, a zoom or a picture there keeps people watching.';
const LISTEN = 'Listen there: is the word whole?';
const loud = (n) => (Number(n) > -14 ? 'louder' : 'quieter');

export const REASONS = Object.freeze({
  // His own look
  'creator.visuals': 'Read every caption and card as large as on a phone, and look at your skin, hair and mouth.',
  'creator.payoff': 'Does the start say what the viewer gets, and does the end give it?',
  'creator.delivery': 'Listen to the whole video once. Is any word cut, does your mouth fit your voice?',
  'creator.voice': 'Listen once: would a friend say it is you?',
  'creator.avatar_identity': 'Look at the eyes, the mouth and the teeth while it talks.',
  'presenter.review': 'Look behind you: other people, private papers or a screen nobody should read.',
  'privacy.media': [[/Not yet privacy-checked: (.+)\.$/, (m) => `Not looked at yet: ${m[1]}.`], 'Look at every screen in the video for names, mails and messages.'],
  // The file itself
  'video.present': 'The finished file is not there. Make the video again.',
  'video.format': 'The platforms take another kind of file. Make the video again.',
  'video.faststart': 'Instagram refuses a file built like this one. Make the video again.',
  'video.size': [[/^([\d.]+) MB/, (m) => `The file has ${tidy(m[1], 0)} MB. Instagram takes 300 MB at most.`], 'Instagram takes 300 MB at most.'],
  'video.duration': [
    [/^([\d.]+)s is outside your (\d+)–(\d+) s/, (m) => `It is ${s(m[1])} long. Your own target in Settings is ${m[2]} to ${m[3]} s.`],
    [/^([\d.]+)s is outside 3–180s/, (m) => `It is ${s(m[1])} long. The platforms take 3 seconds to 3 minutes.`],
    [/^([\d.]+)s is (longer|shorter) than your last posted videos \((\d+)–(\d+) s\)/, (m) => `It is ${s(m[1])} long. Your last posted videos were ${m[3]} to ${m[4]} s.`],
    [/^([\d.]+)s is too long for (.+)\.$/, (m) => `It is ${s(m[1])} long: too long for ${m[2]}.`],
    [/^([\d.]+)s is too short: (.+) need at least 3 s\.$/, (m) => `It is ${s(m[1])} long. ${m[2]} need at least 3 s.`],
    'The platforms take 3 seconds to 3 minutes.',
  ],
  'video.stream_durations': [[/Audio ends at ([\d.]+) s but video ends at ([\d.]+) s/, (m) => `The sound ends after ${tidy(m[1], 2)} s, the picture after ${tidy(m[2], 2)} s.`], 'One of the two goes on when the other has ended.'],
  'package.valid': 'Something in the plan of this video is missing or too long, so it cannot be posted.',
  'edit.ai_skipped': 'Your recording was used as it is. The app cut nothing out of it.',
  'edit.over_words': OWN,
  'qc.unexplained_fail': 'The report names no fault. Run the checks again.',
  'cost.summary': 'What the app has spent on this video.',
  // Sound
  'audio.clipping': [[/true peak (-?[\d.]+) dBFS/, (m) => `The loudest moment reaches ${tidy(m[1])} dB. Under -1 dB is safe on every phone.`], 'It is louder than a file can hold, so it breaks up.'],
  'audio.intelligible': [[/Mean volume (-?[\d.]+) dB/, (m) => `The voice is almost silent (${tidy(m[1], 0)} dB).`], 'The voice is almost silent.'],
  'audio.loudness': [[/^(-?[\d.]+) LUFS/, (m) => `It is ${tidy(Math.abs(Number(m[1]) + 14))} dB ${loud(m[1])} than other videos people play.`], 'The app could not measure how loud it is.'],
  'audio.silence': [[/^(\d+) silence/, (m) => `${many(m[1], 'gap', 'gaps')} of more than 1.6 s in which nothing is heard.`], 'Nothing is heard for a while.'],
  'audio.true_peak': [[/loudest peak is (-?[\d.]+) dB \(wanted: (-?[\d.]+) dB/, (m) => `The loudest moment reaches ${tidy(m[1])} dB. ${tidy(m[2])} dB is the limit.`], 'The loudest moment is over the limit.'],
  'critic.loudness': [
    [/([\d.]+) LU (louder|quieter)/, (m) => `It is ${tidy(m[1])} dB ${m[2]} than other videos people play.`],
    [/peaks can crackle/, () => 'Its loudest moments can crackle after the upload.'],
    [/leans to one side/, () => 'Your voice is louder in one ear than in the other.'],
    'The app could not measure it. Listen on a phone.',
  ],
  'critic.word_ends': [
    [/runs right up to the cut at ([\d.]+) s/, (m) => `You still speak at the cut at ${at(m[1])}. ${LISTEN}`],
    [/stops dead at ([\d.]+) s/, (m) => `Your voice stops at once at ${at(m[1])}. ${LISTEN}`],
    'The app could not measure it. Listen at the cuts.',
  ],
  'critic.first_word': [[/first word starts at \d+ ms \(target: under (\d+) ms/, (m) => `Under ${s(m[1] / 1000)} is good. People leave while nothing is said.`], 'The app could not measure it. Listen to the first second.'],
  'narration.matches_script': [[/^([\w-]+): /, (m) => `Heard in part "${m[1]}": other words than in the script.`], 'Some words are heard other than they are written.'],
  // Picture and edit
  'captions.fit': [
    [/^(\d+) caption\(s\) shown very briefly, e\.g\. "([^"]*)"/, (m) => `${many(m[1], 'caption goes', 'captions go')} before they can be read, like "${m[2]}".`],
    [/^"([^"]*)" /, (m) => `The caption "${m[1]}" does not fit on the screen.`],
    'A caption does not fit on the screen.',
  ],
  'captions.followed': OWN,
  'captions.long': OWN,
  'captions.gaps': OWN,
  'captions.face_clearance': [
    [/^Captions stand over your face/, (m) => own(m.input)],
    [/^(\d+) caption\(s\) overlapped/, (m) => `${many(m[1], 'caption stands', 'captions stand')} over your mouth or your face.`],
    [/neck boundary|unmeasured/, () => 'Your face could not be measured here. Look if a caption stands over it.'],
    [/above the head/, () => 'Some captions stand above your head. Look if one touches your hair.'],
    'The captions stand in another place than usual here. Look if you can read them.',
  ],
  'captions.match': [
    [/No speech was heard in point\(s\) ([\d, ]+)/, (m) => `Nothing is said in part ${m[1].trim()}.`],
    [/Scene\(s\) ([\d, ]+) were barely heard/, (m) => `Part ${m[1].trim()} was hardly heard in your recording.`],
    [/^(\d+)% of the script words/, (m) => `${m[1]} of 100 words are heard as they are written. The captions show the script.`],
    'Play it once and read along: is every caption what you hear?',
  ],
  'slides.fit': [[/^(scene \d+|\S+): ([^;]+)/, (m) => `${cap(m[1].replace('scene', 'part'))}: the words are too long for their place.`], 'The words are too long for their place.'],
  'critic.broll': [
    [/white band[^:]*: point (\d+), \d+ px at ([\d.]+) s/, (m) => `A white edge shows beside the page at ${at(m[2])}.`],
    [/point \d+ at ([\d.]+) s/, (m) => `The page moves at ${at(m[1])}, before its first line can be read.`],
    'Look at the pages in the video.',
  ],
  'critic.cover': [[/half closed/, () => 'Your eyes look half closed on it.'], 'The app could not look at it. Are your eyes open?'],
  'critic.transitions': [
    [/double exposure\): ([\d.]+) s/, (m) => `Two pictures are seen through each other at ${at(m[1])}.`],
    [/empty frame right after a cut: at ([\d.]+) s/, (m) => `An empty picture follows the cut at ${at(m[1])}.`],
    'The app could not measure it. Look at the changes of picture.',
  ],
  'critic.first_frame_motion': [[/looks static/, () => 'People decide in that second. A move, a cut or a word that comes in helps.'], 'The app could not measure it. Look at the first second.'],
  'critic.static_stretch': [
    [/\(([\d.]+) s to ([\d.]+) s/, (m) => `From ${at(m[1])} to ${at(m[2])}. ${MOVES}`],
    [/first new visual at ([\d.]+) s/, (m) => `The first new picture comes at ${at(m[1])}. Within 4 s is good.`],
    'The app could not measure it. Look for a part where nothing changes.',
  ],
  'cuts.frames': [[/^(a black frame|a stray frame) at ([\d.]+) s/, (m) => `${m[1] === 'a black frame' ? 'A black picture' : 'A wrong picture'} flashes at ${at(m[2])}.`], 'A wrong picture flashes at a cut.'],
  'cuts.per_min': [[/([\d.]+) changes a minute \(wanted: ([\d.]+)/, (m) => `It changes ${tidy(m[1], 0)} times a minute. ${m[2]} or more is good for this kind of video.`], 'More changes of picture keep people watching.'],
  'motion.fit': [[/^scene (\d+): /, (m) => `The words on the card in part ${m[1]} are drawn smaller, or cut.`], 'The words on a card are drawn smaller, or cut.'],
  'motion.mean': [[/Average motion is ([\d.]+) \(wanted: ([\d.]+)/, (m) => `Measured ${tidy(m[1])}, and ${m[2]} is good for this kind of video. ${MOVES}`], MOVES],
  'motion.low2s': [[/quietest 2 seconds, at ([\d.]+) s/, (m) => `Hardly anything happens at ${at(m[1])}. ${MOVES}`], MOVES],
  'motion.still_run': [[/frozen stretch is [\d.]+ s, at ([\d.]+) s \(wanted: ([\d.]+) s/, (m) => `At ${at(m[1])}. More than ${tidy(m[2])} s looks like a stopped video.`], 'It looks like a stopped video.'],
  'motion.quotes': [[/^point (\d+): /, (m) => `The words on the card in part ${m[1]} are not on its page.`], 'Compare the words on the card with its page.'],
  'motion.quote_who': [[/^point (\d+): "— ([^"]+)"/, (m) => `The card in part ${m[1]} says ${m[2]} said it. Look on the page.`], 'Look on the page who said it.'],
  'moves.warnings': 'An effect was left out, or its words were not found.',
  'pages.highlights': [[/^scene (\d+): not on the page: (.+?)(?:;|$)/, (m) => `Part ${m[1]}: these words are not on the page: ${m[2]}.`], 'Words you marked are not on the page.'],
  'look.applied': [
    [/could not be measured/, () => 'Your recording could not be measured, so it stays as you filmed it.'],
    [/could not be cut out/, () => 'Your room could not be cut out, so the video has the light polish alone.'],
    'The video has another look than the one you chose.',
  ],
  'recording.quality': [
    [/^Not measured: ([^(]+)/, (m) => `Not measured: ${m[1].trim().replace(/\.$/, '')}.`],
    [/very quietly \((-?\d+) LUFS\)/, (m) => `Your voice was recorded very quietly (${m[1]} dB). Keep the phone closer.`],
    [/washed out/, () => 'The picture is washed out. Wipe the lens before you record.'],
    [/brighter than your face/, () => 'The room behind you is brighter than your face. Turn your face to the light.'],
    [/close in colou?r to the wall/, () => 'Your shirt has nearly the colour of the wall, so your edge may show.'],
    [/room noise is close to your voice \(only (\d+) dB/, (m) => `The noise of the room is close to your voice (only ${m[1]} dB apart). Switch the fan off.`],
    'Look at the light and listen to the sound.',
  ],
  'recording.unheard': OWN,
  'effects.missing': OWN,
  // The opening
  'hook.matches': [[/promises "([^"]+)"/, (m) => `The start promises ${m[1]}, and no list of ${m[1]} comes.`], 'The first part starts with other words than the chosen first line.'],
  'hook.formula': [
    [/company or person's name/, () => 'It starts with a name, which sounds like news. Start with what the viewer gets.'],
    [/does not talk to the viewer/, () => 'It does not speak to the viewer. Say "you", and what they get or lose.'],
    'Nothing in it makes people want to hear the rest.',
  ],
  'hook.length': [
    [/first sentence takes ([\d.]+) s/, (m) => `Your first sentence takes ${s(m[1])}. People decide in the first 3 s.`],
    [/has (\d+) words: about ([\d.]+) s/, (m) => `The first line has ${m[1]} words, about ${s(m[2])}. People decide in the first 3 s.`],
    'People decide in the first 3 s.',
  ],
  'hook.early_value': [
    [/wait for the payoff/, () => 'It asks people to wait. Nothing useful is seen or said in the first 5 s.'],
    [/starts at about ([\d.]+) s/, (m) => `The first thing to see comes after about ${s(m[1])}. Within 5 s is good.`],
    'The second part goes to the background story. Say one useful thing first.',
  ],
  'hook.opener_style': [
    [/advice or a warning first/, () => 'It starts with advice or a warning. Those starts lost the most viewers.'],
    [/tool or version number/, () => 'It starts with the name or number of a tool. Start with what it does for people.'],
    [/^(\d+) numbers/, (m) => `${m[1]} numbers at the start are too many to follow.`],
    'Another kind of start kept more viewers.',
  ],
  'hook.rehook': 'Nothing new pulls people on between 6 and 14 s, where most of them leave. A question or a new picture helps.',
  'hook.title_words': [[/hook line has (\d+) words: "([^"]*)"/, (m) => `"${m[2]}" has ${m[1]} words. Five can be read at a glance.`], 'Five words can be read at a glance.'],
  'hook.first_frame': [
    [/greeting \("([^"]+)"\)/, (m) => `It starts with a greeting ("${m[1]}"). Start with what the viewer gets.`],
    [/still card/, () => 'It is a card that stands still, with no face on it.'],
    'There are no words on it that say what comes.',
  ],
  'hook.first_change': [[/first change is at ([\d.]+) s/, (m) => `The first change comes after ${s(m[1])}. Half a second is good.`], 'The picture never changes.'],
  // Words and story
  'content.takeaway': 'No part of the script says what to remember.',
  'content.cta': [
    [/do not ask for anything/, () => 'Fine if you want to end like that. A question at the end brings comments.'],
    [/^0 CTA/, () => 'Nothing at the end asks people to follow, comment or save.'],
    [/^(\d+) CTA/, (m) => `${m[1]} parts ask for something. One is enough.`],
    'It asks more than once. One ask at the end is enough.',
  ],
  'cta.spoken': [[/^Point (\d+)/, (m) => `Part ${m[1]} asks for something in the script. It was not heard in your recording.`], 'It was not heard in your recording.'],
  'content.original_value': 'Is there one useful example of your own in it?',
  'content.no_fake_experience': [[/says "([^"]+)"/, (m) => `It says "${m[1]}". Say so only if you really did it.`], 'Say you tested something only if you really did.'],
  'content.placeholders': 'A part of the script still says [EDIT]. Write it first.',
  'content.language': [[/Script is "(\w+)" but the channel language is "(\w+)"/, (m) => `The script is in ${lang(m[1])}, your channel in Settings is in ${lang(m[2])}.`], 'The script is in another language than your channel.'],
  'content.repeat_story': [[/^"([^"]+)" was posted on (\d{4}-\d\d-\d\d)/, (m) => `You posted "${m[1]}" on ${m[2]}. Two videos on one story share its viewers.`], 'You posted this story before.'],
  'content.links': [
    [/trusted source: ([^\s,]+)/, (m) => `${m[1].replace(/\.$/, '')} is none of your sources.`],
    [/Mentions: (@[\w.]+)/, (m) => `${m[1].replace(/\.$/, '')} is named in the words.`],
    'Take out what you did not add yourself.',
  ],
  'critic.story': [
    [/^(\d+) line\(s\) of the script are not in the video[^"]*"([^"]*)"/, (m) => `${many(m[1], 'line is', 'lines are')} missing, and you did not leave ${m[1] === '1' ? 'it' : 'them'} out: "${m[2]}".`],
    [/should be: \S+ at ([\d.]+) s/, (m) => `Hardly any voice is heard at ${at(m[1])}, where a line should be.`],
    'The app could not measure it. Watch it with the script beside you.',
  ],
  'writing.human': [[/^"([^"]+)" \(([^)]+)\)/, (m) => `"${m[1]}" in the ${place(m[2])} sounds like a machine.`], 'Some words sound like a machine.'],
  'writing.rhythm': [[/Every sentence is (\d+)–(\d+) words/, (m) => `Every sentence has ${m[1]} to ${m[2]} words, so it sounds read out.`], 'All sentences are about as long, so it sounds read out.'],
  'writing.spoken': [[/^scene (\d+): "([^"]*)"/, (m) => `Part ${m[1]}: "${m[2]}" stops before it is finished.`], 'A sentence stops before it is finished.'],
  'language.hype': [[/Contains "([^"]+)"/, (m) => `It says "${m[1]}". Say what is really true.`], 'It promises more than is true.'],
  'title.keyword': [[/none of the topic's words \(("[^"]+")/, (m) => `Most people find you by search. Put ${m[1]} near the start of the title.`], 'Most people find you by search.'],
  'series.length': [[/^([\d.]+)s for "([^"]+)" \(≤ (\d+)s\)/, (m) => `It is ${s(m[1])} long. Its series "${m[2]}" promises ${m[3]} s at most.`], 'Its series promises a shorter video.'],
  // Facts and sources
  'claims.sourced': [[/Unsourced: \S+ "([^"]*)"/, (m) => `Nobody can look this up: "${m[1]}".`], 'Add the page it comes from.'],
  'claims.rumor': 'Say that it is not confirmed, or take it out.',
  'claims.attribution': 'Say who says it: "the company says".',
  'claims.prediction': 'Say who expects it. Nobody knows it yet.',
  'claims.numbers': 'Add the page the number comes from.',
  'post.facts': OWN,
  'claims.quoted': 'Compare the words with the page they come from.',
  'claims.dates': 'Two pages give two dates. Say which page gives which.',
  'sources.fresh': [
    [/older than (\d+) days/, (m) => `A page is older than ${m[1]} days.`],
    [/not re-checked in the last (\d+)h/i, () => 'A page was not looked at again today.'],
    [/changed or were removed|\((?:changed|retracted|disputed)\)/, () => 'A page changed, or is gone. Read it again.'],
    'A page could not be looked at again.',
  ],
  'sources.verified': 'Open each page once: does it say what you say?',
  'facts.onscreen': [[/^Point\(s\) ([\d, ]+) state/, (m) => `Part ${m[1].trim()} says a fact over a clip that shows no page.`], 'Show the page while the fact is said.'],
  'facts.spoken': [[/^scene (\d+): (.+?) not heard/, (m) => `Part ${m[1]}: ${m[2]} was not heard.`], 'A number was not heard as it is on its page.'],
  'facts.page': 'Look under "Facts you said" on this page and add the page you read.',
  'facts.pack': 'It says something that no checked page says.',
  'demo.present': 'The video shows drawings where people want to see the real thing.',
  'demo.real': [[/^Points? ([\d, ]+)/, (m) => `Part ${m[1].trim()} shows a drawing, not your screen.`], 'It shows a drawing, not your screen.'],
  'demo.recording_fit': [[/^scene (\d+): /, (m) => `The recording in part ${m[1]} is longer than what you say there, so its end is cut.`], 'A screen recording is longer than what you say there.'],
  // Rules, labels and platforms
  'privacy.screen_scan': [[/^"([^"]+)": privacy blur is off but (\d+) private/, (m) => `${m[2]} private details can be read in "${m[1]}". Hide them, or say they are not private.`], [/^"([^"]+)"/, (m) => `Look through "${m[1]}" for mails, numbers and names.`], 'Look through your screen recording for mails, numbers and names.'],
  'privacy.text': [[/Looks like: (.+)\.$/, (m) => `It looks like: ${m[1]}. Take it out of the words.`], 'Take it out of the words.'],
  'assets.rights': [[/^"([^"]+)" is not licensed/, (m) => `The music "${m[1]}" may not be used on every platform you post to.`], 'Say on "Your files" where it comes from, or take it out.'],
  'assets.voice': 'Look if the rules of this voice let you use it in a video that earns money.',
  'disclosure.stock': 'The text of the post must say where the clip comes from.',
  'disclosure.ai': [[/is off\.$/, () => 'AI made a part of this video, so the platforms want their AI label on.'], 'Look if the AI label is right for this video.'],
  'disclosure.voice_match': [[/your own recording/, () => 'You speak yourself, and the post says the voice is made by AI.'], 'The voice is made by AI, and the post does not say so.'],
  'human.only': 'Settings say: only your own voice and face. This video uses an AI voice or presenter.',
  'instagram.safe': [[/duration|seconds/i, () => 'Instagram takes 3 seconds to 15 minutes.'], 'Instagram may refuse this file, or make it look worse.'],
  'instagram.caption_hashtags': [[/has (\d+) different #tags \(limit (\d+)\)/, (m) => `It has ${m[1]} tags. ${m[2]} is the limit.`], 'It has too many tags.'],
  'facebook.version': [
    [/leaves out (\d+) point/, (m) => `Facebook takes 90 s at most, so ${many(m[1], 'part is', 'parts are')} left out there.`],
    [/no Facebook version was made/, () => 'Facebook takes 90 s at most, and there is no short version yet.'],
    'Watch the short version for Facebook once: are its cuts right?',
  ],
  'metadata.limits': [
    [/YouTube title/, () => 'The YouTube title has more than 100 letters, or a < or > in it.'],
    [/YouTube description/, () => 'The YouTube text is too long, or has a < or > in it.'],
    [/Instagram caption/, () => 'The Instagram caption has more than 2200 letters.'],
    [/YouTube tags/, () => 'The YouTube tags are longer than 500 letters together.'],
    'There are too many tags.',
  ],
  'video.black_frames': [[/the first at (\d+(?:\.\d+)?) s/, (m) => `The first black picture is at ${at(m[1])}.`], 'Nothing but black is seen for a moment.'],
  'youtube.chapters': 'YouTube wants the first one at 0:00, at least three, and 10 s between them.',
});

function lang(code) {
  return { en: 'English', hinglish: 'Hinglish', hi: 'Hindi' }[code] ?? code;
}
function place(where) {
  return { narration: 'script', hook: 'first line', cover: 'cover words' }[where] ?? where;
}

function read(row, detail) {
  if (typeof row === 'string') return row;
  for (const part of row) {
    if (typeof part === 'string') return part;
    const found = part[0].exec(detail);
    if (found) return part[1](found);
  }
  return '';
}

/** The sentence under a check that is not passed; '' for one this app does not know. */
export function reasonText(check) {
  const id = String(check?.id ?? '');
  const detail = String(check?.detail ?? '');
  // The one row of picture numbers: a sentence for each number that missed.
  const missed = id === 'quality.numbers' ? Object.entries(check?.metrics ?? {}).filter(([, status]) => status === 'warn').map(([metric]) => metric) : [];
  if (missed.length) return missed.map((metric) => (Object.hasOwn(REASONS, metric) ? read(REASONS[metric], detail) : '')).filter(Boolean).join(' ');
  if (id === 'quality.numbers') return /^Not checked/.test(detail) ? 'The movement in this video could not be measured.' : 'Some numbers of the picture are lower than in videos people watch to the end.';
  return Object.hasOwn(REASONS, id) ? read(REASONS[id], detail) : '';
}
