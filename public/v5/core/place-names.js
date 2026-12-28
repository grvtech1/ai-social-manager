// UI3 E3: the server still names places of the oldest look ("Setup → AI", "Studio → Cover"), and the older looks and the phone use
// those words. The new look says the place he really has. Pure: no DOM, no network.
// Each line: what the server writes, then what he reads, then the address of that place (null when it needs the video's own id).
// A place the new look does not have is named as part of the older app; no name of a button or a screen is invented.
// test/place-names.test.js fails when the server names a place that is not here.

const ACCOUNTS = 'Settings, under Accounts';
const AI = 'Settings, under AI';
const LOOK = 'Settings, under Look and captions';
const VOICE = 'Settings, under Voice and sound';
const REELS = 'Settings, under 3D and paper reels';
const SYSTEM = 'Settings, under Cloud and research';
const RULES = 'Settings, under Posting rules';
const OPS = 'Settings, under Backups and repairs';
const PERSONAL = 'Settings, under Your voice and photo';
const OLDER = 'the older app';
const LAYOUT = `${OLDER}, under Layout and media`;

const to = (group, field) => `#/settings/${group}${field ? `?field=${field}` : ''}`;
const older = '/?ui=2';
const tools = `${older}#/settings/accounts?tab=tools`; // "Publishing tools", the address text-links.js uses

