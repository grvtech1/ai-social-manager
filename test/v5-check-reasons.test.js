// Every check that can warn, stop or ask for his look says on Check what was found, in one sentence, and its title speaks of the same thing.
// A row here is what the server really writes: `fixed` is a piece of that sentence as it stands in the server's code, so a sentence that is
// reworded there makes this test fail and is read again. `about` has to be in the server's words and in his (28 Dec: "The opening uses no
// word from the title" stood over "the line on screen has 7 words").
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_NAMES, faultText, passedText } from '../public/v5/strings/checks.js';
import { REASONS, reasonText } from '../public/v5/strings/check-reasons.js';
import { CHECK_CLASSES } from '../src/qc/check-classes.js';
import { qualityRow } from '../src/qc/media-metrics.js';
import { hookLengthCheck, hookTitleWordsCheck } from '../src/qc/hook.js';
import { recordingCheck } from '../src/qc/recording.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = (dir) => fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.js')).map((f) => `${dir}/${f}`);
const SERVER = [...files('src/qc'), ...files('src/critic'), 'src/scripting/fact-proof.js', 'src/scripting/fact-script.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');

// [id, the server's sentence, a fixed piece of it, about what (server and app), the whole of what he reads: title / reason]
const ROWS = [
  ['video.duration', '75.9s is longer than your last posted videos (41–62 s). This is only a note.', 'than your last posted videos', /posted videos/, 'The length is not like your last videos / It is 75.9 s long. Your last posted videos were 41 to 62 s.'],
  ['video.duration', '201.0s is too long for YouTube Shorts (3 min at most).', 's is too long for', /YouTube Shorts|too/, 'The video is too short or too long to post / It is 201 s long: too long for YouTube Shorts (3 min at most).'],
  ['video.size', "312.4 MB exceeds Instagram's 300 MB API limit.", 'MB API limit', /300 MB/, 'The file is too big / The file has 312 MB. Instagram takes 300 MB at most.'],
  ['video.stream_durations', 'Audio ends at 41.20 s but video ends at 42.00 s: a difference of 0.80 s (limit 0.1 s).', 's but video ends at', /ends/, 'Sound and picture do not end together / The sound ends after 41.2 s, the picture after 42 s.'],
  ['audio.clipping', 'Sample peak -0.4 dB, true peak -0.6 dBFS.', 'dB, true peak', /-0\.6/, 'The sound comes close to crackling / The loudest moment reaches -0.6 dB. Under -1 dB is safe on every phone.'],
  ['audio.clipping', 'Peak 0 dB.', '`Peak ${', /dB|loud/, 'The sound crackles / It is louder than a file can hold, so it breaks up.'],
  ['audio.intelligible', 'Mean volume -41.2 dB.', 'Mean volume', /-41/, 'The voice is hard to hear / The voice is almost silent (-41 dB).'],
  ['audio.loudness', '-19.2 LUFS integrated (target −14).', 'LUFS integrated (target', /LUFS|quiet/, 'The sound is too loud or too quiet / It is 5.2 dB quieter than other videos people play.'],
  ['audio.silence', '2 silence(s) longer than 1.6s (max 2.3s).', 'silence(s) longer than 1.6s', /silen/i, 'A silent gap of 2.3 s / 2 gaps of more than 1.6 s in which nothing is heard.'],
  ['critic.loudness', '-16.4 LUFS (target -14), true peak -1.2 dBTP, left -20 dB and right -20 dB: it is 2.4 LU quieter than the platforms play videos.', 'than the platforms play videos', /2\.4/, 'The sound is too loud or too quiet / It is 2.4 dB quieter than other videos people play.'],
  ['critic.loudness', '-14 LUFS (target -14), true peak 0.1 dBTP, left -20 dB and right -20 dB: its peaks can crackle once a platform encodes it again.', 'its peaks can crackle once', /crackle/, 'The loudest moments can crackle / Its loudest moments can crackle after the upload.'],
  ['critic.loudness', '-14 LUFS (target -14), true peak -1 dBTP, left -20 dB and right -24 dB: the voice leans to one side.', 'the voice leans to one side', /leans/, 'Your voice leans to one side / Your voice is louder in one ear than in the other.'],
  ['critic.word_ends', 'Speech runs right up to the cut at 64.53 s (190 ms).', 'runs right up to the cut at', /cut/, 'A word may be cut off / You still speak at the cut at 1:04. Listen there: is the word whole?'],
  ['critic.word_ends', 'Speech stops dead at 9.80 s (300 ms of speech, then silence).', 'stops dead at', /stops/, 'A word may be cut off / Your voice stops at once at 0:09. Listen there: is the word whole?'],
  ['critic.first_word', 'The first word starts at 850 ms (target: under 300 ms).', 'The first word starts at', /first word/, 'The first word comes only after 0.9 s / Under 0.3 s is good. People leave while nothing is said.'],
  ['critic.transitions', 'Two pictures see-through at once (a double exposure): 12.40 s to 12.70 s.', '(a double exposure)', /Two pictures/, 'A change between parts looks rough / Two pictures are seen through each other at 0:12.'],
  ['critic.transitions', 'An empty frame right after a cut: at 7.30 s.', 'An empty frame right after a cut', /empty/, 'A change between parts looks rough / An empty picture follows the cut at 0:07.'],
  ['critic.broll', 'A white band beside the page: point 3, 14 px at 21.00 s.', 'A white band beside the page', /white/, 'An extra clip does not fill the frame / A white edge shows beside the page at 0:21.'],
  ['critic.broll', 'The camera moves soon after the card arrives, before its first line can be read: point 2 at 9.00 s.', 'before its first line can be read', /first line/, 'An extra clip does not fill the frame / The page moves at 0:09, before its first line can be read.'],
  ['critic.cover', 'The eyes look half closed on the cover (0.18; open eyes measure about 0.27 or more).', 'The eyes look half closed', /half closed/, 'The cover is not right / Your eyes look half closed on it.'],
  ['critic.first_frame_motion', 'The first second looks static (largest frame change: 3.7/255).', 'The first second looks static', /second/, 'Hardly anything moves in the first second / People decide in that second. A move, a cut or a word that comes in helps.'],
  ['critic.static_stretch', 'longest static stretch 8.17 s (64.53 s to 72.70 s; 37.53 s to 41.20 s).', 'longest static stretch', /8\.\d/, 'The picture stays the same for 8.2 s / From 1:04 to 1:12. A cut, a zoom or a picture there keeps people watching.'],
  ['critic.static_stretch', 'first new visual at 5.00 s.', 'first new visual at', /first new/, 'The first new picture comes late / The first new picture comes at 0:05. Within 4 s is good.'],
  ['critic.story', '2 line(s) of the script are not in the video and were not left out by you: "One line." (not in the video).', 'are not in the video and were not left out by you', /not leave|not left/, 'A script line is missing / 2 lines are missing, and you did not leave them out: "One line.".'],
  ['critic.story', 'Little of your voice where these lines should be: p2l1 at 31.20 s (12% speech).', 'Little of your voice where these lines should be', /voice/, 'A line may not be heard / Hardly any voice is heard at 0:31, where a line should be.'],
  ['captions.fit', '3 caption(s) shown very briefly, e.g. "and then".', 'caption(s) shown very briefly', /and then/, 'Some captions are too fast to read / 3 captions go before they can be read, like "and then".'],
  ['captions.face_clearance', '4 caption(s) overlapped the face or lips band after per-cue placement.', 'overlapped the face or lips band', /face/, 'A caption covers the face / 4 captions stand over your mouth or your face.'],
  ['captions.face_clearance', 'Captions stand over your face for 4.3 s: 3.2 s to 5.1 s; 72 s to 74.4 s.', 'Captions stand over your face ${when(', /face/, 'A caption covers the face / Captions stand over your face for 4.3 s: 0:03 to 0:05; 1:12 to 1:14.'],
  ['captions.long', '"and then" stands for 3.6 s at 12.4 s. Is something said there that has no words?', 'stands for ${(to - from)', /stands/, 'A caption stands still too long / "and then" stands for 3.6 s at 0:12. Is something said there that has no words?'],
  ['captions.gaps', 'No caption while a voice is heard: 41.0 s to 43.2 s.', 'No caption while a voice is heard:', /heard/, 'A voice is heard and no caption shows / No caption while a voice is heard: 0:41 to 0:43.'],
  ['effects.missing', 'Your stamp "28 SEPT" at 52.3 s is not in the video: another effect already lays the picture on the desk here.', 'is not in the video${because(', /not in the video/, 'An effect you chose is not in the video / Your stamp "28 SEPT" at 0:52 is not in the video: another effect already lays the picture on the desk here.'],
  ['captions.match', 'No speech was heard in point(s) 2, 4 of your recording.', 'No speech was heard in point(s)', /2, 4/, 'A part is hardly heard / Nothing is said in part 2, 4.'],
  ['captions.match', 'Scene(s) 3 were barely heard in your recording (61% of the script matched overall).', 'were barely heard in your recording', /heard/, 'A part is hardly heard / Part 3 was hardly heard in your recording.'],
  ['captions.match', '71% of the script words were heard as written — captions show the script, so they may differ from what you said.', '% of the script words were heard as written', /71/, 'Captions may differ from what you say / 71 of 100 words are heard as they are written. The captions show the script.'],
  ['slides.fit', 'scene 3: headline cut', 'sceneLabel(timings, s.sceneId)', /3/, 'Words on screen go outside the safe area / Part 3: the words are too long for their place.'],
  ['cuts.frames', 'a black frame at 12.37 s; a stray frame at 20.03 s', 'a stray frame', /black/, 'A stray frame shows at a cut / A black picture flashes at 0:12.'],
  ['pages.highlights', 'scene 2: not on the page: "free for all"', 'not on the page:', /on the page/, 'A highlight is not shown / Part 2: these words are not on the page: "free for all".'],
  ['motion.fit', 'scene 4: line 2 is smaller', 'n.notes.join', /4/, 'A moving card does not fit its words / The words on the card in part 4 are drawn smaller, or cut.'],
  ['motion.quotes', 'point 2: not in the text (A Page)', 'q.reason', /2/, 'A quote card shows a quote that is not real / The words on the card in part 2 are not on its page.'],
  ['motion.quote_who', 'point 2: "— A. Person"', '"— ${q.who}"', /A\. Person/, 'A quote card names the wrong person / The card in part 2 says A. Person said it. Look on the page.'],
  ['look.applied', 'You chose Depth, but your clip could not be measured, so it stays as recorded.', 'your clip could not be measured', /measured/, 'Your look is not used / Your recording could not be measured, so it stays as you filmed it.'],
  ['recording.quality', 'Your voice was recorded very quietly (-41 LUFS). The edit corrected what it could; a cleaner take will look and sound better.', 'your voice was recorded very quietly', /quietly/, 'Your recording has a problem with light or sound / Your voice was recorded very quietly (-41 dB). Keep the phone closer.'],
  ['recording.unheard', '2 parts of what you said have no words (14 s), so they are not in the video.', 'of what you said ha', /no words/, 'Some of what you said has no words / 2 parts of what you said have no words (14 s), so they are not in the video.'],
  ['hook.matches', 'The hook promises "three" but no list or step sequence of 3 appears.', 'The hook promises', /promises/, 'The start promises a number that does not come / The start promises three, and no list of three comes.'],
  ['hook.matches', 'Scene 1 narration does not start with the recommended hook.', 'does not start with the recommended hook', /start/, 'The opening line does not start the video / The first part starts with other words than the chosen first line.'],
  ['hook.formula', 'the opening does not talk to the viewer (use "you"/"aap" and what they gain or lose)', 'the opening does not talk to the viewer', /viewer/, 'The opening line could be worded better / It does not speak to the viewer. Say "you", and what they get or lose.'],
  ['hook.early_value', 'The opening asks viewers to wait for the payoff. There is no demo, source visual or concrete detail in the first 5 seconds.', 'asks viewers to wait for the payoff', /wait/, 'The value comes late / It asks people to wait. Nothing useful is seen or said in the first 5 s.'],
  ['hook.opener_style', 'advice or a warning first.', 'advice or a warning first', /advice/, 'The opening style is not right / It starts with advice or a warning. Those starts lost the most viewers.'],
  ['hook.opener_style', '4 numbers in the opening lines.', 'numbers in the opening lines', /4 numbers/, 'The opening style is not right / 4 numbers at the start are too many to follow.'],
  ['hook.rehook', 'No transition cue detected between 6 s and 14 s.', 'No transition cue detected between 6 s and 14 s', /14 s/, 'No second pull early in the video / Nothing new pulls people on between 6 and 14 s, where most of them leave. A question or a new picture helps.'],
  ['hook.first_frame', 'the first words are a greeting ("Hello"): that second goes to nothing, start with the stake', 'the first words are a greeting', /greeting/, 'The first picture is weak / It starts with a greeting ("Hello"). Start with what the viewer gets.'],
  ['content.cta', 'You do not ask for anything at the end.', 'You do not ask for anything at the end.', /ask/, 'You do not ask for anything at the end / Fine if you want to end like that. A question at the end brings comments.'],
  ['content.cta', '0 CTA scenes.', 'CTA scenes.', /0 CTA|end/, 'Nothing is asked at the end / Nothing at the end asks people to follow, comment or save.'],
  ['content.cta', '2 CTA scenes.', 'CTA scenes.', /2 /, 'More than one ask in the video / 2 parts ask for something. One is enough.'],
  ['cta.spoken', 'Point 5, the call to action, was not heard in your recording: "Follow".', 'the call to action, was not heard in your recording', /not heard/, 'The ask is not said out loud / Part 5 asks for something in the script. It was not heard in your recording.'],
  ['content.no_fake_experience', 'Narration says "I tested".', 'Narration says', /I tested/, 'A personal experience may be made up / It says "I tested". Say so only if you really did it.'],
  ['content.language', 'Script is "hinglish" but the channel language is "en".', 'but the channel language is', /language|channel/, 'The language does not fit the channel / The script is in Hinglish, your channel in Settings is in English.'],
  ['content.repeat_story', '"An older video" was posted on 2026-12-01 (71% the same words). The same story twice splits its views.', 'The same story twice splits its views', /2026-12-01/, 'The story repeats an earlier video / You posted "An older video" on 2026-12-01. Two videos on one story share its viewers.'],
  ['content.links', 'Links not from a trusted source: https://example.org/a. ', 'Links not from a trusted source', /source/, 'A link may not be safe to show / https://example.org/a is none of your sources.'],
  ['writing.human', '"game changer" (narration) → say what changed', 't.instead', /game changer/, 'The script does not sound like a person / "game changer" in the script sounds like a machine.'],
  ['writing.rhythm', 'Every sentence is 7–9 words (spread 0.12, his own speech 0.48+): it will sound read out.', 'it will sound read out', /read out/, 'The lines sound too much alike / Every sentence has 7 to 9 words, so it sounds read out.'],
  ['writing.spoken', 'scene 2: "Two small jobs." has no verb', 'has no verb', /Two small jobs/, 'A line sounds unfinished when spoken / Part 2: "Two small jobs." stops before it is finished.'],
  ['language.hype', 'Contains "guaranteed".', 'Contains "', /guaranteed/, 'A claim is exaggerated / It says "guaranteed". Say what is really true.'],
  ['title.keyword', 'Shorts show "Look at this", and none of the topic\'s words ("tokens", "cost") is in it.', "none of the topic's words", /tokens/, 'The title has no word people search for / Most people find you by search. Put "tokens" near the start of the title.'],
  ['series.length', '75.9s for "AI in Under a Minute" (≤ 60s).', '(≤ ${promise}s)', /60/, 'The video is longer than its series promises / It is 75.9 s long. Its series "AI in Under a Minute" promises 60 s at most.'],
  ['claims.sourced', 'Unsourced: c1 "It costs 20 dollars"', 'Unsourced:', /20 dollars/, 'A fact has no source / Nobody can look this up: "It costs 20 dollars".'],
  ['sources.fresh', 'Source(s) s1 are older than 7 days. Every source was re-checked in the last 24h.', 'are older than', /older/, 'A source is old / A page is older than 7 days.'],
  ['sources.fresh', 'Source(s) s1 (changed) changed or were removed.', 'changed or were removed', /changed/, 'A source changed / A page changed, or is gone. Read it again.'],
  ['sources.fresh', 'Source(s) s1 not re-checked in the last 24h.', 'not re-checked in the last', /again|re-checked/, 'A source could not be checked again / A page was not looked at again today.'],
  ['facts.onscreen', 'Point(s) 2, 3 state a sourced fact over a stock clip, with no source on screen.', 'state a sourced fact over a', /fact/, 'A fact on screen shows no source / Part 2, 3 says a fact over a clip that shows no page.'],
  ['facts.spoken', 'scene 2: 20, 50 not heard', 'not heard`', /20, 50/, 'A number is said wrong / Part 2: 20, 50 was not heard.'],
  ['demo.real', 'Points 2, 3 are demos but show a drawn card, not your screen.', 'a drawn card, not your screen', /not your screen/, 'The demo does not show the real screen / Part 2, 3 shows a drawing, not your screen.'],
  ['demo.recording_fit', 'scene 3: cut to 6 s', 'n.note', /3/, 'A screen recording does not fit its part / The recording in part 3 is longer than what you say there, so its end is cut.'],
  ['privacy.media', 'Not yet privacy-checked: page.png.', 'Not yet privacy-checked:', /page\.png/, 'Something private may show on screen / Not looked at yet: page.png.'],
  ['privacy.screen_scan', '"demo.mp4": privacy blur is off but 3 private detail(s) found. Turn on blur', 'privacy blur is off but', /private/, 'Private details can be read on a screen / 3 private details can be read in "demo.mp4". Hide them, or say they are not private.'],
  ['privacy.text', 'Looks like: API key.', 'Looks like:', /API key/, 'A password or personal detail may be in the words / It looks like: API key. Take it out of the words.'],
  ['disclosure.voice_match', 'Narration is your own recording, but the descriptions say the voice is synthetic.', 'Narration is your own recording, but', /voice/, 'The voice label does not match the voice / You speak yourself, and the post says the voice is made by AI.'],
  ['instagram.caption_hashtags', 'The Instagram caption has 14 different #tags (limit 5).', 'different #tags (limit', /14/, 'The Instagram caption tags are wrong / It has 14 tags. 5 is the limit.'],
  ['facebook.version', 'Facebook Reels take 90 s at most, so the Facebook version (88 s) leaves out 1 point(s): point 4.', 'leaves out ${fb.dropped.length} point(s)', /90 s/, 'Facebook gets a shorter version / Facebook takes 90 s at most, so 1 part is left out there.'],
  ['metadata.limits', 'YouTube title too long or contains < >', 'YouTube title too long', /YouTube title/, 'A title or caption is too long / The YouTube title has more than 100 letters, or a < or > in it.'],
  ['narration.matches_script', 'hook: a word is missing', 'unitFailures.push(`${unit.id}: ', /hook/, 'The voice does not say what the script says / Heard in part "hook": other words than in the script.'],
];

