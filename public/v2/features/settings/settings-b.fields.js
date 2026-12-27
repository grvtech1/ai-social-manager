// R4-V2 P7-S2: the settings that Voice and video, Brand and look and Publishing rules draw, as data. A field is { path, kind, ... }; its words
// (label, hint, option names) are in strings/en.js block `settingsB`, looked up by path. Kinds: text, textarea, number, time, select, seg
// (a short pick of 2 to 3 shown side by side), switch, color, lines (one per line), multi (tick any of the options).
// `group` puts a field in a collapsed "more" area of its tab; `optionsFromServer` lets the page replace the options with the server's list.
// Pure: no DOM, no imports. test/v2-settings-b-logic.test.js checks every v1 field of these tabs is here with the same kind and options.
const f = (path, kind, extra = {}) => Object.freeze({ path, kind, ...extra });
const num = (path, extra) => f(path, 'number', { step: 'any', ...extra });
const sw = (path) => f(path, 'switch');
const sel = (path, options, extra) => f(path, 'select', { options: Object.freeze(options), ...extra });
const seg = (path, options, extra = {}) => f(path, 'seg', { options: Object.freeze(options), ...extra });
const freezeAll = (tabs) => Object.freeze(Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, Object.freeze(v)])));

const CARD_STYLES = ['blue', 'pink', 'neo'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const KOKORO = ['af_heart', 'af_bella', 'af_nicole', 'af_sarah', 'am_michael', 'am_fenrir', 'am_puck', 'bf_emma', 'bm_george', 'bm_fable'];

// An engine's own fields show only while that engine is picked (they keep their values when hidden).
const onlyFor = (...engines) => ({ showIf: { path: 'production.voice.provider', in: engines } });
const VOICE = [
  sel('production.voice.provider', ['kokoro', 'sapi', 'piper', 'openai', 'elevenlabs', 'indicf5', 'voxcpm2', 'zonos', 'upload']),
  sel('production.voice.kokoroVoice', KOKORO, { optionsFromServer: true, ...onlyFor('kokoro') }),
  num('production.voice.kokoroSpeed', { min: 0.7, max: 1.4, ...onlyFor('kokoro') }),
  f('production.voice.sapiVoice', 'text', { level: 'more', ...onlyFor('sapi') }),
  num('production.voice.rate', { level: 'more', ...onlyFor('sapi') }),
  f('production.voice.openaiModel', 'text', { level: 'more', ...onlyFor('openai') }),
  f('production.voice.openaiVoice', 'text', { level: 'more', ...onlyFor('openai') }),
  f('production.voice.elevenlabsVoiceId', 'text', { level: 'more', ...onlyFor('elevenlabs') }),
  f('production.voice.elevenlabsModel', 'text', { level: 'more', ...onlyFor('elevenlabs') }),
];

const MORE = { level: 'more' };
const CAPTIONS = [
  seg('production.captions.source', ['spoken', 'script']),
  seg('production.captions.style', ['chunk', 'kinetic']),
  num('production.captions.fontSize'),
  num('production.captions.maxWordsPerChunk'),
  sel('production.captions.kinetic.variant', ['phrase', 'word'], MORE),
  f('production.captions.kinetic.accent', 'text', MORE),
  num('production.captions.kinetic.popMs', MORE),
  num('production.captions.kinetic.serifScale', MORE),
  f('production.captions.highlightWord', 'switch', MORE),
  f('production.captions.popScale', 'switch', MORE),
  f('production.captions.keyTerms', 'switch', MORE),
  num('production.captions.maxLines', MORE),
  num('production.captions.maxCharsPerLine', MORE),
];

const VIDEO = [
  num('production.ideasPerDay'),
  num('production.durationTargetSeconds'),
  sel('production.motion', ['dynamic', 'subtle', 'none']),
  seg('production.coldOpen', ['auto', 'off']),
  num('production.autoDraftDaysAhead'),
  seg('production.finalQuality', ['best', 'fast']),
  num('production.durationMinSeconds', MORE),
  num('production.durationMaxSeconds', MORE),
  num('production.wordsPerSecond', MORE),
  f('production.autoPunchIn', 'switch', MORE),
  f('production.editorCards', 'switch', MORE),
  f('production.progressBar', 'switch', MORE),
  num('production.scenePadSeconds', MORE),
  sel('hardware.x264Preset', ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium'], MORE),
  num('production.safeArea.top', { level: 'more' }),
  num('production.safeArea.bottom', { level: 'more' }),
  num('production.safeArea.left', { level: 'more' }),
  num('production.safeArea.right', { level: 'more' }),
];

const SOUND = [
  sw('production.sfx.enabled'),
  sw('production.cleanup.enabled'),
  sw('production.tighten.enabled'),
  num('production.tighten.maxPause'),
];

const RECORDINGS = [
  seg('aiEdit.firstEdit', ['newest', 'all']),
  sw('aiEdit.fromRecorder'),
  seg('aiEdit.engine', ['lines', 'points']),
  num('aiEdit.speed'),
  sel('production.timing.method', ['faster-whisper', 'deepgram', 'whisper', 'estimate']),
  sw('production.screenTutorial.privacyBlur'),
  sel('stock.orientation', ['portrait', 'square', 'landscape'], MORE), // a tab shows six at first
  num('aiEdit.pauseScale', MORE),
  num('aiEdit.gapSeconds', MORE),
  num('aiEdit.pointGapSeconds', MORE),
  num('stock.maxClipMB', MORE),
  f('production.screenTutorial.alwaysBlur', 'lines', { lineMin: 2, lineMax: 60, level: 'more' }),
  f('production.screenTutorial.idleSpeedUp', 'switch', MORE),
  num('production.screenTutorial.idleMaxSpeed', { min: 2, max: 8, level: 'more' }),
  seg('production.screenTutorial.stabilize', ['auto', 'off'], MORE),
  f('production.screenTutorial.followCursor', 'switch', MORE),
];

// The 3D reel engine's two switches: the engine itself (R3-PORT; the classic Settings page had it in Production) and "Save finished 3D shots" (P06 C1).
// The status card under them is drawn by reel.view.js.
const REEL = [sw('engineReels.enabled'), sw('engineReels.shotPromotion')];

const CREATOR = [
  f('brand.name', 'text'),
  f('brand.promise', 'text'),
  f('brand.tone', 'text'),
  f('brand.handles.instagram', 'text'),
  f('brand.handles.youtube', 'text'),
  seg('audience.language', ['en', 'hi', 'hinglish']),
  f('audience.segments', 'lines', MORE),
  f('audience.skillLevel', 'text', MORE),
  f('audience.geography', 'text', MORE),
];

const LOOK = [
  ...['accent', 'primary'].map((k) => f(`brand.colors.${k}`, 'color')),
  ...['ai_tech_news', 'tech_gadget', 'ai_tool', 'workaround', 'other'].map((k) => seg(`brand.cardStyles.${k}`, CARD_STYLES, MORE)),
];

const PRESENTER = [
  sel('presenter.defaultMode', ['none', 'photo', 'camera', 'avatar', 'animated']),
  seg('presenter.cameraLayout', ['face', 'split']),
  seg('presenter.splitOrder', ['faceTop', 'clipTop']),
  sw('presenter.speakingIndicator'),
  seg('presenter.background', ['original', 'studio']),
  num('presenter.focusY', { min: 0, max: 1 }),
  num('presenter.presenterHeight', MORE),
  f('presenter.jumpZoom', 'switch', MORE),
  sel('presenter.look', ['polish', 'depth', 'original'], MORE),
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
  sel('publishing.missedPolicy', ['hold_for_review', 'publish_if_within_window', 'skip']),
  num('publishing.missedGraceMinutes'),
  f('publishing.postTimes.instagram', 'time', { level: 'more' }),
  f('publishing.postTimes.facebook', 'time', { level: 'more' }),
  num('publishing.lateWindowHours', MORE),
  num('publishing.freshnessRecheckHours', MORE),
];

const PLATFORMS = [
  sel('publishing.youtube.privacyStatus', ['public', 'unlisted', 'private']),
  sw('publishing.youtube.notifySubscribers'),
  sw('publishing.youtube.uploadEarlyWithPublishAt'),
  sw('publishing.instagram.shareToFeed'),
  num('publishing.instagram.maxHashtags'),
  f('publishing.facebook.graphVersion', 'text'),
  f('publishing.youtube.categoryId', 'text', MORE),
  f('publishing.youtube.selfDeclaredMadeForKids', 'switch', MORE),
  f('publishing.instagram.graphVersion', 'text', MORE),
  seg('publishing.instagram.uploadMethod', ['resumable', 'public_url'], MORE),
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
  sw('notifications.notifyOnReview'),
  sw('notifications.notifyOnFailure'),
  sw('notifications.notifyOnPublish'),
  sw('notifications.dailyBrief'),
  sw('export.carousel'),
  f('review.acceptStandardAiDisclosure', 'switch', MORE),
  f('review.acceptedVoices', 'lines', MORE),
  f('export.weeklyBundle', 'switch', MORE),
  sel('export.weeklyBundleDay', DAYS, MORE),
  f('export.weeklyBundleTime', 'time', MORE),
];

const COMMENTS = [
  sw('community.fetchComments'),
  sw('community.draftReplies'),
  sw('community.keywordDm.enabled'),
  f('community.keywordDm.defaultMessage', 'textarea'),
  f('community.keywordDm.captionCta', 'text', { max: 150 }),
  f('community.keywordDm.followLine', 'text', { max: 150 }),
  num('community.keywordDm.pollMinutes', MORE),
  num('community.keywordDm.maxPerHour', MORE),
  num('community.keywordDm.maxPerDay', MORE),
  f('community.keywordDm.autoOnPublish', 'switch', MORE),
  f('community.keywordDm.defaultEveryComment', 'switch', MORE),
  f('community.keywordDm.followAsk', 'switch', MORE),
];

/** section -> tab -> fields. Tab ids that v1 had (creator, memory, publishing, comment-dm) are kept. Theme moved to the page-bar button. */
export const FIELDS = Object.freeze({
  voice: freezeAll({ voice: VOICE, captions: CAPTIONS, video: VIDEO, sound: SOUND, recordings: RECORDINGS, reel: REEL }),
  brand: freezeAll({ creator: CREATOR, look: LOOK, presenter: PRESENTER, memory: MEMORY }),
  rules: freezeAll({ publishing: PUBLISHING, platforms: PLATFORMS, auto: AUTO, automation: AUTOMATION, 'comment-dm': COMMENTS }),
});

/** The order of the tabs of each section. */
export const TAB_ORDER = Object.freeze(Object.fromEntries(Object.entries(FIELDS).map(([section, tabs]) => [section, Object.freeze(Object.keys(tabs))])));
