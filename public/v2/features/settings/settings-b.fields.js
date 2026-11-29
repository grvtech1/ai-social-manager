// R4-V2 P7-S2: the settings that Voice and video, Brand and look and Publishing rules draw, as data. A field is { path, kind, ... }; its words
// (label, hint, option names) are in strings/en.js block `settingsB`, looked up by path. Kinds: text, textarea, number, time, select, seg
// (a short pick of 2 to 3 shown side by side), switch, color, lines (one per line), multi (tick any of the options).
// `group` puts a field in a collapsed "more" area of its tab; `optionsFromServer` lets the page replace the options with the server's list.
// Pure: no DOM, no imports. test/v2-settings-b-logic.test.js checks every v1 field of these tabs is here with the same kind and options.
const f = (path, kind, extra = {}) => Object.freeze({ path, kind, ...extra });
const num = (path, extra) => f(path, 'number', { step: 'any', ...extra });
const sw = (path) => f(path, 'switch');
const sel = (path, options, extra) => f(path, 'select', { options: Object.freeze(options), ...extra });
const seg = (path, options) => f(path, 'seg', { options: Object.freeze(options) });
const freezeAll = (tabs) => Object.freeze(Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, Object.freeze(v)])));

const CARD_STYLES = ['blue', 'pink', 'neo'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const KOKORO = ['af_heart', 'af_bella', 'af_nicole', 'af_sarah', 'am_michael', 'am_fenrir', 'am_puck', 'bf_emma', 'bm_george', 'bm_fable'];

const VOICE = [
  sel('production.voice.provider', ['kokoro', 'sapi', 'piper', 'openai', 'elevenlabs', 'indicf5', 'voxcpm2', 'upload']),
  sel('production.voice.kokoroVoice', KOKORO, { optionsFromServer: true }),
  num('production.voice.kokoroSpeed', { min: 0.7, max: 1.4 }),
  f('production.voice.sapiVoice', 'text', { group: 'more' }),
  num('production.voice.rate', { group: 'more' }),
  f('production.voice.openaiModel', 'text', { group: 'more' }),
  f('production.voice.openaiVoice', 'text', { group: 'more' }),
  f('production.voice.elevenlabsVoiceId', 'text', { group: 'more' }),
  f('production.voice.elevenlabsModel', 'text', { group: 'more' }),
];

const CAPTIONS = [
  seg('production.captions.source', ['spoken', 'script']),
  seg('production.captions.style', ['chunk', 'kinetic']),
  sel('production.captions.kinetic.variant', ['phrase', 'word']),
  f('production.captions.kinetic.accent', 'text'),
  num('production.captions.kinetic.popMs'),
  num('production.captions.kinetic.serifScale'),
  sw('production.captions.highlightWord'),
  sw('production.captions.popScale'),
  sw('production.captions.keyTerms'),
  num('production.captions.fontSize'),
  num('production.captions.maxWordsPerChunk'),
  num('production.captions.maxLines'),
  num('production.captions.maxCharsPerLine'),
];

const VIDEO = [
  num('production.ideasPerDay'),
  num('production.durationTargetSeconds'),
  num('production.durationMinSeconds'),
  num('production.durationMaxSeconds'),
  num('production.wordsPerSecond'),
  sel('production.motion', ['dynamic', 'subtle', 'none']),
  seg('production.coldOpen', ['auto', 'off']),
  sw('production.autoPunchIn'),
  sw('production.progressBar'),
  num('production.scenePadSeconds'),
  num('production.autoDraftDaysAhead'),
  seg('production.finalQuality', ['best', 'fast']),
  sel('hardware.x264Preset', ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']),
  num('production.safeArea.top', { group: 'more' }),
  num('production.safeArea.bottom', { group: 'more' }),
  num('production.safeArea.left', { group: 'more' }),
  num('production.safeArea.right', { group: 'more' }),
];

const SOUND = [
  sw('production.sfx.enabled'),
  sw('production.cleanup.enabled'),
  sw('production.tighten.enabled'),
  num('production.tighten.maxPause'),
];

const RECORDINGS = [
  sw('aiEdit.fromRecorder'),
  seg('aiEdit.engine', ['lines', 'points']),
  num('aiEdit.speed'),
  num('aiEdit.pauseScale'),
  num('aiEdit.gapSeconds'),
  num('aiEdit.pointGapSeconds'),
  sel('production.timing.method', ['faster-whisper', 'deepgram', 'whisper', 'estimate']),
  sel('stock.orientation', ['portrait', 'square', 'landscape']),
  num('stock.maxClipMB'),
  sw('production.screenTutorial.privacyBlur'),
  f('production.screenTutorial.alwaysBlur', 'lines', { lineMin: 2, lineMax: 60 }),
  sw('production.screenTutorial.idleSpeedUp'),
  num('production.screenTutorial.idleMaxSpeed', { min: 2, max: 8 }),
  seg('production.screenTutorial.stabilize', ['auto', 'off']),
  sw('production.screenTutorial.followCursor'),
];

// The 3D reel engine's switch (R3-PORT; the classic Settings page had it in Production). Its status card is drawn by reel.view.js.
const REEL = [sw('engineReels.enabled')];

const CREATOR = [
  f('brand.name', 'text'),
  f('brand.promise', 'text'),
  f('brand.tone', 'text'),
  f('brand.handles.instagram', 'text'),
  f('brand.handles.youtube', 'text'),
  f('audience.segments', 'lines'),
  f('audience.skillLevel', 'text'),
  f('audience.geography', 'text'),
  seg('audience.language', ['en', 'hi', 'hinglish']),
];

const LOOK = [
  ...['background', 'surface', 'primary', 'accent', 'text', 'muted'].map((k) => f(`brand.colors.${k}`, 'color')),
  ...['ai_tech_news', 'tech_gadget', 'ai_tool', 'workaround', 'other'].map((k) => seg(`brand.cardStyles.${k}`, CARD_STYLES)),
];

const PRESENTER = [
  sel('presenter.defaultMode', ['none', 'photo', 'camera', 'avatar', 'animated']),
  num('presenter.focusY', { min: 0, max: 1 }),
  num('presenter.presenterHeight'),
  sw('presenter.speakingIndicator'),
  sw('presenter.jumpZoom'),
  seg('presenter.cameraLayout', ['face', 'split']),
  seg('presenter.splitOrder', ['faceTop', 'clipTop']),
  seg('presenter.background', ['original', 'studio']),
  sel('presenter.look', ['polish', 'depth', 'original']),
];

const MEMORY = [
  f('memory.doList', 'lines'),
  f('memory.avoidList', 'lines'),
  f('memory.vocabulary', 'lines'),
  f('memory.notes', 'textarea'),
];

const PUBLISHING = [
  seg('publishing.mode', ['export_only', 'publish_approved', 'auto']),
  f('publishing.platforms', 'multi', { options: Object.freeze(['youtube', 'instagram', 'facebook']) }),
  f('publishing.timezone', 'text'),
  f('publishing.postTimes.youtube', 'time'),
  f('publishing.postTimes.instagram', 'time', { group: 'more' }),
  f('publishing.postTimes.facebook', 'time', { group: 'more' }),
  sel('publishing.missedPolicy', ['hold_for_review', 'publish_if_within_window', 'skip']),
  num('publishing.missedGraceMinutes'),
  num('publishing.lateWindowHours'),
  num('publishing.freshnessRecheckHours'),
];

const PLATFORMS = [
  sel('publishing.youtube.privacyStatus', ['public', 'unlisted', 'private']),
  f('publishing.youtube.categoryId', 'text'),
  sw('publishing.youtube.selfDeclaredMadeForKids'),
  sw('publishing.youtube.notifySubscribers'),
  sw('publishing.youtube.uploadEarlyWithPublishAt'),
  f('publishing.instagram.graphVersion', 'text'),
  sw('publishing.instagram.shareToFeed'),
  num('publishing.instagram.maxHashtags'),
  seg('publishing.instagram.uploadMethod', ['resumable', 'public_url']),
  f('publishing.facebook.graphVersion', 'text'),
];

const showWhenAuto = { showIf: { path: 'publishing.mode', in: ['auto'] } };
const AUTO = [
  f('publishing.auto.allowedSeries', 'lines', showWhenAuto),
  num('publishing.auto.maxPerDay', showWhenAuto),
  num('publishing.auto.minEvidenceScore', showWhenAuto),
  f('publishing.auto.preAcknowledged', 'lines', showWhenAuto),
];

const AUTOMATION = [
  sw('review.humanOnly'),
  sw('review.acceptStandardAiDisclosure'),
  f('review.acceptedVoices', 'lines'),
  sw('notifications.notifyOnReview'),
  sw('notifications.notifyOnFailure'),
  sw('notifications.notifyOnPublish'),
  sw('notifications.dailyBrief'),
  sw('export.weeklyBundle'),
  sel('export.weeklyBundleDay', DAYS),
  f('export.weeklyBundleTime', 'time'),
  sw('export.carousel'),
];

const COMMENTS = [
  sw('community.fetchComments'),
  sw('community.draftReplies'),
  sw('community.keywordDm.enabled'),
  num('community.keywordDm.pollMinutes'),
  num('community.keywordDm.maxPerHour'),
  num('community.keywordDm.maxPerDay'),
  sw('community.keywordDm.autoOnPublish'),
  f('community.keywordDm.defaultMessage', 'textarea'),
  sw('community.keywordDm.defaultEveryComment'),
  f('community.keywordDm.captionCta', 'text', { max: 150 }),
  sw('community.keywordDm.followAsk'),
  f('community.keywordDm.followLine', 'text', { max: 150 }),
];

/** section -> tab -> fields. A tab with no fields (Theme) is drawn by its view. Tab ids that v1 had (creator, memory, theme, publishing, comment-dm) are kept. */
export const FIELDS = Object.freeze({
  voice: freezeAll({ voice: VOICE, captions: CAPTIONS, video: VIDEO, sound: SOUND, recordings: RECORDINGS, reel: REEL }),
  brand: freezeAll({ creator: CREATOR, look: LOOK, presenter: PRESENTER, memory: MEMORY, theme: [] }),
  rules: freezeAll({ publishing: PUBLISHING, platforms: PLATFORMS, auto: AUTO, automation: AUTOMATION, 'comment-dm': COMMENTS }),
});

/** The order of the tabs of each section. */
export const TAB_ORDER = Object.freeze(Object.fromEntries(Object.entries(FIELDS).map(([section, tabs]) => [section, Object.freeze(Object.keys(tabs))])));
