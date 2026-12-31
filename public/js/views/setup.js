import { api, act, html, mount, field, tabs, readForm, badge, fmtDate, toast, scrollBehavior } from '../lib.js';
import { SETTINGS } from '../strings.js';
import { renderPhone } from './phone-setup.js';
import { mountAiChooser } from './ai-chooser.js';
import { parseAlwaysBlur } from './screen-panel-text.js';
import { AGENTROUTER_OFF, AI_PROVIDER_FIELDS } from './ai-provider-fields.js';
import { closedNotes, freeKeyWarning, legRowsHtml, mainAiGroqNote } from './ai-leg-status.js'; // groq-cf leg
import { scoreboardCard } from './ai-compare.js';
import { helpWithValue } from './setup-help.js';
import { suggestSwitchCard, wireSuggestSwitch } from './setup-suggest.js';

const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

const CARD_STYLES = [{ value: 'blue', label: 'Blue & White' }, { value: 'pink', label: 'Pink Vivid' }, { value: 'neo', label: 'Neo-Pop' }];

// [path, label, type, help, options]
const SECTIONS = {
  brand: [
    ['brand.name', 'Brand name'], ['brand.positioning', 'Positioning', 'textarea'], ['brand.promise', 'Brand promise (shown in descriptions)'], ['brand.tone', 'Tone of voice'],
    ['brand.handles.instagram', 'Instagram handle (shown on end cards)'], ['brand.handles.youtube', 'YouTube handle'],
    ['brand.colors.accent', 'Highlight colour', 'color', 'The progress bar, the last line of the big hook, the words that pop up and the glow of picture posts. Video cards use the card styles below.'], ['brand.colors.primary', 'Second colour', 'color', 'Only in picture posts.'],
    ['audience.segments', 'Audience segments (one per line)', 'lines'], ['audience.skillLevel', 'Skill level'], ['audience.geography', 'Geography'],
    ['audience.language', 'Content language', 'select', 'Template drafts are English; Hindi/Hinglish needs an AI provider or manual writing.', ['en', 'hi', 'hinglish']],
    ['brand.cardStyles.ai_tech_news', 'Card style: AI & tech news', 'select', 'Blue & White = clean, blue band and white cards · Pink Vivid = bold pink gradient · Neo-Pop = bright paper, black-outline cards. Studio → AI Edit can pick another for one video.', CARD_STYLES],
    ['brand.cardStyles.tech_gadget', 'Card style: phones and gadgets', 'select', '', CARD_STYLES],
    ['brand.cardStyles.ai_tool', 'Card style: AI tools and how-to', 'select', '', CARD_STYLES],
    ['brand.cardStyles.workaround', 'Card style: tips and workarounds', 'select', '', CARD_STYLES],
    ['brand.cardStyles.other', 'Card style: everything else', 'select', '', CARD_STYLES],
  ],
  production: [
    ['production.style', 'Style', 'select', '', ['faceless', 'creator_led']],
    ['production.ideasPerDay', 'Ideas per day', 'number'], ['production.durationTargetSeconds', 'Target duration (s)', 'number'], ['production.durationMinSeconds', 'Minimum duration (s)', 'number'], ['production.durationMaxSeconds', 'Maximum duration (s)', 'number'],
    ['production.wordsPerSecond', 'Narration pace (words / second, for estimates)', 'number'],
    ['production.voice.provider', 'Voice', 'select', 'kokoro = free local neural voice (recommended, Apache-2.0) · sapi = Windows voice · piper = local neural (install separately) · openai / elevenlabs = paid · indicf5 = your cloned Hindi voice (free, Kaggle GPU, ~25 min) · voxcpm2 = your cloned voice (free, Kaggle GPU, ~30 min; needs your Kaggle account; IndicF5 is the backup if voxcpm2 has issues) · upload = your recordings', ['kokoro', 'sapi', 'piper', 'openai', 'elevenlabs', 'indicf5', 'voxcpm2', 'zonos', 'upload']],
    ['production.voice.kokoroVoice', 'Kokoro voice', 'select', 'af_ / am_ = American female / male · bf_ / bm_ = British. Use “Preview” below.', ['af_heart', 'af_bella', 'af_nicole', 'af_sarah', 'am_michael', 'am_fenrir', 'am_puck', 'bf_emma', 'bm_george', 'bm_fable']],
    ['production.voice.kokoroSpeed', 'Kokoro speed (0.7–1.4; 1.1 suits Shorts)', 'number'],
    ['production.voice.sapiVoice', 'Windows voice name', 'text', 'See the list below.'], ['production.voice.rate', 'Windows voice rate (−5…5)', 'number'],
    
    ['production.voice.openaiModel', 'OpenAI TTS model'], ['production.voice.openaiVoice', 'OpenAI voice'], ['production.voice.elevenlabsVoiceId', 'ElevenLabs voice ID (consent needed for cloned voices)'], ['production.voice.elevenlabsModel', 'ElevenLabs model'],
    ['production.captions.source', 'Captions show', 'select', 'spoken = exactly what you said in your recording (natural, recommended) · script = the written script', ['spoken', 'script']],
    ['production.sfx.enabled', 'Sound design: a soft whoosh as each card or cutaway comes in (made here, no licence needed)', 'checkbox'],
    ['production.cleanup.enabled', 'Clean up my recordings: background noise, rumble, harsh "s" sounds, even levels (classic audio processing, not AI)', 'checkbox'],
    ['production.tighten.enabled', 'Jump cuts: remove long pauses and ums from your recordings', 'checkbox'], ['production.tighten.maxPause', 'Longest pause kept (s)', 'number'],
    ['production.captions.highlightWord', 'Highlight each word as it is spoken', 'checkbox'], ['production.captions.popScale', 'Captions: the spoken word pops (grows slightly as it is said)', 'checkbox'], ['production.captions.keyTerms', 'Colour the key words (pop-up words and numbers)', 'checkbox'], ['production.captions.fontSize', 'Caption size (px at 1080 wide)', 'number'], ['production.captions.maxWordsPerChunk', 'Max words per caption', 'number'], ['production.captions.maxLines', 'Max caption lines', 'number'], ['production.captions.maxCharsPerLine', 'Max characters per caption line', 'number'],
    ['production.captions.style', 'Caption style', 'select', 'chunk = classic multi-word captions (default, unchanged) · kinetic = word-by-word style: each word gets its own pop-in animation, key word in accent serif (adilet/vibha look)', ['chunk', 'kinetic']],
    ['production.captions.kinetic.variant', 'Kinetic variant', 'select', 'phrase = active word + next word in grey (adilet style, recommended) · word = active word only', ['phrase', 'word']],
    ['production.captions.kinetic.accent', 'Kinetic accent colour', 'text', "cardStyle = card style accent colour applied automatically (Blue & White → blue, Pink Vivid → pink, Neo-Pop → blue) · or enter a hex value such as #FF2E7E"],
    ['production.captions.kinetic.popMs', 'Kinetic pop duration (ms)', 'number', 'Time in milliseconds for the entrance scale-pop animation (default 120)'],
    ['production.captions.kinetic.serifScale', 'Kinetic serif scale', 'number', 'Key words pop to this size multiple (default 1.15). Instrument Serif looks smaller than Inter ExtraBold at the same font size — 1.15 visually matches them.'],
    ['production.safeArea.top', 'Safe area top (px)', 'number'], ['production.safeArea.bottom', 'Safe area bottom (px)', 'number', 'Keeps text above Instagram/YouTube buttons and captions. Captions of a face-first video (your face fills the frame) may end lower, once your face is measured; leave this at {value} (that is where the platform shows its own buttons and names).'], ['production.safeArea.left', 'Safe area left (px)', 'number'], ['production.safeArea.right', 'Safe area right (px)', 'number'],
    ['production.motion', 'Motion', 'select', 'dynamic = points appear as they are spoken + slow zoom + hook punch-in (best retention, slower render) · subtle = fades only · none = static', ['dynamic', 'subtle', 'none']],
    ['production.coldOpen', 'Cold open: the first 1–3 seconds show a real clip from later in the video (face-first videos; never an AI clip)', 'select', 'auto = your screen recording, else a stock clip, while you say the hook line · off = only where you pick one for a video (Studio → Layout & media)', ['auto', 'off']],
    ['production.autoPunchIn', 'Auto punch-in: your face reframes at a sentence start inside still stretches over 4 s (needs the punch-in zoom on)', 'checkbox'],
    ['production.progressBar', 'Progress bar along the top', 'checkbox'], ['production.scenePadSeconds', 'Pause between scenes (s)', 'number'], ['production.autoDraftDaysAhead', 'Auto-draft calendar slots this many days ahead (0 = off)', 'number'],
    ['hardware.x264Preset', 'Encoder speed (slower = smaller file)', 'select', '', ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']],
    ['production.finalQuality', 'Final video quality', 'select', 'best = the published video encoded more carefully (measured: clearly sharper textures; about a minute more for a 60 s video, a file ~40% larger) · fast = the encoder speed above, as before', ['best', 'fast']],
  ],
  strategy: [
    ['contentMix.tutorial', 'Tutorials & workflows (%)', 'number'], ['contentMix.news', 'Verified news (%)', 'number'], ['contentMix.experiment', 'Experiments / comparisons (%)', 'number'],
    ['research.scope', 'What the channel covers', 'select', 'ai_tech = AI and the tech your viewers use: phones, apps, telecom, payments, cyber safety, gadgets (news from the newspaper tech feeds too) · ai = AI only', ['ai_tech', 'ai']], ['research.dailyTime', 'Daily research time', 'time'], ['research.maxItemsPerSource', 'Items per source per run', 'number'], ['research.newsMaxAgeDays', 'News freshness window (days)', 'number'],
    ['research.trendingMinHnPoints', 'Hacker News points needed to call a topic "trending"', 'number'],
    ['research.excludeTopics', 'Topics to exclude (one per line)', 'lines'], ['research.competitors', 'Competitor references (one per line, for your notes)', 'lines'],
  ],
  publishing: [
    ['publishing.mode', 'Mode', 'select', 'Export only = files for manual upload · Publish approved = you click publish/schedule · Auto = rules below (still gated by QC, freshness and budget).', ['export_only', 'publish_approved', 'auto']],
    ['publishing.platforms', 'Platforms (one per line: youtube, instagram, facebook). Add facebook to send videos made for Instagram to your Facebook Page too.', 'lines'], ['publishing.timezone', 'Time zone (IANA)'],
    ['publishing.postTimes.youtube', 'Default YouTube time', 'time'], ['publishing.postTimes.instagram', 'Default Instagram time', 'time'], ['publishing.postTimes.facebook', 'Default Facebook time', 'time'],
    ['publishing.missedPolicy', 'If a slot is missed (PC asleep/off)', 'select', 'hold_for_review = never publish late automatically.', ['hold_for_review', 'publish_if_within_window', 'skip']],
    ['publishing.missedGraceMinutes', 'Grace period (minutes)', 'number'], ['publishing.lateWindowHours', 'Late window for "publish if within window" (hours)', 'number'], ['publishing.freshnessRecheckHours', 'Re-check time-sensitive sources within (hours)', 'number'],
    ['publishing.youtube.privacyStatus', 'YouTube privacy', 'select', '', ['public', 'unlisted', 'private']], ['publishing.youtube.categoryId', 'YouTube category ID (27 = Education)'],
    ['publishing.youtube.selfDeclaredMadeForKids', 'Made for kids', 'checkbox'], ['publishing.youtube.notifySubscribers', 'Notify subscribers', 'checkbox'],
    ['publishing.youtube.uploadEarlyWithPublishAt', 'Upload early as private with YouTube publishAt (works with the PC off; needs an audited API project)', 'checkbox'],
    ['publishing.instagram.graphVersion', 'Instagram Graph API version'], ['publishing.instagram.shareToFeed', 'Also share Reels to feed', 'checkbox'], ['publishing.instagram.maxHashtags', 'Max hashtags', 'number'],
    ['publishing.facebook.graphVersion', 'Facebook Graph API version'],
    ['publishing.instagram.uploadMethod', 'Instagram upload method', 'select', 'resumable = direct from this PC (recommended) · public_url = temporary tokenised link through your own HTTPS tunnel (its address goes in data\\local-tools.json as publicBaseUrl, on this PC only)', ['resumable', 'public_url']],
    ['publishing.auto.enabled', 'Enable automatic publishing rules', 'checkbox'], ['publishing.auto.allowedSeries', 'Series allowed for auto (series IDs, one per line)', 'lines'],
    ['publishing.auto.maxPerDay', 'Auto posts per day (max)', 'number'], ['publishing.auto.minEvidenceScore', 'Minimum topic score', 'number'],
    ['publishing.auto.preAcknowledged', 'Manual checks you pre-approve for auto (one per line: disclosure.ai, assets.voice, content.original_value). Source confirmation always needs a person.', 'lines'],
  ],
  ai: [
    ['ai.anthropic.effort', 'Claude: script effort', 'select', 'Higher effort = more thinking tokens = more cost.', ['low', 'medium', 'high', 'xhigh', 'max']], ['ai.anthropic.extractionEffort', 'Research extraction effort', 'select', '', ['low', 'medium', 'high']],
    ['ai.anthropic.fallbacks', 'Server-side refusal fallback', 'checkbox'], ['ai.anthropic.maxTokens', 'Max output tokens', 'number'],
    ['ai.openaiCompatible.label', 'OpenAI-compatible: label'], ['ai.openaiCompatible.baseUrl', 'OpenAI base URL (https://api.openai.com/v1, or OpenRouter / a local http://127.0.0.1:11434/v1)'],
    ['ai.openaiCompatible.inputPerMTok', 'OpenAI: input $ / million tokens', 'number'], ['ai.openaiCompatible.outputPerMTok', 'OpenAI: output $ / million tokens', 'number'],
    ['ai.local.baseUrl', 'Local Ollama address', 'text', 'Loopback only, e.g. http://127.0.0.1:11434. No API key, model pull or cloud fallback.'],
    ['ai.local.contextTokens', 'Local AI context (tokens, up to 8192)', 'number', 'Larger context uses more RAM. Overlong tasks are refused rather than silently losing sources.'],
    ['ai.local.maxOutputTokens', 'Local AI answer limit (tokens)', 'number'],
    ['ai.local.threads', 'Local AI CPU threads (1–4)', 'number'],
    ['ai.local.timeoutSeconds', 'Local AI time limit (seconds)', 'number'],
    ['ai.gemini.freeTier', 'Gemini key on the free tier (Google billing off): $0 charged', 'checkbox', 'If billing is on, uncheck "free tier" and enter your rates: until then the app will not call Gemini (main AI).'],
    ['ai.gemini.inputPerMTok', 'Gemini (main AI, billing on): input $ / million tokens', 'number'], ['ai.gemini.outputPerMTok', 'Gemini (main AI, billing on): output $ / million tokens', 'number'],
    ['ai.cacheResponses', 'Cache identical AI requests', 'checkbox'],
    ...AI_PROVIDER_FIELDS,
    ['budget.dailyUsd', 'Daily spending limit (USD)', 'number'], ['budget.monthlyUsd', 'Monthly spending limit (USD)', 'number'], ['budget.perJobMaxUsd', 'Per-job cap (USD)', 'number'],
  ],
  community: [
    ['community.fetchComments', 'Fetch comments twice a day (Instagram needs the comments permission: reconnect it after enabling)', 'checkbox'], ['community.draftReplies', 'Draft replies (always need your approval; sending one needs the comments permission: reconnect after enabling)', 'checkbox'],
    ['community.keywordDm.enabled', 'Comment → DM on Instagram: whoever comments a video\'s keyword gets your DM (each video\'s rule is set and switched on in Community → Comment → DM)', 'checkbox', 'Uses the comments permission. Off = no DM is sent, whatever the rules say.'],
    ['community.keywordDm.pollMinutes', 'Comment → DM: check new comments every (minutes)', 'number'], ['community.keywordDm.maxPerHour', 'Comment → DM: at most this many DMs an hour', 'number'], ['community.keywordDm.maxPerDay', 'Comment → DM: at most this many DMs a day', 'number'],
    ['community.keywordDm.autoOnPublish', 'Comment → DM: auto-enable the rule the moment the Instagram Reel publishes (only works when enabled above and an offer link is saved in Studio)', 'checkbox'],
    ['community.keywordDm.defaultMessage', 'Comment → DM: default DM message ({title} and {link} are replaced when you save an offer)', 'textarea', 'Use {title} for the video title and {link} for the offer link'],
    ['community.keywordDm.defaultEveryComment', 'Comment → DM: every comment triggers the DM (not just keyword comments) when using the offer card', 'checkbox'],
    ['community.keywordDm.captionCta', 'Comment → DM: line added to the Instagram caption when an offer is saved (empty = off)', 'text', 'Max 150 characters; appears just before the hashtag block'],
    ['community.keywordDm.followAsk', 'Comment → DM: ask to follow — a "Follow 🙏" button to your profile under the link (asks, never requires: the link is always in the same DM)', 'checkbox'],
    ['community.keywordDm.followLine', 'Comment → DM: the follow line under the DM text', 'text', 'Max 150 characters; empty = only the button'],
    ['analytics.snapshotAgesHours', 'Snapshot ages in hours (one per line)', 'lines'], ['analytics.weeklyReportDay', 'Weekly report day', 'select', '', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']], ['analytics.weeklyReportTime', 'Weekly report time', 'time'],
    ['analytics.minPostsForComparison', 'Minimum posts before comparing groups', 'number'],
    ['backup.keep', 'Backups to keep', 'number'], ['backup.dailyTime', 'Daily backup time', 'time'],
    ['backup.copyToDir', 'Backup folder off this laptop: your Google Drive (G:\\My Drive, with Google Drive for desktop), OneDrive or a USB disk. Each recording is stored there once and each day adds the database (subfolder ai-social-manager-vault); backups on this laptop then hold the database only. Empty = off'],
    ['backup.pruneRendersAfterDays', 'Delete working files of old renders after (days; approved/published videos and exports are kept)', 'number'],
  ],
  presenter: [
    ['presenter.defaultMode', 'Presenter for new videos', 'select', 'none = full-screen visuals · photo = your photo + your recorded voice · camera = you record each video on your phone · avatar = an AI clip made from your photo (labelled as AI) · animated = Muse animated avatar presenter (lip-synced, rig configured in local-tools.json)', ['none', 'photo', 'camera', 'avatar', 'animated']],
    ['presenter.focusY', 'Where your face centre is in the photo (0 = top, 1 = bottom)', 'number'],
    ['presenter.presenterHeight', 'Presenter height in px (of 1920; the clip half gets the rest)', 'number'],
    ['presenter.speakingIndicator', 'Show a live voice waveform under your photo', 'checkbox'],
    ['presenter.jumpZoom', 'Camera clips: punch in slightly on every other point (editor-style)', 'checkbox'],
    ['presenter.cameraLayout', 'Camera clips: layout', 'select', 'face = your face full frame, visuals as floating cards on top, white-box hook line (the format behind the biggest creator reels) · split = you on top, visuals below', ['face', 'split']],
    ['presenter.splitOrder', 'Half screen: who is on top', 'select', 'faceTop = you on top, the clip below · clipTop = the clip on top, clear of the caption and buttons the platforms draw at the bottom, and you below. Each video can choose its own (Studio → AI Edit).', ['faceTop', 'clipTop']],
    ['aiEdit.fromRecorder', 'Studio recordings and laptop takes go through AI Edit by themselves (offline faster-whisper when selected and configured, otherwise Kaggle; cut line by line, joined, then rendered; a line you did not say waits for you). Off = render as recorded, added takes wait for your buttons', 'checkbox'],
    ['aiEdit.engine', 'Joining your takes', 'select', 'lines = each line of the script from its best telling, cut on your voice: slips, hesitations and long pauses out, a line in no take waits for your OK (review 104\'s method) · points = one part per point (the older way)', ['lines', 'points']],
    ['aiEdit.speed', 'Your pace when takes are joined (1 = as recorded, up to 1.05; each video can choose its own)', 'number'],
    ['aiEdit.pauseScale', 'Pauses kept between your sentences (1 = review 104\'s; 0.9 = 10 % shorter, 1.1 = 10 % longer)', 'number'],
    ['aiEdit.gapSeconds', 'Pause between two pieces of your takes inside a point (s)', 'number'],
    ['aiEdit.pointGapSeconds', 'Pause where a new point starts (s)', 'number'],
    ['presenter.background', 'Camera clips: background (default for new videos)', 'select', 'original = the room as recorded · studio = you are cut out (a small local model, nothing uploaded) and placed in a designed studio with a light colour grade; your video and voice stay real, and the descriptions say the background was added', ['original', 'studio']],
    ['presenter.look', 'Camera clips in your room: look (default for new videos)', 'select', 'polish = review 104\'s light polish, measured on each clip: your face a little brighter and warmer, sharper, less noise, the bright wall eased; nothing generated, your face stays real · depth = the same polish, and your own room softly out of focus behind you, a touch darker (you are cut out by the same small local model as the studio; a few minutes more per video, the first time) · original = as recorded. Each video can change it (Studio → AI Edit → Look)', ['polish', 'depth', 'original']],
    ['production.timing.method', 'Timing for your recordings', 'select', 'faster-whisper = offline CPU int8 using separately installed local files (no upload/download) · whisper = existing on-device ONNX model · deepgram = cloud speech recognition, needs a key · estimate = word count, requires manual timing review', ['faster-whisper', 'deepgram', 'whisper', 'estimate']],
    ['stock.orientation', 'Stock clip shape to search for', 'select', '', ['portrait', 'square', 'landscape']],
    ['stock.maxClipMB', 'Largest stock clip to download (MB)', 'number'],
  ],
  screenTutorial: [
    ['production.screenTutorial.privacyBlur', 'Blur private details on screen recordings', 'checkbox', 'Windows OCR finds emails, phones, OTPs, cards, Aadhaar, PAN, bank numbers, secrets, links and chat lists. Raw text is never stored or sent.'],
    ['production.screenTutorial.idleSpeedUp', 'Speed through loading and waiting', 'checkbox', 'Still or spinner-only stretches play fast; the action stays at 1×.'],
    ['production.screenTutorial.idleMaxSpeed', 'Max speed for idle stretches (2–8×)', 'number'],
    ['production.screenTutorial.stabilize', 'Steady a phone filming the laptop', 'select', 'auto = stabilise when the camera-shake score says it is needed · off = never', ['auto', 'off']],
    ['production.screenTutorial.followCursor', 'Zoom follows your mouse (laptop recordings made here)', 'checkbox', 'Only the mouse position and clicks are noted while you record (never the keyboard); they stay with the recording to steer its zoom.'],
  ],
  // R3-PORT-4: the 3D reel engine switch (off by default; the programs it needs are named in data\local-tools.json, not here)
  reelEngine: [
    ['engineReels.enabled', 'Reel engine (3D reels)', 'checkbox', 'Lets this app make 3D reels from a reel folder on this PC (Studio, Poori AI video). It opens Chrome and needs free memory and disk space while it works. Off until you turn it on. Nothing is published by it.'],
  ],
  automation: [
    ['review.humanOnly', 'Human-only: block AI voices and AI avatars in published videos (your voice, your face, your words); AI B-roll such as Veo clips is allowed only when labelled', 'checkbox'],
    ['review.acceptStandardAiDisclosure', 'Standing decision: accept the standard AI-voice disclosure (no AI images, no sponsorship) without asking each time', 'checkbox'],
    ['review.acceptedVoices', 'Standing decision: voices you have accepted (one per line, exactly as shown in QC)', 'lines'],
    ['notifications.notifyOnReview', 'Phone: send each video that is ready for review', 'checkbox'], ['notifications.notifyOnFailure', 'Phone: alert on failed jobs and publishing problems', 'checkbox'], ['notifications.notifyOnPublish', 'Phone: confirm each publish', 'checkbox'], ['notifications.dailyBrief', 'Phone: the daily plan every morning at 9', 'checkbox'],
    ['export.weeklyBundle', 'Build a weekly bundle of approved videos for native scheduling', 'checkbox'], ['export.weeklyBundleDay', 'Weekly bundle day', 'select', '', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']], ['export.weeklyBundleTime', 'Weekly bundle time', 'time'],
    ['export.carousel', 'Add an Instagram carousel (4:5 slides) to every export', 'checkbox'],
  ],
  cloud: [
    ['cloud.enabled', 'Render on a free Kaggle GPU instead of this PC (needs the Kaggle API token in Secrets)', 'checkbox', 'Your recordings, the script and your render settings go to your own private Kaggle space; the finished video comes back here for QC and your approval as usual.'],
    ['cloud.accelerator', 'Kaggle machine', 'select', 'NvidiaTeslaT4 = "GPU T4 x2" (recommended) · NvidiaTeslaP100 = one P100 · none = CPU only (uses no GPU hours)', ['NvidiaTeslaT4', 'NvidiaTeslaP100', 'none']],
    ['cloud.batchDelayMinutes', 'Wait this many minutes after a render request, so the next recordings join the same batch', 'number'],
    ['cloud.maxWaitMinutes', 'Give up on Kaggle after (minutes)', 'number'],
    ['cloud.voiceEnhance', 'AI voice clean-up in cloud renders: removes room noise from your own recordings (ClearVoice MossFormer2; your voice is not regenerated or changed)', 'checkbox'],
    ['cloud.fallbackToLaptop', 'If Kaggle fails, render on this PC instead (keeps the daily video on time)', 'checkbox'],
    ['cloud.keepOnKaggle', 'Keep the job file and notebook on Kaggle after a batch (off = deleted from Kaggle, recommended)', 'checkbox'],
    ['aiClips.engine', 'AI clips: model (Studio → Aur options → AI clips)', 'select', 'ltx = LTX-2.5, open weights · h3 = MiniMax H3, open weights, 480p only · h3fast = MiniMax H3 Flash (HyperFlow), 480p, about twice as fast as h3 · wan = Wan2.2 5B, Apache-2.0, experimental 480p on T4 with offloading; about 25 min per 5-second clip plus setup. Review a short shot before a full video.', ['ltx', 'h3', 'h3fast', 'wan']],
    ['aiClips.portraitSize', 'AI clips: size of a full-screen (9:16) clip', 'select', '720x1280 = sharper, about 10 min of GPU per 5-second clip · 480x832 = about 6 min', ['720x1280', '480x832']],
    ['aiClips.landscapeSize', 'AI clips: size of a half-screen clip (made square to fill the window)', 'select', '1280x720 = sharper (960x960) · 832x480 = faster (640x640)', ['1280x720', '832x480']],
    ['aiClips.maxPerRun', 'AI clips: most clips in one run (1–12)', 'number'],
    ['aiClips.maxMinutes', 'AI clips: longest one run may take on Kaggle (minutes, 60–600)', 'number'],
  ],
};

// Tab groups: each key maps to the SECTIONS keys it contains.
/** Returns true once the minimum fields for a working channel are filled. */
function isOnboardingComplete(s) {
  return Boolean(
    s && s.brand && s.brand.name &&
    (s.brand.handles?.instagram || s.brand.handles?.youtube) &&
    s.presenter?.photoAssetId,
  );
}

const GROUPS = {
  creator: ['brand', 'presenter'],
  production: ['production', 'screenTutorial', 'reelEngine'],
  ai: ['ai'],
  publishing: ['publishing', 'automation'],
  advanced: ['strategy', 'community', 'cloud'],
};

const BATCH_TONE = { done: 'succeeded', failed: 'failed' };

async function cloudCard() {
  const { active, batches } = await api('GET', '/api/cloud/batches');
  return html`<div class="card"><h3>Kaggle account</h3>
    <p class="small">1. On kaggle.com: Settings → Phone verification (needed for GPUs). 2. Settings → API Tokens → Generate New Token. 3. Paste it here in Setup → Secrets → Kaggle API token (never in chat). 4. Tick the box above and Save. Free quota: 30 GPU hours a week; one video takes about 10 minutes.</p>
    <button class="btn" data-kaggle type="button">Check Kaggle connection</button> <span class="small" id="kaggle-who">${active ? 'Cloud rendering is on.' : 'Cloud rendering is off.'}</span>
    <h3>Recent cloud batches</h3>
    ${batches.length ? html`<table><thead><tr><th>Started</th><th>Status</th><th>Videos</th><th>Size</th><th>Notes</th></tr></thead><tbody>
      ${batches.map((b) => html`<tr><td>${fmtDate(b.created_at)}</td><td>${badge(BATCH_TONE[b.status] ?? 'running', b.status)}</td><td>${(b.sent.length || b.contentIds.length)}</td><td>${b.bytes ? `${Math.round(b.bytes / 1024 ** 2)} MB` : '—'}</td>
        <td class="small">${b.error ?? (b.result?.outcomes ? `${b.result.outcomes.filter((o) => o.status === 'imported').length} imported${b.result.machine?.gpu ? ` · ${b.result.machine.gpu}${b.result.machine.gpuUsed ? '' : ' (cut-out on CPU)'}` : ''}` : '')}${b.result?.fallback?.length ? ` · ${b.result.fallback.length} rendered on this PC instead` : ''}</td></tr>`)}
    </tbody></table>` : html`<p class="muted small">None yet.</p>`}</div>`;
}

// The brand colours as one row of swatches with their hex codes (six full-width colour bars before).
function colourGroup(settings, fields) {
  return html`<fieldset class="colour-group"><legend>Brand colours</legend>${fields.map(([path, label]) => {
    const value = get(settings, path) ?? (getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#000000');
    return html`<label class="colour-field"><input type="color" name="${path}" value="${value}"><span><strong>${label.replace(/ colour$/i, '')}</strong><code>${value}</code></span></label>`;
  })}</fieldset>`;
}

/** A section's fields in order; its colours together where the first one was. */
function controlsFor(settings, fields) {
  const colours = fields.filter((f) => f[2] === 'color');
  return fields.map((f) => (f[2] !== 'color' ? controlFor(settings, f) : f === colours[0] ? colourGroup(settings, colours) : ''));
}

function controlFor(settings, [path, label, type = 'text', rawHelp = '', options = null]) {
  const v = get(settings, path);
  const help = helpWithValue(rawHelp, v);
  if (type === 'lines') return field({ label, name: path, type: 'textarea', value: (v ?? []).join('\n'), help, attrs: `data-type="${path === 'analytics.snapshotAgesHours' ? 'lines-num' : 'lines'}" rows="3"` });
  if (type === 'number') return field({ label, name: path, type: 'number', value: v, help, attrs: 'step="any" data-type="number"' });
  if (type === 'checkbox') return field({ label, name: path, type: 'checkbox', value: v, help });
  if (type === 'select') return field({ label, name: path, type: 'select', value: v, help, options });
  return field({ label, name: path, type: type === 'textarea' ? 'textarea' : type, value: v ?? '', help });
}

function collect(form) {
  const data = readForm(form);
  form.querySelectorAll('[data-type="lines-num"]').forEach((el) => {
    const parts = el.name.split('.');
    let cur = data;
    parts.slice(0, -1).forEach((p) => { cur = cur[p]; });
    cur[parts.at(-1)] = el.value.split('\n').map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);
  });
  return data;
}

// R4-W1: 6 tabs in the row, the other 7 under "More settings" (same 13 keys as TAB_KEYS in render)
const SETTINGS_TABS = [
  ['connections', 'Accounts'], ['creator', 'Brand and look'], ['production', 'Voice and video'],
  ['ai', 'AI'], ['publishing', 'Publishing rules'], ['operations', 'System'],
];
const SETTINGS_MORE_TABS = [
  ['advanced', 'Advanced'], ['secrets', 'Secrets'], ['memory', 'Brand memory'], ['phone', 'Phone access'],
  ['calendar', 'Calendar'], ['comment-dm', 'Inbox and DM rules'], ['theme', 'Theme'],
];

export async function render(el, _rest, params = {}) {
  const s = await api('GET', '/api/settings');
  let mode;
  try { mode = localStorage.getItem('settings-mode'); } catch (_) { mode = null; }
  if (!mode) {
    // New users (no handles yet) start in essential mode; returning users stay in advanced.
    const h = s.settings?.brand?.handles;
    mode = (h?.instagram || h?.youtube) ? 'advanced' : 'essential';
  }
  const onboardDone = s.settings.onboarding.completed || isOnboardingComplete(s.settings);
  mount(el, html`
    <!-- Settings sub-nav: Emergency stop (R4-W1: the six link chips are gone; those pages are Settings tabs) -->
    <div class="setup-subnav">
      <span class="subnav-spacer"></span>
      <button id="setup-estop" class="btn danger" type="button" title="Stops all publishing immediately">Emergency stop</button>
    </div>
    <div class="view-head"><div><h1>Settings</h1><p class="muted">Every default is an editable assumption. Credentials are entered only here (encrypted with Windows DPAPI) — never paste them into chat.</p></div>
    ${!onboardDone ? html`<button class="btn primary" data-done>Mark onboarding complete</button>` : html`<span class="badge good">Onboarding complete</span>`}</div>
    ${s.problems?.length ? html`<div class="alert warn"><div><strong>Some saved settings were no longer valid and use their defaults:</strong><ul class="small">${s.problems.map((p) => html`<li><code>${p.path || 'all settings'}</code> — ${p.message}${p.stored !== null && typeof p.stored !== 'object' ? ` (was: ${String(p.stored)})` : ''}</li>`)}</ul><p class="small">Check those values below; the next Save keeps everything else as it was.</p></div></div>` : ''}
    ${s.aiPause ? html`<div class="alert info"><div><strong>Main AI (${s.aiPause.model}) is currently skipped — scripts are being written using the free fallback (Gemini).</strong><p class="small">Reason: ${s.aiPause.reason}. The app will retry automatically after ${fmtDate(s.aiPause.until)}; or immediately when a new API key is saved in Secrets.</p></div></div>` : ''}
    <div class="settings-mode-tabs row">
      <button class="btn${mode === 'essential' ? ' primary' : ''}" data-mode="essential" type="button">${SETTINGS.SETTINGS_ESSENTIAL_TAB}</button>
      <button class="btn${mode === 'advanced' ? ' primary' : ''}" data-mode="advanced" type="button">${SETTINGS.SETTINGS_ADVANCED_TAB}</button>
    </div>
    <div class="tabs" id="s-tabs" ${mode === 'essential' ? 'hidden' : ''}></div>
    <details id="s-more" ${mode === 'essential' ? 'hidden' : ''}><summary class="btn">More settings ▾</summary>
      <div class="row">${SETTINGS_MORE_TABS.map(([k, label]) => html`<button type="button" class="btn sm" data-more="${k}">${label}</button>`)}</div>
    </details><div id="s-body"></div>`);
  const body = el.querySelector('#s-body');
  el.querySelector('[data-done]')?.addEventListener('click', (e) => act(e.target, async () => {
    await api('PUT', '/api/settings', { onboarding: { completed: true } });
    window.dispatchEvent(new Event('app:settings-changed'));
    toast('Onboarding marked complete');
  }));

  // Mode tabs: switch between First-time setup and Advanced
  el.querySelectorAll('[data-mode]').forEach((b) => {
    b.onclick = () => {
      localStorage.setItem('settings-mode', b.dataset.mode);
      render(el, _rest, params);
    };
  });

  // Emergency stop button in the sub-nav
  const setupEstop = el.querySelector('#setup-estop');
  if (setupEstop) {
    const opsData = await api('GET', '/api/ops').catch(() => null);
    let estopOn = opsData?.ops?.emergencyStop ?? false;
    function updateEstopBtn() {
      setupEstop.textContent = estopOn ? 'Emergency stop is ON — release' : 'Emergency stop';
      setupEstop.classList.toggle('on', estopOn);
    }
    updateEstopBtn();
    setupEstop.onclick = () => act(setupEstop, async () => {
      const next = !estopOn;
      if (next || confirm('Release the emergency stop? Paused publishing will resume.')) {
        const ops = await api('POST', '/api/ops/emergency-stop', { on: next });
        estopOn = ops.emergencyStop;
        updateEstopBtn();
        window.dispatchEvent(new CustomEvent('app:estop-changed', { detail: ops }));   // top-bar banner follows
        toast(estopOn ? 'Emergency stop ON: nothing will be published.' : 'Emergency stop released.');
      }
    });
    // released from the top-bar banner while this page is open: follow it (and stop listening once the page is gone)
    const onBanner = (e) => {
      if (!document.contains(setupEstop)) return window.removeEventListener('app:estop-banner', onBanner);
      estopOn = Boolean(e.detail?.emergencyStop);
      updateEstopBtn();
    };
    window.addEventListener('app:estop-banner', onBanner);
  }

  async function sectionView(key, target = body) {
    const fresh = (await api('GET', '/api/settings')).settings;
    let extra = '';
    if (key === 'production') {
      const [voices, kokoro, voiceRef] = await Promise.all([
        api('GET', '/api/voices').catch(() => []),
        api('GET', '/api/voices/kokoro').catch(() => ({ voices: [], modelReady: false })),
        api('GET', '/api/settings/voice-ref').catch(() => ({ ready: false, assetId: null, name: null, transcript: '' })),
      ]);
      const refStatus = voiceRef.ready
        ? html`<p class="small success">Clip set: <strong>${voiceRef.name}</strong> (uploaded ${fmtDate(voiceRef.createdAt)}). Transcript: "${voiceRef.transcript}"</p>`
        : html`<p class="small muted">No reference clip set yet. Upload one below.</p>`;
      extra = html`<details class="voice-card" open>
        <summary>Voice and timing</summary>
        <div class="card"><h3>Kokoro voices (free, runs on this PC)</h3>
        <p class="small">${kokoro.modelReady ? 'Model installed.' : 'Model not downloaded yet (~325 MB): run scripts\\setup.ps1, or the first preview/render downloads it.'} Licence: Apache-2.0 — commercial use allowed. Disclose it as a synthetic voice (the scripts already do).</p>
        <div class="row">${field({ label: 'Voice', name: 'kv', type: 'select', value: fresh.production.voice.kokoroVoice, options: kokoro.voices.map((v) => ({ value: v.id, label: v.label })) })}${field({ label: 'Speed', name: 'ks', type: 'number', value: fresh.production.voice.kokoroSpeed, attrs: 'step="0.05" min="0.7" max="1.4"' })}<button class="btn" data-preview type="button">Preview</button></div>
        <audio id="kokoro-audio" controls hidden></audio></div>
        <div class="card"><h3>IndicF5: your cloned voice (free, Kaggle GPU)</h3>
        <p class="small">Record an 8–12 s clip of you talking the way you do in your videos (lively, no music, no echo), upload it here with its exact transcript, then choose <strong>IndicF5</strong> as the voice. IndicF5 cuts a clip longer than 15 s, and the cut clip no longer matches its transcript, so the voice comes out garbled. The clip goes only to your own Kaggle dataset and never to any AI. Runs only on this laptop (not the phone). Needs a Kaggle account with GPU quota (~25 min per video).</p>
        ${refStatus}
        <label class="field"><span>Reference clip (.wav or .mp3, up to 30 MB)</span><input type="file" name="voiceRefFile" accept=".wav,.mp3"></label>
        <label class="field"><span>Transcript (what you say in the clip, max 500 characters)</span><textarea name="voiceRefTranscript" rows="3" maxlength="500" placeholder="Namaste doston, aaj main aapko bataunga…">${voiceRef.transcript ?? ''}</textarea></label>
        <label class="check field small"><input type="checkbox" name="voiceRefConsent"><span>This is my own voice.</span></label>
        <div class="row"><button class="btn primary" data-voice-ref type="button">Save reference clip</button>${voiceRef.ready ? html`<button class="btn danger" data-voice-ref-clear type="button">Clear</button>` : ''}</div>
        </div>
        <div class="card"><h3>Windows voices on this PC</h3>${voices.length ? html`<ul>${voices.map((v) => html`<li><code>${v.name}</code> (${v.culture})</li>`)}</ul>` : html`<p class="muted small">None found.</p>`}<p class="help">Add more under Windows Settings → Time &amp; language → Speech. For Hindi narration install a Hindi voice or upload your own recording.</p></div>
        </details>`;
    }
    if (key === 'screenTutorial') {
      const raw = (fresh.production?.screenTutorial?.alwaysBlur ?? []).join('\n');
      extra = html`<div class="card"><h3>Always blur these words</h3>
        <p class="small">Your name, email, number, company — they stay on this PC and are never sent anywhere.</p>
        <label class="field"><span>Words or phrases (one per line, 2–60 characters each)</span><textarea name="alwaysBlurRaw" rows="4" placeholder="your name&#10;your email&#10;your phone">${raw}</textarea></label>
        <p class="help muted small" id="st-blur-msg"></p>
        <button class="btn" data-save-blur type="button">Save always-blur list</button></div>`;
    }
    if (key === 'presenter') {
      const photos = (await api('GET', '/api/assets')).filter((a) => a.kind === 'presenter_photo');
      const current = photos.find((p) => p.id === fresh.presenter.photoAssetId);
      const animatedStatus = await api('GET', '/api/presenter/animated/status').catch(() => ({ configured: false, rigDir: null, rhubarbPath: null }));
      extra = html`<div class="card"><h3>Your presenter photo</h3>
        <p class="small">Front-facing, even light, plain background, head and shoulders, at least 1080 px wide. Used for "My photo" videos and as the cover face. It stays on this PC, but it appears in your videos and covers — which also go to Telegram if phone review is on — and in backups (including the backup folder, such as your Google Drive, if you set one).</p>
        ${current ? html`<div class="face-pick"><img src="${current.url}" alt="Your presenter photo"></div>` : html`<p class="muted small">No photo yet.</p>`}
        <label class="field"><span>Upload a photo (.jpg/.png)</span><input type="file" name="presenterPhoto" accept=".png,.jpg,.jpeg"></label>
        <label class="check field small"><input type="checkbox" name="presenterConsent"><span>This is me.</span></label>
        <button class="btn primary" data-photo type="button">Save photo</button></div>
      <div class="card" id="animated-rig-card"><h3>Animated presenter rig</h3>
        <p class="small">Muse animated avatar — rig directory and Rhubarb lipsync binary. Set these paths in <code>data\\local-tools.json</code> (cannot be changed in Settings). Once set, the "Make animated video" button will appear in Studio.</p>
        <div class="field"><span class="field-label">Rig directory</span><p class="muted small" id="animated-rig-dir">${animatedStatus.rigDir ? animatedStatus.rigDir : 'Not configured — set animatedRigDir in data\\local-tools.json'}</p></div>
        <div class="field"><span class="field-label">Rhubarb path</span><p class="muted small" id="animated-rhubarb-path">${animatedStatus.rhubarbPath ? animatedStatus.rhubarbPath : 'Not configured (neutral mouth only) — set animatedRhubarbPath in data\\local-tools.json'}</p></div>
        ${animatedStatus.configured ? html`<p class="small success-text">Rig configured. Set type = animated in the video in Studio to get the "Make animated video" button.</p>` : ''}</div>`;
    }
    if (key === 'automation') {
      extra = await telegramCard();
    }
    if (key === 'cloud') {
      extra = await cloudCard();
    }
    if (key === 'strategy') {
      extra = html`<div class="card"><h3>Series</h3><p class="small">Edit series in the JSON below (id, name, pillar tutorial|news|experiment, format, durationSeconds, needsDemo).</p><textarea id="series-json" rows="12" spellcheck="false">${JSON.stringify(fresh.series, null, 2)}</textarea><button class="btn" data-series type="button">Save series</button></div>`;
    }
    if (key === 'ai') {
      const sList = await api('GET', '/api/secrets').catch(() => []);
      const has = (name) => Boolean(sList.find((s) => s.name === name)?.configured);
      // A key for Groq or Cloudflare (or AgentRouter) alone is not enough: they only take public work, so private tasks would have no free AI.
      const keyWarning = freeKeyWarning({ freeFallbacks: fresh.ai.freeFallbacks, has }); // groq-cf leg
      if (keyWarning === 'none') {
        extra = html`<div class="card settings-warn"><p><strong>Free fallbacks is on but no key is stored.</strong> Go to the Secrets tab and enter a <strong>Gemini API key</strong>, an <strong>OpenRouter key</strong>, a <strong>Groq key</strong> or a <strong>Cloudflare token with its account ID</strong> — only then will the free fallback work.</p></div>`;
      } else if (keyWarning === 'public_only') {
        extra = html`<div class="card settings-warn"><p><strong>Only Groq or Cloudflare keys are stored.</strong> They get public work only, so private work (comments, your requests, AI Edit) has no free AI. Add a <strong>Gemini</strong> or <strong>OpenRouter</strong> key for that.</p></div>`;
      }
      for (const note of closedNotes(fresh)) extra = html`${extra}<div class="card settings-warn"><p>${note}</p></div>`;
      const groqNote = mainAiGroqNote(fresh);
      if (groqNote) extra = html`${extra}<div class="card settings-warn"><p>${groqNote}</p></div>`;
      const legBudgets = (await api('GET', '/api/ai/health').catch(() => null))?.legs ?? []; // the app's own daily limit per Groq / Cloudflare
      // AgentRouter stays a muted line: off for the app (its terms forbid content work). Then the AI comparison scoreboard.
      const tools = await api('GET', '/api/production/tools').catch(() => null);
      extra = html`${extra}${legRowsHtml({ settings: fresh, has, budgets: legBudgets })}<div class="card"><h3>Free production tools on this PC</h3>
        <p class="small">Readiness only. This check does not install, download, generate or upload anything.</p>
        ${tools ? html`<p><strong>Local AI:</strong> ${tools.localAi.ready ? 'available' : 'setup needed'} — ${tools.localAi.note}</p><p><strong>Offline speech timing:</strong> ${tools.speech.ready ? 'available' : 'setup needed'} — ${tools.speech.note}</p><p><strong>FFmpeg:</strong> ${tools.ffmpeg.ready ? 'available' : 'setup needed'} — ${tools.ffmpeg.note}</p>` : html`<p class="muted">Readiness check unavailable.</p>`}
        <p class="help">Setup and model licences: docs/FREE-PRODUCTION.md in this project. AI Edit → Local AI uses the local model saved above; it does not change your publishing review settings.</p></div><p class="muted small compare-off">${AGENTROUTER_OFF}</p>${await scoreboardCard()}`;
    }
    mount(target, html`${key === 'ai' ? html`<div id="ai-chooser-slot"></div>${suggestSwitchCard(fresh)}` : ''}<form id="settings-form" class="card"><div class="grid g2">${controlsFor(fresh, SECTIONS[key])}</div><button class="btn primary" type="submit">Save</button></form>${extra}`);
    target.querySelectorAll('.colour-field input').forEach((input) => {
      input.oninput = () => { input.parentElement.querySelector('code').textContent = input.value; };
    });
    // A saved photo whose file is gone shows that, not a broken picture.
    const photo = target.querySelector('.face-pick img');
    photo?.addEventListener('error', () => mount(photo.closest('.face-pick'), html`<p class="muted small">The saved photo's file is missing: upload it again.</p>`));
    if (key === 'ai') await mountAiChooser(target.querySelector('#ai-chooser-slot'), fresh, () => sectionView('ai', target));
    if (key === 'ai') wireSuggestSwitch(target);
    target.querySelector('#settings-form').onsubmit = (e) => {
      e.preventDefault();
      act(e.submitter, async () => {
        await api('PUT', '/api/settings', collect(e.target));
        window.dispatchEvent(new Event('app:settings-changed'));
      }, 'Settings saved');
    };
    target.querySelector('[data-kaggle]')?.addEventListener('click', (e) => act(e.target, async () => {
      const r = await api('POST', '/api/cloud/check', {});
      target.querySelector('#kaggle-who').textContent = `Connected to Kaggle as ${r.username}.`;
    }, 'Kaggle connection works'));
    target.querySelector('[data-series]')?.addEventListener('click', (e) => act(e.target, async () => {
      await api('PUT', '/api/settings', { series: JSON.parse(target.querySelector('#series-json').value) });
    }, 'Series saved'));
    target.querySelector('[data-preview]')?.addEventListener('click', (e) => act(e.target, async () => {
      e.target.textContent = 'Generating…';
      try {
        const r = await api('POST', '/api/voices/kokoro/preview', { voice: target.querySelector('[name=kv]').value, speed: Number(target.querySelector('[name=ks]').value) });
        const audio = target.querySelector('#kokoro-audio');
        audio.hidden = false;
        audio.src = r.url;
        await audio.play().catch(() => {});
      } finally {
        e.target.textContent = 'Preview';
      }
    }));
    wireTelegram(target, () => sectionView('automation', target));
    target.querySelector('[data-save-blur]')?.addEventListener('click', (e) => act(e.target, async () => {
      const rawText = target.querySelector('[name="alwaysBlurRaw"]')?.value ?? '';
      const { entries, error } = parseAlwaysBlur(rawText);
      const msg = target.querySelector('#st-blur-msg');
      if (msg) msg.textContent = error ?? '';
      await api('PUT', '/api/settings', { production: { screenTutorial: { alwaysBlur: entries } } });
      window.dispatchEvent(new Event('app:settings-changed'));
    }, 'Saved'));
    target.querySelector('[data-voice-ref]')?.addEventListener('click', (e) => act(e.target, async () => {
      const f = target.querySelector('[name=voiceRefFile]').files[0];
      if (!f) throw new Error('Choose a .wav or .mp3 file');
      if (!target.querySelector('[name=voiceRefConsent]').checked) throw new Error('Confirm that this is your own voice');
      const transcript = (target.querySelector('[name=voiceRefTranscript]')?.value ?? '').trim();
      if (!transcript) throw new Error('Add the transcript of what you say in the clip');
      const q = new URLSearchParams({ filename: f.name, voice_consent: '1', transcript });
      await api('POST', `/api/settings/voice-ref?${q}`, f, { raw: true, headers: { 'Content-Type': f.type || 'audio/wav' } });
      window.dispatchEvent(new Event('app:settings-changed'));
      await sectionView('production', target);
    }, 'Reference clip saved'));
    target.querySelector('[data-voice-ref-clear]')?.addEventListener('click', (e) => act(e.target, async () => {
      await api('DELETE', '/api/settings/voice-ref');
      window.dispatchEvent(new Event('app:settings-changed'));
      await sectionView('production', target);
    }, 'Reference clip cleared'));
    target.querySelector('[data-photo]')?.addEventListener('click', (e) => act(e.target, async () => {
      const f = target.querySelector('[name=presenterPhoto]').files[0];
      if (!f) throw new Error('Choose a photo');
      if (!target.querySelector('[name=presenterConsent]').checked) throw new Error('Confirm that this is you');
      const q = new URLSearchParams({ kind: 'presenter_photo', usage_rights: 'owned', voice_consent: '1', filename: f.name });
      const a = await api('POST', `/api/assets?${q}`, f, { raw: true, headers: { 'Content-Type': f.type || 'image/jpeg' } });
      await api('PUT', '/api/settings', { presenter: { photoAssetId: a.id } });
      window.dispatchEvent(new Event('app:settings-changed'));
      await sectionView('presenter', target);
    }, 'Photo saved'));
  }

  async function renderGroup(keys) {
    body.innerHTML = keys.map((k) => `<div id="grp-sec-${k}" class="settings-group-section"></div>`).join('');
    // take the containers before the first await: a fast tab switch replaces body meanwhile
    const targets = keys.map((k) => [k, body.querySelector(`#grp-sec-${k}`)]);
    for (const [k, target] of targets) {
      if (!target || !target.isConnected) return;
      await sectionView(k, target);
    }
  }

  async function telegramCard() {
    const t = await api('GET', '/api/telegram').catch((e) => ({ error: e.message }));
    if (t.error) return html`<div class="card"><h3>Phone review (Telegram)</h3><div class="alert danger">${t.error}</div></div>`;
    return html`<div class="card"><h3>Phone review (Telegram)</h3>
      <p class="small">Get each finished video on your phone with Approve / Reject buttons, plus alerts. Free. Messages go through Telegram's servers (video, title, QC summary) — see Operations → Data flows.</p>
      <ol class="small">
        <li>In Telegram, open <strong>@BotFather</strong> → <code>/newbot</code> → copy the token it gives you.</li>
        <li>Paste the token in Setup → Secrets → <em>Telegram bot token</em> (encrypted on this PC). ${t.tokenConfigured ? badge('pass', 'done') : badge('', 'not set')}</li>
        <li>Click <strong>Pair my phone</strong> below and send the code to your bot. Only that one chat is ever accepted.</li>
      </ol>
      ${t.paired ? html`<div class="alert good"><span>Paired with chat ${t.chatHint}${t.botUsername ? ` via @${t.botUsername}` : ''}. ${t.polling ? 'Listening for buttons.' : ''}</span></div>` : ''}
      ${t.pairing ? html`<div class="alert info"><span>Send <strong><code>${t.pairing.code}</code></strong> to ${t.botUsername ? html`<a href="https://t.me/${t.botUsername}" target="_blank" rel="noopener noreferrer">@${t.botUsername}</a>` : 'your bot'} within 10 minutes, then press Refresh.</span></div>` : ''}
      ${t.lastError ? html`<div class="alert warn"><span>${t.lastError}</span></div>` : ''}
      <div class="row">
        <button class="btn primary" data-tg="pair" type="button" ${t.tokenConfigured ? '' : 'disabled'}>${t.paired ? 'Pair again' : 'Pair my phone'}</button>
        ${t.paired ? html`<button class="btn" data-tg="test" type="button">Send test message</button><button class="btn ghost" data-tg="unpair" type="button">Unpair</button>` : ''}
        <button class="btn ghost" data-tg="refresh" type="button">Refresh</button>
      </div>
      <p class="help">Bot commands: /status · /queue · /stop (emergency stop) · /resume. Approving from the phone acknowledges the same warnings you would tick on the PC, so only use it after watching the video.</p></div>`;
  }

  function wireTelegram(root, redraw) {
    root.querySelectorAll('[data-tg]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        if (b.dataset.tg !== 'refresh') await api('POST', `/api/telegram/${b.dataset.tg}`);
        await redraw();
      }, { pair: 'Pairing code created', test: 'Test message sent', unpair: 'Unpaired' }[b.dataset.tg] ?? null);
    });
  }

  async function secretsView() {
    const list = await api('GET', '/api/secrets');
    mount(body, html`<div class="card"><p class="small">Values are encrypted with Windows DPAPI for your Windows account, stored in data/secrets, never shown again, never logged and never exported. Account tokens (YouTube/Instagram/Facebook) are created by the Connect and Paste-a-token buttons in Publishing, never typed here.</p>
      <table><thead><tr><th>Secret</th><th>Status</th><th>Set / replace</th><th></th></tr></thead><tbody>
      ${list.filter((x) => !x.internal).map((x) => html`<tr><td><strong>${x.label}</strong><div class="help">${x.group} · <code>${x.name}</code>${x.hint ? ` — ${x.hint}` : ''}</div></td><td>${x.configured ? html`${badge('pass', 'stored')}<div class="help">${fmtDate(x.updatedAt)} · ${x.scheme}</div>` : badge('', 'not set')}</td>
        <td>${x.removeOnly ? '' : html`<input type="password" autocomplete="off" data-secret="${x.name}" placeholder="Paste value">`}</td><td class="nowrap">${x.removeOnly ? '' : html`<button class="btn sm primary" data-save="${x.name}">Save</button>`}${x.configured ? html`<button class="btn sm ghost" data-remove="${x.name}">Remove</button>` : ''}</td></tr>`)}
      </tbody></table>
      <h3>Connected-account tokens</h3><ul class="small">${list.filter((x) => x.internal).map((x) => html`<li>${x.label}: ${x.configured ? 'stored' : 'none'}</li>`)}</ul></div>`);
    body.querySelectorAll('[data-save]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        const input = body.querySelector(`[data-secret="${b.dataset.save}"]`);
        await api('PUT', `/api/secrets/${b.dataset.save}`, { value: input.value });
        input.value = '';
        await secretsView();
      }, 'Stored (encrypted)');
    });
    body.querySelectorAll('[data-remove]').forEach((b) => {
      b.onclick = () => confirm('Remove this secret from this PC?') && act(b, async () => {
        await api('DELETE', `/api/secrets/${b.dataset.remove}`);
        await secretsView();
      }, 'Removed');
    });
  }

  async function memoryView() {
    const m = (await api('GET', '/api/settings')).brandMemory;
    mount(body, html`<form id="mem" class="card"><p class="small">Editable brand memory used by AI drafting: what to always do, what to avoid, and notes (e.g. learnings you have confirmed).</p>
      ${field({ label: 'Always (one per line)', name: 'doList', type: 'textarea', value: m.doList.join('\n'), attrs: 'data-type="lines"' })}
      ${field({ label: 'Avoid (one per line)', name: 'avoidList', type: 'textarea', value: m.avoidList.join('\n'), attrs: 'data-type="lines"' })}
      ${field({ label: 'Vocabulary / names to spell exactly (one per line)', name: 'vocabulary', type: 'textarea', value: m.vocabulary.join('\n'), attrs: 'data-type="lines"' })}
      ${field({ label: 'Notes', name: 'notes', type: 'textarea', value: m.notes, attrs: 'rows="6"' })}
      <button class="btn primary" type="submit">Save brand memory</button></form>`);
    body.querySelector('#mem').onsubmit = (e) => {
      e.preventDefault();
      act(e.submitter, () => api('PUT', '/api/brand-memory', readForm(e.target)), 'Saved');
    };
  }

  if (mode === 'essential') {
    // First-time setup: a single card with the key fields to get going
    const fresh = s.settings;
    const essentialFields = [
      ['brand.name', 'Brand name'],
      ['brand.handles.instagram', 'Instagram handle'],
      ['brand.handles.youtube', 'YouTube handle'],
      ['production.voice.provider', 'Voice engine', 'select', 'kokoro = free · indicf5 = your cloned Hindi voice · voxcpm2 = your cloned voice · zonos = your cloned voice, made on this laptop', ['kokoro', 'sapi', 'piper', 'openai', 'elevenlabs', 'indicf5', 'voxcpm2', 'zonos', 'upload']],
      ['brand.cardStyles.ai_tech_news', 'Default card style', 'select', '', [{ value: 'blue', label: 'Blue & White' }, { value: 'pink', label: 'Pink Vivid' }, { value: 'neo', label: 'Neo-Pop' }]],
    ];
    mount(body, html`<form id="settings-form" class="card">
      <p class="small muted">${SETTINGS.essentialHeading}</p>
      <div class="grid g2">${controlsFor(fresh, essentialFields)}</div>
      <button class="btn primary" type="submit">${SETTINGS.SETTINGS_ESSENTIAL_SAVE}</button>
      <a class="btn" href="#/publishing">&rarr; Connect accounts</a>
    </form>`);
    body.querySelector('#settings-form').onsubmit = (e) => {
      e.preventDefault();
      act(e.submitter, async () => {
        await api('PUT', '/api/settings', collect(e.target));
        window.dispatchEvent(new Event('app:settings-changed'));
      }, 'Settings saved');
    };
  } else {
    const TAB_KEYS = new Set(['creator', 'production', 'ai', 'publishing', 'advanced', 'secrets', 'memory', 'phone', 'calendar', 'connections', 'operations', 'comment-dm', 'theme']);
    const initTab = TAB_KEYS.has(params.tab) ? params.tab : 'creator';
    // R4-W1: the 7 less-used tabs sit in the "More settings" menu; picking one clears the row's highlight
    const tabBar = el.querySelector('#s-tabs');
    const moreBox = el.querySelector('#s-more');
    const moreBtns = [...moreBox.querySelectorAll('[data-more]')];
    const markMore = (k) => {
      const cur = moreBtns.find((b) => b.dataset.more === k);
      moreBtns.forEach((b) => { b.classList.toggle('primary', b === cur); if (b === cur) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
      moreBox.querySelector('summary').classList.toggle('primary', Boolean(cur));
      moreBox.querySelector('summary').textContent = cur ? `More settings: ${cur.textContent} ▾` : 'More settings ▾';
    };
    const onTab = (k) => {
      let run;
      if (k === 'secrets') run = secretsView;
      else if (k === 'memory') run = memoryView;
      else if (k === 'phone') run = () => renderPhone(body);
      else if (k === 'calendar')    run = async () => { const m = await import('./calendar.js');    const sub = document.createElement('div'); body.innerHTML = ''; body.appendChild(sub); m.render(sub, []); };
      else if (k === 'connections') run = async () => { const m = await import('./publishing.js');  const sub = document.createElement('div'); body.innerHTML = ''; body.appendChild(sub); m.render(sub, []); };
      else if (k === 'operations')  run = async () => { const m = await import('./operations.js'); const sub = document.createElement('div'); body.innerHTML = ''; body.appendChild(sub); m.render(sub, []); };
      else if (k === 'comment-dm')  run = async () => { const m = await import('./community.js');  const sub = document.createElement('div'); body.innerHTML = ''; body.appendChild(sub); m.render(sub, []); };
      else if (k === 'theme') run = () => {
        mount(body, html`<div class="card"><h3>Theme</h3><div class="row"><button class="btn" data-theme="auto" type="button">Auto</button><button class="btn" data-theme="light" type="button">Light</button><button class="btn" data-theme="dark" type="button">Dark</button></div></div>`);
        body.querySelectorAll('[data-theme]').forEach((b) => { b.onclick = () => window.dispatchEvent(new CustomEvent('app:theme', { detail: b.dataset.theme })); });
      };
      else { const keys = GROUPS[k] || [k]; run = keys.length === 1 ? () => sectionView(keys[0]) : () => renderGroup(keys); }
      run().then(() => {
        if (params.section) {
          const sec = params.section.toLowerCase();
          const target = [...body.querySelectorAll('label')].find((l) => l.textContent.trim().toLowerCase().startsWith(sec));
          target?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
        }
      }).catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`));
    };
    tabs(tabBar, SETTINGS_TABS, (k) => { markMore(k); onTab(k); }, initTab);
    moreBtns.forEach((b) => {
      b.onclick = () => {
        tabBar.querySelectorAll('button').forEach((x) => { x.classList.remove('active'); x.setAttribute('aria-selected', 'false'); });
        moreBox.open = false;
        markMore(b.dataset.more);
        onTab(b.dataset.more);
      };
    });
  }
}