const said = (id, detail) => `${faultText({ id, detail })} / ${reasonText({ id, detail })}`;

test('what the server found is what he reads: the title and the sentence speak of the same thing', () => {
  for (const [id, detail, fixed, about, words] of ROWS) {
    assert.ok(SERVER.includes(fixed), `${id}: the server no longer writes "${fixed}": read its sentence again`);
    assert.match(detail, about, `${id}: the row does not say what the check is about`);
    assert.equal(said(id, detail), words);
    assert.match(words, about, `${id}: his words are about something else`);
  }
});

const NEVER = new Set(['cost.summary']); // a fact, never a fault
test('every check the server knows has a sentence, also when its own words are missing', () => {
  for (const id of Object.keys(CHECK_CLASSES)) {
    if (NEVER.has(id)) continue;
    const text = reasonText({ id, detail: 'SOMETHING' });
    assert.ok(text === 'SOMETHING' || text.length > 10, `${id} has no sentence: add one to public/v5/strings/check-reasons.js`);
    assert.match(text, /[.?!]$|^SOMETHING$/, id); // the server's own sentence, where that is already in plain words
  }
  const known = new Set([...Object.keys(CHECK_CLASSES), 'motion.low2s']);
  assert.deepEqual(Object.keys(REASONS).filter((id) => !known.has(id)), [], 'no sentence for a check that is gone');
  assert.equal(reasonText({ id: 'brand.new', detail: 'x' }), '');
  assert.equal(reasonText({ id: 'toString' }), '');
});