export const PLACES = new Map([
  // Setup: keys and accounts
  ['Setup → Secrets', ACCOUNTS, to('accounts')],
  ['Setup → Secrets → Kaggle API token', `${ACCOUNTS}, Kaggle token`, to('accounts', 'kaggle_api_token')],
  ['Setup → Secrets → Pexels API key', `${ACCOUNTS}, Pexels key`, to('accounts', 'pexels_api_key')],
  ['Setup → Secrets → Telegram bot token', `${ACCOUNTS}, Telegram bot token`, to('accounts', 'telegram_bot_token')],
  ['Setup → Secrets → "OpenAI API key for image generation"', `${ACCOUNTS}, OpenAI key for images`, to('accounts', 'openai_images_api_key')],
  ['Setup → Phone', `${ACCOUNTS}, Phone access`, to('accounts', 'phone')],
  ['Setup → Publishing (Phone review)', `${ACCOUNTS} (Phone review with Telegram)`, to('accounts', 'telegram')],
  // Setup: AI
  ['Setup → AI', AI, to('ai')],
  ['Setup → AI → OpenRouter model', `${AI}, OpenRouter model`, to('ai')],
  ['Setup → AI → refresh the local model list', `Refresh the local model list in ${AI}`, to('ai')],
  ['Setup → Budget', `${AI}, Spending limits`, to('ai')],
  ['Setup → AI Edit by itself', `${VOICE}, Join recordings by themselves`, to('voice', 'aiEdit.fromRecorder')],
  // Setup: Advanced held many things; where the sentence says which one, he is sent there
  ['Setup → Advanced', 'Settings', '#/settings'],
  ['Setup → Advanced → AI clips', `${SYSTEM}, AI clips`, to('system')],
  ['Setup → Advanced → backup folder', `${SYSTEM}, Backup folder away from this PC`, to('system', 'backup.copyToDir')],
  ['Setup → Advanced, Kaggle', `${SYSTEM}, Free GPU on Kaggle`, to('system', 'cloud.enabled')],
  ['the backup folder\'s vault (Setup → Advanced)', `the backup folder's vault (${SYSTEM})`, to('system', 'backup.copyToDir')],
  ['the cloud is on (Setup → Advanced)', `the cloud is on (${SYSTEM})`, to('system', 'cloud.enabled')],
  ['comment fetching is off (Setup → Advanced)', `comment fetching is off (${RULES})`, to('rules')],
  ['"Draft replies" in Setup → Advanced', `"Draft replies" in ${RULES}`, to('rules')],
  ['"every comment" in Setup → Advanced', `"every comment" in ${RULES}`, to('rules')],
  ['"Comment → DM" in Setup → Advanced', `"Comment to DM on Instagram" in ${RULES}`, to('rules')],
  ['Comment → DM is off (Setup → Advanced)', `Comment → DM is off (${RULES})`, to('rules')],
  ['Switch it on in Setup → Advanced first', `Switch it on in ${RULES}, first`, to('rules')],
  // Setup: presenter, voice, video, publishing
  ['Setup → Presenter', `${LOOK}, Presenter`, to('brand')],
  ['Setup → Presenter → upload your photo', `Upload your photo in ${PERSONAL}`, to('personal', 'photo')],
  ['presenter photo (Setup → Presenter', `presenter photo (${PERSONAL}`, to('personal', 'photo')],
  ['Upload your photo first (Setup → Presenter', `Upload your photo first (${PERSONAL}`, to('personal', 'photo')],
  ['Setup → Production & voice', VOICE, to('voice')],
  ['Setup → Production & voice → preview a Kokoro voice once', `Press Hear the voice in ${PERSONAL}`, to('personal', 'sample')],
  ['Setup → Production', VOICE, to('voice')],
  ['set Setup → Production → Motion to dynamic', `set Motion to Dynamic in ${LOOK}`, to('brand', 'production.motion')],
  ['Setup → Voice', VOICE, to('voice')],
  ['Setup → Voice → IndicF5 reference clip', `${PERSONAL}, Your cloned voice`, to('personal', 'ref')],
  ['upload a new one in Setup → Voice', `upload a new one in ${PERSONAL}`, to('personal', 'ref')],
  ['Setup → Publishing', RULES, to('rules')],
  ['Setup → Publishing → Mode: publish_approved', `${RULES}, How videos go out: Post after I approve`, to('rules', 'publishing.mode')],
  ['Switch to "Publish approved posts" in Setup → Publishing', `Switch to "Post after I approve" in ${RULES}`, to('rules', 'publishing.mode')],
  ['Setup → Studio', `${PERSONAL}, On this computer`, to('personal', 'machine')],
  ['(Setup → Screen tutorial changed)', '(the screen blur settings changed)', to('voice', 'production.screenTutorial.privacyBlur')],
  // "Settings → …" of the older look (Kaggle's, Instagram's and Windows' own Settings are not listed, so they stay)
  ['Setup (⚙) → Advanced → turn on "Fetch comments twice a day"', `turn on "Fetch comments twice a day" in ${RULES}`, to('rules')],
  ['Settings → AI', AI, to('ai')],
  ['Settings → Accounts', ACCOUNTS, to('accounts')],
  ['Settings → Secrets', ACCOUNTS, to('accounts')],
  ['Settings, Reel engine', REELS, to('reel-engine', 'engineReels.enabled')], // the server's own words for the 3D switch
  ['Settings → Operations', OPS, to('operations')],
  ['Settings → Publishing rules', RULES, to('rules')],
  ['Settings → Research', `${SYSTEM}, Research and content mix`, to('system')],
  ['Settings → Riso engine', `${OPS}, Engine of the paper reels`, to('operations', 'riso')],
  ['Settings → Riso reels', `${REELS}, Series (Riso)`, to('reel-engine', 'risoReels.enabled')],
  ['Settings → production: max waiting scripts = 0', `max waiting scripts = 0 in ${OLDER}`, older],
  // Studio and AI Edit: recordings and takes
  ['Studio → AI Edit', 'Edit', null],
  ['Studio → AI Edit → Look', 'Edit', null],
  ['Studio → AI Edit → Teleprompter', 'Record', null],
  ['Studio → AI Edit → Join to try again', 'press Put them into the video on Your takes to try again', null],
  ['press Transcribe', 'press Find my words', null], // the button of Edit's page while a recording has no words
  ['Press Transcribe', 'Press Find my words', null],
  ['AI Edit by itself is off in Setup', 'Join recordings by themselves is off in Settings', to('voice', 'aiEdit.fromRecorder')],
  ['needs the lines engine. Choose it in Setup', 'needs Lines under How takes are joined. Choose it in Settings', to('voice', 'aiEdit.engine')],
  ['Studio → AI Edit → Transcribe to retry', 'press Write down its words on Your takes to retry', null],
  ['Studio → AI Edit: keep them out', 'Your takes: keep them out', null],
  ['Studio → AI Edit and press Transcribe, then Choose the best takes and Join',
    'Your takes and press Write down its words, then Choose the takes, then Put them into the video', null],
  ['Studio → AI Edit and press Choose the best takes, then Join', 'Your takes and press Choose the takes, then Put them into the video', null],
  ['Studio → AI Edit and press Join and use as the camera clip', 'Your takes and press Put them into the video', null],
  ['Studio → AI Edit: Transcribe, Choose the best takes, Join', 'Your takes: Write down its words, Choose the takes, Put them into the video', null],
  ['AI Edit → Takes', 'Your takes', null],
  ['AI Edit → Storyboard', 'Script', null],
  ['is made in AI Edit → Storyboard', 'is made on Make', null],
  // Studio: the rest
  ['Studio → Layout & media', LAYOUT, older],
  ['Layout & media → Real web page', `${LAYOUT}, Real web page`, older],
  ['Layout & media → Motion card', `${LAYOUT}, Motion card`, older],
  ['Studio → Layout & media → upload the clip of you speaking this script', 'Add your recording of this script on Record', null],
  ['Studio → Real web page', `${LAYOUT}, Real web page`, older],
  ['Studio → Motion…', `${LAYOUT}, Motion card`, older],
  ['Studio → Scan again', `Scan again in ${OLDER}`, older],
  ['Studio → Cover', 'Post, under Cover', null],
  ['Choose one in Studio → Cover, then press Apply cover', 'Choose one on Post, under Cover, then press Apply cover in Publishing tools', null],
  ['Studio → Edit → Captions', 'Edit, under Captions', null],
  ['Studio → More tools → AI clips', `${OLDER}, under AI clips`, older],
  ['Studio → Poori AI video → Stop', 'Make, with Stop the voice', null],
  ['use Studio → Poori AI video → Stop', 'press Stop the voice on Make', null],
  ['stopped from Studio → Poori AI video → Stop', 'stopped on Make with Stop the voice', null],
  ['Studio → Animated video', 'the animated presenter on Make', null],
  ['Studio → Full AI video', 'Make', null],
  ['Studio → Record voice', 'Record', null],
  ['Studio → Add narration / media', 'Record', null],
  ['Studio → Record → Check a test take', `${LAYOUT}, Check a test take`, older],
  ['Studio → this item → "Record manual post"', 'Post, "I posted it myself"', null],
  ['In the app: Studio → this item → "Record manual post"', 'In the app, on Post, press "I posted it myself"', null],
  ['Edit → Hooks / CTA', 'Script', null],
  ['Edit → YouTube title', 'Post, under Title', null],
  ['Edit room → Media', `the Edit room of ${OLDER}, under Media`, older],
  ['Settings, under Publishing rules', RULES, to('rules', 'publishing.mode')], // the older look still calls the section so
  // Publishing
  ['Publishing → Accounts', ACCOUNTS, to('accounts')],
  ['Publishing → Instagram', `${ACCOUNTS}, Instagram Reels`, to('accounts', 'instagram')],
  ['Publishing → Connect Instagram', `${ACCOUNTS}, Instagram Reels`, to('accounts', 'instagram')],
  ['Publishing → Facebook', `${ACCOUNTS}, Facebook Page`, to('accounts', 'facebook')],
  ['Publishing → Posts', 'Publishing tools', tools], // Apply cover is only there
  ['Publishing → Import posted links', 'Publishing tools, Import posted links', tools],
  ['Publishing → Retry', 'Post, Try again', null],
  ['Publish → Instagram: normal Reel', 'Post, Instagram: normal Reel', null],
  ['Posts → this post', 'Post, under Your posts', null],
  // "Check platform", "Cancel" and "Not on my account" are on the Post screen of this look: the old page is not named
  ['in Publishing → Posts (new pages: "Open publishing tools")', 'on the Post screen', null],
  [' (old page: in Publishing → Posts)', '', null],
  [' (old page: Publishing → Posts)', '', null],
  // Numbers, ideas, sources, comments, operations
  ['Analytics → Numbers due', 'Results, under Posts that wait', '#/results'],
  ['Results → Numbers due', 'Results, under Posts that wait', '#/results'],
  ['Results → Published links → Numbers…', 'Results, under Posts that wait', '#/results'],
  ['Results → Published links', 'What the app learned, under Posts made outside the app', '#/learned'],
  ['Results → Experiments', 'What the app learned, under What is being tried', '#/learned'],
  ['Reports & learning → Rules', 'What the app learned, under Rules', '#/learned'],
  ['the dashboard → Reports & learning → Rules', 'What the app learned, under Rules', '#/learned'],
  ['Analytics → Metric definitions', `${OLDER}, under Metric definitions`, older],
  ['Ideas → Sources', 'Ideas, under Sources', '#/ideas'],
  ['Ideas → More tools', 'Ideas, under Sources', '#/ideas'],
  ['with Add URL (Research page, or Ideas → More tools)', 'with Paste a link on Ideas', '#/ideas'],
  ['Research → Topics → "Use in calendar"', 'Ideas, under All topics', '#/ideas'],
  ['Research → Idea inbox', 'Ideas', '#/ideas'],
  ['More → Sources', 'Check, under Sources', null],
  ['(More → Sources): if the page still says what the video cites, press "Page still says this"',
    '(on Check, under Sources): if the page still says what the video cites, press "This page still says it"', null],
  ['"Page still says this" if it still holds (in Checks; in the old Studio: More → Sources)',
    '"This page still says it" if it still holds (on Check, under Sources)', null],
  ['Community → Corrections', 'Comments, under Corrections', '#/comments'],
  ['Community → Comment → DM first', 'Comments, under Comment to DM, first', '#/comments'],
  ['Operations → Jobs', OPS, to('operations', 'jobs')],
  ['Operations → Costs', `${OPS}, What it cost`, to('operations', 'costs')],
  ['Operations → Costs → Kaggle accounts', `${OPS}, Kaggle accounts`, to('operations', 'cloud')],
  ['Operations → Backups', `${OPS}, Save a backup`, to('operations', 'backups')],
  ['Operations → Ops Pulse', `${OPS}, Connections`, to('operations', 'health')],
  ['Operations → clean up old renders', `${OPS}, Old files and disk room`, to('operations', 'cleanup')],
  // the few places the server names without an arrow
  ['in Setup', 'in Settings', '#/settings'],
  ['(Setup)', '(Settings)', '#/settings'],
  ['unless Setup says keep', 'unless Settings say keep', '#/settings'],
  ['Setup is unchanged', 'Settings are unchanged', '#/settings'],
  ['Setup has no number', 'Settings have no number', '#/settings'],
  ['record the post URL in the Studio first', 'record the post URL on Post first', null],
  ['cover in Studio', 'cover on Post', null],
  ['from the Studio', 'from Post', null],
  ['ending in Studio', 'ending on Edit', null],
  ['recording in Studio, or say', 'recording on Edit, or say', null],
  ['Upload it again in Studio', `Upload it again in ${OLDER}`, older],
  ['Open the video in Studio and check that screen', `Open the video in ${OLDER} and check that screen`, older],
  ['"Not private" in Studio', `"Not private" in ${OLDER}`, older],
  ['in the Studio list', 'in My videos', '#/videos'],
  ['the Voice step in Studio', 'the voice on Make', null],
  ['in Studio to create the narration asset', 'on Make to create the narration asset', null],
  ['in Studio and start "AI voice video"', 'on Make and start the AI voice video', null],
  ['Start "Poori AI video" in Studio', 'Start the AI voice video on Make', null],
  ['recording made in Studio', 'recording made on Record', null],
  ['Your Studio recording', 'Your recording', null],
  ['your Studio recording', 'your recording', null],
  ['Add your takes in AI Edit first', 'Add your takes on Record first', null],
  ['join them in AI Edit first', 'join them on Your takes first', null],
  ['on the Publishing page', `in ${ACCOUNTS}`, to('accounts')],
  ['check platform on the Publishing page', 'check platform on the Post screen', null],
  ['(Publishing page)', '(Post screen)', null],
  ['Research page', 'Ideas screen', '#/ideas'],
  ['in Ideas → Evidence (or Ideas → More tools → Evidence), press "Flag…" beside the source and save it as "active"',
    'on Ideas, under All topics, open the story and press "It is fine after all" beside the source (if the story is no longer listed: in the older app, under Ideas, More tools, Evidence, "Flag…", then "active")', '#/ideas'],
].map(([old, name, href]) => [old, Object.freeze({ name, href })]));

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Longest first. A key inside a longer chain of another company ("… → Edit → Cover") or of YouTube Studio is not ours. A key that
// ends in a word must end there; one without an arrow must also not be the start of a longer name ("in Studio Ghibli", "in Setup → X").
const source = ([...PLACES.keys()]).sort((a, b) => b.length - a.length).map((old) => {
  const whole = /[\p{L}\p{N}]$/u.test(old) ? '(?![\\p{L}\\p{N}])' : '';
  const alone = old.includes('→') ? '' : '(?! ?→)(?! \\p{Lu})';
  return `${literal(old)}${whole}${alone}`;
}).join('|');
// a further step after a known place ("Setup → AI → Groq model") becomes a comma
const KNOWN = new RegExp(`(\\b(?:in|In) )??(?<!→ )(?<!YouTube )(${source})( → )?`, 'gu');
const SCREEN = /^(Post|Edit|Make|Record|Ideas|Results|Check|Comments|Your takes)\b/;

/** The known places only: the sentence with their new names. */
export function knownPlaces(text) {
  return text.replace(KNOWN, (all, before = '', old, more) => {
    const { name } = PLACES.get(old);
    // "in Studio → Cover" is "on Post, under Cover"
    const lead = before && SCREEN.test(name) ? `${before[0] === 'I' ? 'On' : 'on'} ` : before;
    return `${lead}${name}${more ? ', ' : ''}`;
  });
}

const FIRST = Object.freeze({ Setup: 'Settings', Studio: 'your video', Publishing: 'Post' });
const UNKNOWN = /(?<!→ )(?<!YouTube )\b(Setup|Studio|Publishing) → /g;

/** A server sentence in the words of this look. Anything that is not a text comes back as it is. */
export function placeNames(text) {
  if (typeof text !== 'string') return text;
  return knownPlaces(text).replace(UNKNOWN, (all, word) => `${FIRST[word]}, `);
}