test('his words are simple: no words of the trade, no long dash, one sentence or two', () => {
  const all = [...ROWS.map(([, , , , words]) => words), ...Object.keys(CHECK_CLASSES).map((id) => reasonText({ id, detail: '' }))];
  for (const text of all) {
    assert.doesNotMatch(text, /\b(?:CTA|hook|LUFS|dBFS|dBTP|critic|scene|render|cue|narration|payoff|QC|OCR)\b(?!")/i, text);
    assert.doesNotMatch(text, /[\u2013\u2014{}]|undefined|NaN/, text);
    assert.ok(text.length < 190, `too long: ${text}`);
  }
});

test('the picture numbers: each number that missed has its title and its sentence, from the row the server makes', () => {
  const measures = { motionMean: 2, motionLow2s: 0.7, lowAt: 19.2, stillRunS: 6.5, stillAt: 46.3, cutsPerMin: 3, blackSeconds: 0, blackFirstAt: null, blackShare: 0, firstChangeS: 1.4 };
  const row = qualityRow({ video: { ok: true, measures }, audio: { ok: true, truePeak: -0.2 }, lane: 'C' });
  assert.equal(row.status, 'warn');
  const why = reasonText(row);
  assert.match(faultText(row), /too little movement.*stands still for 6\.5 s/);
  assert.match(why, /Measured 2, and \d+ is good/);
  assert.match(why, /At 0:46\. More than/);
  assert.match(why, /The first change comes after 1\.4 s\./);
  assert.doesNotMatch(why, /undefined|NaN/);
  assert.match(reasonText(qualityRow({ video: { ok: false, reason: 'x' }, audio: { ok: false, reason: 'x' }, lane: 'C' })), /could not be measured/);
});

test('the checks of the walk, made by the server itself', () => {
  const line = 'Seven words stand here on the screen';
  const long = hookTitleWordsCheck({ scenes: [{ visual: { type: 'title', headline: line } }], cover: { text: 'x' } });
  assert.equal(said(long.id, long.detail), `The line on screen is too long to read at a glance / "${line}" has 7 words. Five can be read at a glance.`);
  const first = hookLengthCheck({ hooks: [] }, { seconds: 5.8, line });
  assert.equal(said(first.id, first.detail), 'Your first sentence is long / Your first sentence takes 5.8 s. People decide in the first 3 s.');
  const guessed = hookLengthCheck({ hooks: [{ text: Array(22).fill('word').join(' ') }], recommendedHook: 0 });
  assert.match(reasonText(guessed), /has 22 words, about 8\.5 s/);
  assert.equal(reasonText(recordingCheck({ rawLufs: -30, dark: 20 })), 'Not measured: the light on your face, the noise of the room.');
});

test('a report written before the length rule changed is still said in words', () => {
  assert.equal(said('video.duration', '75.9s is outside your 30–60 s target (your choice in Setup, not a platform limit).'), 'The length is outside your own target / It is 75.9 s long. Your own target in Settings is 30 to 60 s.');
  assert.equal(said('video.duration', '201.0s is outside 3–180s (Instagram API minimum 3s; YouTube Shorts up to 3 minutes).'), 'The video is too short or too long to post / It is 201 s long. The platforms take 3 seconds to 3 minutes.');
});

test('a passed check says what was looked at and no more', () => {
  assert.equal(passedText({ id: 'demo.present', detail: 'No demo required for this format.' }), 'No demo is needed here');
  assert.equal(passedText({ id: 'demo.present', detail: '2 real recording/screenshot scene(s).' }), 'A real demo is included');
  assert.equal(passedText({ id: 'edit.over_words', detail: '2 in this video.' }), 'Your clips and pictures over your words are in the video');
  assert.match(passedText({ id: 'edit.over_words', detail: '2 in this video. A print stands above you, because your face was not found.' }), /are in the video\. A print stands above you, because your face was not found$/);
  assert.equal(CHECK_NAMES['critic.story'], 'Every line you kept is in the video');
  assert.equal(CHECK_NAMES['video.duration'], 'The length fits your platforms');
});
