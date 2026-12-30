/**
 * Centralized UI string constants — plain English only.
 *
 * Glossary (one name per concept, used everywhere):
 *   Home          — the home / dashboard page
 *   Videos        — the video list and detail page (previously "Studio")
 *   Ideas         — research / topic-picking page
 *   Posts         — image posts page
 *   Stats         — analytics / results page (previously "Analytics")
 *   Settings      — setup / configuration page
 *   "Record & prepare takes"  — the AI Edit / storyboard area
 *   "AI voice video"          — the Full AI / Poori AI video feature
 *   "Edit video"              — the 7-step editor (Cut, Captions, Hook, Sound, Cover, Export, Effects)
 *
 * State badge vocabulary (shown on every video card and filter chip):
 *   Idea saved | Research done | Script ready | Edit done | Review needed
 *   Ready for review | Ready to post | Scheduled | Uploading | Published
 *   Rejected | Failed | Cancelled | Queued | Running | Done | Paused
 *
 * All objects are frozen so accidental mutation throws in strict mode.
 */

// ---------------------------------------------------------------------------
// State badge labels  (replaces the Hinglish STATE_LABEL in lib.js)
// ---------------------------------------------------------------------------
export const STATE_LABEL = Object.freeze({
  idea: 'Idea saved',
  researched: 'Research done',
  scripted: 'Script ready',
  rendered: 'Edit done',
  review_required: 'Review needed',
  ready_for_review: 'Ready for review',
  approved: 'Ready to post',
  scheduled: 'Scheduled',
  uploading: 'Uploading',
  published: 'Published',
  rejected: 'Rejected',
  failed: 'Failed',
  cancelled: 'Cancelled',
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Done',
  paused: 'Paused',
  expired: 'Expired',
});

// ---------------------------------------------------------------------------
// Next-step button labels  (replaces Hinglish NEXT_BUTTON in studio.js)
// ---------------------------------------------------------------------------
export const NEXT_BUTTON = Object.freeze({
  record: 'Upload recording',
  approve: 'Watch & approve',
  fix: 'See required fixes',
  export: 'Export package',
  publish: 'Publish',
  manual: 'Add post link',
  numbers: 'Add performance numbers',
  regen: 'Try again',
  aivoice: 'Make the AI voice',
  qc: 'Run quality check',
  render: 'Render',
  script: 'Write script',
  connections: 'Connect accounts',
  posts: 'See posts',
  operations: 'Check worker',
  setup: 'See publishing settings',
  edit: 'Update script',
  aiedit_waiting: 'Decide on AI Edit lines',
  plan: 'Look at the picture plan',
});

// ---------------------------------------------------------------------------
// Next-step panel owner labels  (replaces Hinglish NEXT_WHO in studio.js)
// ---------------------------------------------------------------------------
export const NEXT_WHO = Object.freeze({
  you: ['you', 'Your turn'],
  app: ['app', 'App is working'],
});

// Who made a version (content_versions.created_by): "owner" is how the app stores his own edits; on a page it reads "you". Anything else (ai:<model>, system) is shown as it is.
export const createdByLabel = (by) => (by === 'owner' ? 'you' : String(by ?? ''));

// ---------------------------------------------------------------------------
// Studio filter labels  (replaces Hinglish FILTERS in studio.js)
// ---------------------------------------------------------------------------
export const STUDIO_FILTERS = Object.freeze([
  ['review_required', 'Ready for your review'],
  ['approved', 'Ready to post'],
  ['scheduled', 'Scheduled'],
  ['published', 'Published'],
  ['failed', 'Failed'],
  ['rejected', 'Rejected'],
  ['cancelled', 'Cancelled'],
]);

// ---------------------------------------------------------------------------
// Studio production section labels
// ---------------------------------------------------------------------------
export const STUDIO = Object.freeze({
  productionSectionLabel: 'Make video',
  animatedVideoBtn: 'Make animated video',
  animatedVideoTooltip: 'Animated avatar video — lip-synced, from the rig',
  hinglishVersionBtn: 'Hinglish version',
  compareTooltip: 'Same script from two AIs, names hidden — pick the better one',
  privacyCheckHeading: 'Privacy check',
  privacyCheckPrompt: 'Check yourself: no names, chats or notifications visible?',
  privacyCheckedBtn: 'I checked',
  fbCutViewBtn: 'Watch Facebook version',
  fbCutViewTooltip: 'Watch the Facebook version',
  fbCutOkBtn: 'Facebook version looks good',
  fbCutOkTooltip: 'Version looks good — Facebook publish is unlocked',
  fbVersionBtn: 'Make Facebook version',
  fbVersionTooltip: 'Make a 90 s cut for Facebook — no re-render needed',
  fbVersionToast: 'Facebook version queued — will appear in QC shortly',
  fbCutOkToast: 'Facebook version approved — ready to publish on Facebook',
  qualityWarningLabel: (count) => `Sounds AI-generated — fix before recording (${count})`,
  experimentLabel: (sides, variant) => `This video: ${sides[variant] ?? variant}. Result: Stats → Experiments.`,
  sceneCompareTooltip: 'Same scene from two AIs, names hidden — pick the better one',
  sceneCompareBtn: 'AI compare…',
  trialReelHelp: 'To retry a Trial Reel, go to Publishing and click "Retry Trial Reel".',
  dmRulesLinkTitle: 'All DM rules, keywords and toggles in Community',
  dmRulesLink: 'See all rules →',
  unfinishedGrammarHint: 'Hindi ends on the verb: finish each with …hai, …karo, …milega, or ask it as a question. Too long? Cut a point, not the grammar.',
  tabAiEdit: 'Record & prepare takes',
  tabFullAi: 'AI voice video',
  moreTabsBtn: 'More ▾',
  moreTabsBtnActive: (label) => `${label} ▾`,
  // C2: production-row tool buttons (Slice 1)
  editVideoBtn: 'Edit video',
  aiVoiceBtn: 'AI voice video',
});

// ---------------------------------------------------------------------------
// Home page strings
// ---------------------------------------------------------------------------
export const HOME = Object.freeze({
  // Hero next-step panel
  nextStepApproved_eyebrow: 'Next step',
  nextStepApproved_btn: 'Open to publish', // R4-W1 (Q2)
  nextStepApproved_headline: (title) => title ? `Post "${title}".` : 'Post the ready video.',
  // R4-W1 (Q2): "All checks passed" only when the warnings are known to be 0; unknown says nothing about the checks.
  nextStepApproved_sub: (warnings) => (warnings > 0 ? `Ready to publish · ${warnings} warning${warnings > 1 ? 's' : ''} accepted`
    : warnings === 0 ? 'All checks passed. Ready to publish.' : 'Ready to publish.'),

  nextStepReview_eyebrow: 'Review needed',
  nextStepReview_btn: 'Review',
  nextStepReview_headline: (title, count) => title ? `Review "${title}".` : `Review ${count} video${count > 1 ? 's' : ''}.`,
  nextStepReview_sub: 'Watch it and approve or send back.',

  nextStepRendered_eyebrow: 'Preview ready',
  nextStepRendered_headline: 'Video preview is ready.',
  nextStepRendered_sub: 'Watch it and approve, or send back for changes.',
  nextStepRendered_btn: 'Watch',

  nextStepInProgress_eyebrow: 'In progress',
  nextStepInProgress_btn: 'Open',
  nextStepInProgress_sub: (state) => ({
    scripted: 'Script ready — upload a recording or use AI voice.',
    researched: 'Research done — write the script next.',
    idea: 'Idea saved — do the research next.',
  }[state] ?? 'Continue to the next step.'),

  nextStepStart_eyebrow: 'Get started',
  nextStepStart_headline: 'Make your first video.',
  nextStepStart_sub: 'Browse Ideas, pick a topic, then write the script.',
  nextStepStart_btn: 'Browse Ideas',
  nextStepStart_href: '#/research',

  // State badge in hero card
  stateHint: (s) => ({
    idea: 'Idea', researched: 'Research done', scripted: 'Script ready',
    rendered: 'Edit done', review_required: 'Review needed',
    approved: 'Ready to post', scheduled: 'Scheduled', published: 'Posted',
    failed: 'Failed', cancelled: 'Cancelled',
  }[s] ?? String(s).replace(/_/g, ' ')),

  // Ready-to-record panel
  recordPanelTitle: 'Ready to record',
  recordPanelCount: (n) => `${n} video${n > 1 ? 's' : ''} waiting`,
  recordPanelMore: (n) => `…and ${n} more`,
  recordPanelSeeAll: 'see all',

  // Running videos section
  runningVideosHeading: 'Videos in progress',
  seeAllVideos: 'See all',
  noVideosRunning: 'No videos in progress.',
  noVideosRunningLinks: (studioHref, ideasHref) =>
    `No videos in progress. Open <a href="${studioHref}">Videos</a> or start from <a href="${ideasHref}">Ideas</a>.`,
  firstVideoAlert_heading: 'Time to make your first video!',
  firstVideoAlert_body: 'Go to Ideas, pick a topic, then write the script.',
  firstVideoAlert_btn: 'Browse Ideas',

  // Backup banner
  backupFailed_heading: 'Backup failed',
  backupFailed_link: 'Operations',
});

// ---------------------------------------------------------------------------
// My-Videos section (Meri videos → "My videos")
// ---------------------------------------------------------------------------
export const MY_VIDEOS = Object.freeze({
  sectionTitle: 'My videos',
  numbersLink: 'Numbers',

  // "When was this added" label
  when_folder: (date) => `Added: ${date}`,
  when_posted: (date) => `Posted: ${date}`,

  // Retention verdict short labels (shown on card)
  WHY_SHORT: Object.freeze({
    opening: '⚠ Opening lost viewers',
    middle: '⚠ Viewers left early',
    held: '✓ Viewers stayed',
    good: '✓ Good performance',
    mixed: '• Mixed results',
  }),

  // Link chip labels
  chipNoLink: 'No link added',
  chipOpenOn: (platform) => `Open on ${platform}`,
  chipMissingTitle: (platform) => `${platform}: numbers not received yet, click to request again`,
  chipMissingNote: 'Numbers not received. Click ⟳ to request again.',

  // Hint below the section
  // Plain text only: the view adds the <code> folder and the link (html`` escapes interpolated strings).
  hintLead: 'Videos posted from the app appear here automatically. To add a video you posted yourself, put the MP4 in folder',
  hintLinkLead: 'and link it in',
  hintLinkLabel: 'Stats → Published links',

  // Empty state
  empty: 'No videos yet. Post from the app, or add your own MP4 to the folder shown above.',

  // Player modal note — video not linked to a post
  playerNotLinkedLead: 'This video is not linked to a post yet. If you posted it, add the link in Stats → Published links and choose "Video file"',
});

// ---------------------------------------------------------------------------
// Picks / Ideas chips
// ---------------------------------------------------------------------------
export const PICKS = Object.freeze({
  relevantToViewers: 'Relevant to your viewers',
  ageHours: (h) => h <= 1 ? 'Just published' : `${h} hours old`,
  ageDays: (h) => `${Math.floor(h / 24)} days old`,
  whyTrending: 'Why trending: ',
  securityAlert: (platforms) => `Security alert: affects viewer sites and accounts on ${platforms}`,
});

// ---------------------------------------------------------------------------
// Factpack view
// ---------------------------------------------------------------------------
export const FACTPACK = Object.freeze({
  singleSourceNote: (source) => `${source} is the only source (won't go into the script)`,
  summary_confirmed: (count) => `${count} fact(s) confirmed by 2+ independent sources`,
  summary_sources: (count) => `${count} source(s) opened`,
  summary_singleSource: (count) => `${count} fact(s) from one source only (won't go into the script)`,
  summary_refused: (count) => `${count} link(s) refused`,
});

// ---------------------------------------------------------------------------
// AI Chooser
// ---------------------------------------------------------------------------
export const AI_CHOOSER = Object.freeze({
  noAiLabel: 'No AI (template)',
  freeTierNote: 'free-tier key: $0 (if Google billing is on, uncheck "free tier" below and enter your rates)',
  chooseMainAiHeading: 'Choose main AI',
  mainAiDescription: 'Main AI for scripts, ideas and research. A local AI keeps your prompt on this PC and does not fall back to the cloud if it fails.',
  keyNotSaved: 'not saved',
  keyIsCurrent: 'current',
  modelOptionMissing: ' — set but NOT in your key\'s model list',
  listIsLive: 'Your key\'s live list',
  listIsCached: 'App\'s own list',
  listIsLiveLocal: 'Installed on this PC',
  listUnavailableLocal: 'Local AI unavailable',
  refreshList: '↻ Refresh list',
  modelNotInList: (model) => `${model} is set but NOT in your key's model list`,
  modelNotInListAction: 'Pick a model from the list and save.',
  providerKeyMissing: 'API key not saved for this provider: add it in Settings → Secrets, then click "Refresh list".',
  localAiNote: 'Local AI is used for scripts, ideas, research and AI Edit storyboard planning only — those prompts stay on this PC. AI for image posts, AI Edit model choice, and AI compare each have their own settings and are not affected by this. Small quantized models work better on a laptop. Downloads need separate approval. Disable Ollama cloud features for an entirely offline setup.',
  openAiRatesNote: 'Enter your OpenAI rates in "Input/Output $ / million tokens" below (openai.com/api/pricing). Rates set to 0 prevent paid calls.',
  fallbackBusy: (models) => `If this model is retired or busy, the app uses ${models.join(', ')} (never a weaker Gemini), then the next free AI in your order.`,
  geminiKeySaved: 'Gemini API key not saved: add it in Settings → Secrets (aistudio.google.com — free).',
  apiNoteHeading: 'Note',
  apiNote: 'ChatGPT Plus/Pro, Google AI Pro and Claude Pro/Max subscriptions do not include API credit. API billing is separate (platform.openai.com, console.anthropic.com, Google AI Studio). The model list comes from your API key.',
  templateDescription: 'No AI: scripts use the built-in idea bank. If a free Gemini fallback key is saved, it writes the script.',
});

// ---------------------------------------------------------------------------
// Experiment sides (prayog)
// ---------------------------------------------------------------------------
export const EXPERIMENT_SIDES = Object.freeze({
  fayda: 'hook "your benefit" (first line: what the viewer gets)',
  hairani: 'hook "surprise" (first line: the most surprising fact)',
});

// ---------------------------------------------------------------------------
// Settings page — C2 Slice 6
// ---------------------------------------------------------------------------
export const SETTINGS = Object.freeze({
  SETTINGS_ESSENTIAL_TAB: 'First-time setup',
  SETTINGS_ADVANCED_TAB: 'Advanced',
  SETTINGS_ESSENTIAL_SAVE: 'Save essentials',
  essentialHeading: 'Get started',
  voiceCardTitle: 'Voice and timing',
});

// ---------------------------------------------------------------------------
// Common buttons / actions
// ---------------------------------------------------------------------------
export const COMMON = Object.freeze({
  cancel: 'Cancel',
  save: 'Save',
  retry: 'Try again',
  continue: 'Continue',
  openOperations: 'Operations',
  seeAll: 'See all',
});

// ---------------------------------------------------------------------------
// Toast messages
// ---------------------------------------------------------------------------
export const TOAST = Object.freeze({
  saved: 'Saved',
  listUpdated: 'List updated',
  mainAiSaved: 'Main AI saved',
  fallbackSaved: 'Fallback model saved',
  checked: 'Marked as checked',
});

// ---------------------------------------------------------------------------
// Editor workspace strings  (editor-workspace.js) — C2 Slice 3
// ---------------------------------------------------------------------------
export const EDITOR_WS = Object.freeze({
  EDITOR_APPLY_BTN: 'Save changes',
  EDITOR_STALE: 'Cut is out of sync — open Cut and save again',
  EDITOR_UNSAVED: 'Unsaved edits — save to rebuild the video',
  noRenderHeading: 'Make the full video first.',
  noRenderBtn: 'Go to video page',
});

// ---------------------------------------------------------------------------
// Editor entry card strings  (studio-editor-entry.js)
// ---------------------------------------------------------------------------
export const EDITOR_ENTRY = Object.freeze({
  heading: 'Edit video',
  openBtn: 'Open editor →',
  lockedPublished: 'This video is published — editing is locked. To make changes, create a new editable video.',
  lockedUploading: 'This video is being uploaded — editing is locked. To make changes, create a new editable video.',
  normalDesc: 'All editing on one big screen, step by step. Changes save to draft; a new render only happens on Apply.',
  noRenderReason: 'Render the full video first.',
  renderBtn: 'Render',
  draftPending: 'Draft has changes — Apply to render',
  guardScheduled: 'This video is scheduled: applying the draft removes approval and schedule (the editor will confirm twice).',
  guardApproved: 'This video is approved: applying the draft removes approval (the editor will confirm twice).',
});

// ---------------------------------------------------------------------------
// Capability guard text  (can-do.js / disabled-button UI)
// ---------------------------------------------------------------------------
export const CAN_DO = Object.freeze({
  animatedRigNotSet: 'Animated rig not set up.',
  animatedRigFix: 'Set up the presenter in Settings',
  publishNeedsFb: 'Videos over 90 s need a Facebook version first.',
  publishNeedsFbFix: 'Make Facebook version',
  newVideoBtn: '+ New video',
  newVideoHref: '#/research',
  coverNoFace: 'Needs a clip of you.',
  coverNoFaceFix: 'Use a text cover in the Cover step',
  elevenLabsNotSet: 'ElevenLabs is not set up.',
  elevenLabsNotSetFix: 'Add an ElevenLabs API key in Settings → Voice',
});

// ---------------------------------------------------------------------------
// Editor step one-liners  (editor-workspace-step.js STEPS, visible in editor)
// ---------------------------------------------------------------------------
export const STEP_DESCS = Object.freeze({
  cut: 'Points, takes, order',
  captions: 'Style and size',
  hook: 'The first 3 seconds',
  sounds: 'Music and effects',
  cover: 'Thumbnail',
  export: 'Formats and files',
  effects: 'Move overlays',
});

// ---------------------------------------------------------------------------
// Video-path one-liners  (the 3 ways to make a video in studio)
// ---------------------------------------------------------------------------
export const PATH_DESCS = Object.freeze({
  aiedit: 'Record your takes, pick the best, add AI edits',
  fullai: 'AI voice reads the script — you control the style',
  animated: 'Animated avatar lip-syncs to your script',
});

// ---------------------------------------------------------------------------
// 3D reel engine card (Studio -> Poori AI video) - R3-PORT-4
// ---------------------------------------------------------------------------
export const REEL_ENGINE = Object.freeze({
  title: '3D reel engine',
  dialogTitle: '3D reel',
  needsFolder: 'Needs a 3D folder made ahead. It cannot start from a script yet.',
  lead: 'Make a 3D reel from a reel folder on this PC. A preview is small and quick. A render makes the full video and files it for review. Nothing is published.',
  loading: 'Loading the reel engine…',
  offTitle: 'Reel engine is off.',
  offBody: 'Turn it on in Settings, under Voice and video.',
  openSettings: 'Open Settings',
  noRoot: 'The reels folder was not found on this PC.',
  noProjects: 'No reel folders found. A reel folder holds a file that ends in .spec.json.',
  reelLabel: 'Reel folder',
  specLabel: 'Spec file',
  onItem: 'File the finished video on this item (otherwise it becomes a new item)',
  noImport: 'This folder has no app-import.json, so it can only be previewed.',
  estimate: 'Estimate',
  preview: 'Preview',
  render: 'Render',
  stop: 'Stop',
  loadFailed: 'The reel engine card could not load',
  queued: 'Waiting in line. The app makes one video at a time.',
  retryAt: 'Waiting to try again at',
  retryLater: 'Waiting to try again.',
  paused: 'Paused.',
  starting: 'Starting…',
  assembling: 'All windows are ready. Putting the video together.',
  previewReady: 'Preview is ready.',
  renderReady: 'The video is ready and filed for review. Nothing is published.',
  failed: 'Failed.',
  stopped: 'Stopped. A render that was running ends within about a minute.',
  openItem: 'Open the item',
  openVideo: 'Open the video',
  started: 'Started',
  // Slice 1A: the exact range preview
  rangeLegend: 'Preview only part of the reel',
  rangeFrom: 'From (seconds)',
  rangeTo: 'To (seconds)',
  rangeHint: 'Leave both empty to preview the whole reel.',
  rangeBad: 'Give both From and To as seconds (0 or more), or leave both empty.',
  rangePart: 'Part of the reel: {start} to {end} (frames {f0} to {last}, {frames} frames at {fps} fps). 0:00 in this preview is {start} of the reel.',
  rangeClock: 'Preview clock: {first} to {end}.',
  rangeSound: Object.freeze({ mix: 'Sound: the reel’s sound mix, cut to the same frames.', voice: 'Sound: the narration, cut to the same frames.', none: 'Picture only: this reel has no sound file.' }),
});

// ---------------------------------------------------------------------------
// Suggest edits panel  (editor-suggest.js, editor-suggest-model.js) — R5 P5a
// ---------------------------------------------------------------------------
export const EDITOR_SUGGEST = Object.freeze({
  heading: 'Suggestions',
  requestLabel: 'What should change?',
  requestPlaceholder: 'For example: cut the slips in point 2',
  freeLabel: 'Uses free Gemini',
  hereLabel: 'Uses the AI on this computer',
  noneLabel: 'No AI can answer now',
  reads: Object.freeze({
    google: 'Google\'s free AI reads your request, the words kept in this edit and matching captions. It may also read a caption you typed for a sentence that still matches. It does not get your picture or sound.',
    here: 'Your wish and what you say in the takes stay on this computer.',
  }),
  askHint: 'Suggestions go into your draft only when you tick them and press Use selected. Nothing is rendered or published.',
  askBtn: 'Ask for suggestions',
  askAgainBtn: 'Ask again',
  retryBtn: 'Try again',
  checkAgainBtn: 'Check again',
  unavailable: 'Suggestions are not available right now.',
  timedOut: 'This is taking longer than expected. Try again later.',
  moreWords: '+{n} more words',
  requestShort: 'Write at least 3 characters about what you want changed.',
  requestLong: 'Keep it to 400 characters or fewer.',
  asking: 'Asking for suggestions. This usually takes a few seconds.',
  otherRuns: 'Another request is being worked on. Yours was not sent: ask again when this one is ready.',
  slow: 'This is taking longer than usual. You can keep waiting, or edit by hand and come back.',
  listLabel: 'Suggested changes',
  useBtn: 'Use selected',
  skipBtn: 'Skip all',
  playOld: 'Play old',
  whyLabel: 'Why:',
  checkVoice: 'Check against voice',
  captionNoOld: 'The old wording is not shown here. Play the video and compare it with what you say.',
  skippedHeading: 'Skipped',
  removedWord: 'removed:',
  addedWord: 'added:',
  noLongerFits: 'No longer fits:',
  truncatedNote: 'The video is long, so the AI saw only part of it. Some changes may be missing.',
  appliedMessage: 'Applied to your draft. Nothing is rendered or published.',
  skippedMessage: 'Skipped. Nothing was changed.',
  staleMessage: 'The video changed since this suggestion: ask again.',
  usedMessage: 'You already used or skipped this suggestion. Ask again for new ones.',
  failedMessage: 'The suggestion could not be made.',
  failedLost: 'The suggestion went missing. Ask again.',
  changeFallback: 'A change to your draft',
  pickCount: 'Use selected ({n})',
  summary: Object.freeze({ one: '1 change suggested', many: '{n} changes suggested', none: 'No changes suggested', skipped: ', {n} skipped' }),
  errors: Object.freeze({
    suggest_stale: 'The video changed since this suggestion: ask again.',
    suggest_used: 'This suggestion was already used or skipped. Ask again for new ones.',
    suggest_unreadable: 'This suggestion could not be read. Ask again.',
    suggest_not_ready: 'This suggestion is not ready yet. Wait a moment.',
    suggest_no_longer_fits: 'Some of the ticked changes no longer fit the video. Nothing was applied. Untick them, or ask again.',
    suggest_rate_limited: 'You asked for suggestions too many times in the last hour. Wait a little, or edit by hand.',
    suggest_no_ai: 'Suggestions need the free Gemini key. Add it in Setup, then try again.',
    suggest_ai_failed: 'The AI could not answer just now. Try again in a minute, or edit by hand.',
    suggest_refused: 'Suggestions are not available for this video.',
    suggest_not_enabled: 'Suggestions are not switched on.',
    loadFailed: 'Suggestions could not be loaded. Check the connection and try again.',
    fallback: 'Something went wrong. Nothing was changed. Try again.',
  }),
  kinds: Object.freeze({
    cut: 'Cut', order: 'Order', captions_text: 'Captions', captions_style: 'Captions', layout: 'Layout', audio: 'Sound', timing: 'Timing', length: 'Length', other: 'Other',
    'line.decision': 'Cut', 'lines.decision': 'Cut', 'take.exclude': 'Cut', 'trim.atWord': 'Cut', 'caption.override': 'Captions', 'caption.line': 'Captions', 'scene.layout': 'Layout', 'pace.set': 'Timing', 'pauses.set': 'Timing', 'music.set': 'Sound', 'sfx.set': 'Sound', 'mix.set': 'Sound', 'caption.place': 'Captions', 'point.move': 'Order',
    'words.cut': 'Cut', 'insert.set': 'Insert', 'insert.clear': 'Insert', 'speed.range': 'Timing',
    'effect.set': 'Effect', 'effect.move': 'Effect', 'effect.clear': 'Effect',
  }),
  layouts: Object.freeze({ face: 'Face', split: 'Half screen', cutaway: 'Cutaway' }),
  // titles of the typed diff items (the server sends a label key, never text)
  diffTitles: Object.freeze({
    'diff.cut.drop_line': 'Leave out a line', 'diff.cut.restore_line': 'Put a line back', 'diff.cut.leave_line': 'Go on without a line', 'diff.cut.wait_line': 'Wait for a take of a line',
    'diff.cut.cut_range': 'Cut part of a take', 'diff.cut.restore_range': 'Put part of a take back', 'diff.cut.remove_point': 'Remove a point',
    'diff.cut.cut_words': 'Cut words', 'diff.cut.restore_words': 'Put words back', 'diff.insert.add': 'Add an insert', 'diff.insert.change': 'Change an insert', 'diff.insert.remove': 'Remove an insert',
    'diff.effect.add': 'Add an effect', 'diff.effect.change': 'Change an effect', 'diff.effect.remove': 'Remove an effect',
    'diff.captions.text': 'Change caption words', 'diff.captions.time': 'Move a caption', 'diff.captions.cues_set': 'Replace the caption list', 'diff.captions.style': 'Change caption style', 'diff.captions.position': 'Move the captions',
    'diff.layout.scene': 'Change point layout', 'diff.layout.clip': 'Change where a clip starts or ends', 'diff.layout.motion': 'Move or resize a card', 'diff.layout.card_style': 'Change card style',
    'diff.audio.music': 'Change the music', 'diff.audio.sfx': 'Change sound effects', 'diff.audio.mix': 'Change the sound levels', 'diff.timing.speed': 'Change the pace', 'diff.timing.pauses': 'Change the pauses', 'diff.timing.pause_scale': 'Change the pauses',
    'diff.timing.speed_range': 'Change the speed of a part',
    'diff.length.total': 'The video gets a different length', 'diff.order.move': 'Move a point', 'diff.order.split': 'Split a point', 'diff.order.merge': 'Join two points', 'diff.order.duplicate': 'Copy a point', 'diff.order.add': 'Add a point', 'diff.other.opening': 'Use another opening',
    other: 'Another change',
  }),
  // small pieces of the diff lines; {a} and {b} are filled in by the model
  lines: Object.freeze({
    take: 'Take time {a} (the take\'s own clock)', now: 'In the video now: {a}', after: 'In the video after: {a}', delta: 'Length: {a}',
    line: 'Line: "{a}"', textBefore: 'Before: "{a}"', textAfter: 'After: "{a}"', caption: 'Caption {a}', captionMoves: 'Caption {a} moves: {b}', captionShift: 'When a caption shows: {b}', captionList: 'Caption list: {a} cues to {b} cues',
    change: '{a}: {b}', beforeAfter: '{a} to {b}', notSet: 'not set', normal: 'normal',
    layout: 'Point layout: {a}', cardStyle: 'Card style: {a}', clip: 'Clip start and end: {a}', motion: 'The card changes place or size',
    level: '{a} level: {b}', setting: '{a} {b}', music: 'Music', sfx: 'Sound effects', voice: 'Your voice',
    partSpeed: 'Speed of this part: {a}', partWords: 'Words: "{a}"',
    pace: 'Pace: {a}', paceLength: 'Video: {a}', pauses: 'Pauses: {a}', speed: '{a}x', seconds: '{a} s', percent: '{a}%',
    videoLength: 'Video length: {a}', lengthPartial: 'Points that are added are not counted.',
    moveTo: 'Point moves from position {a} to position {b}', split: 'One point becomes two', merge: 'Two points become one', duplicate: 'A copy of a point is added', add: 'A new point is added', remove: 'The point is taken out',
  }),
  commands: Object.freeze({
    drop: 'Leave this line out of the video', leave: 'Go on without this line (no take for it)', clear: 'Clear the choice for this line', excludeWords: 'Cut words {a} to {b} of a take', trim: 'Trim point {a}: the {b}', captionReads: 'Caption {a} reads: "{b}"',
    layout: 'Point layout becomes {a}', pace: 'Pace becomes {a}x', pauses: 'Pauses: {a}', music: 'Music level becomes {a}%', sfxOn: 'Sound effects turn on', sfxOff: 'Sound effects turn off', sfxLevel: 'Sound effects level becomes {a}%', move: 'Move a point to position {a}',
    face: 'face {a}x', broll: 'b-roll {a}x', start: 'start moves to word {a}', end: 'end moves to word {a}',
  }),
});

// ---------------------------------------------------------------------------
// Changes log  (editor-changes.js, editor-changes-model.js) — R5 P5b
// ---------------------------------------------------------------------------
export const EDITOR_CHANGES = Object.freeze({
  heading: 'Changes',
  listLabel: 'Steps in your draft, newest first',
  hint: 'Every step made in this draft, by you, by the rules or from an AI suggestion. Nothing here is rendered or published until you apply the draft.',
  empty: 'No changes yet. Changes you make by hand, with the chat or from suggestions will be listed here.',
  who: Object.freeze({ owner: 'You', rules: 'Rules', ai: 'AI suggestion' }),
  whyLabel: 'Why:',
  undone: 'Undone',
  goBack: 'Go back before this',
  goBackOne: 'Undoes this step.',
  goBackMany: 'Undoes this step and {a} later ones.',
  redo: 'Redo',
  redoLabel: 'Redo the next undone step',
  previewNew: 'Preview new part',
  loadingDetail: 'Loading what changed.',
  noDiff: 'There is no visible difference to show for this step.',
  moreItems: 'And {a} more changes in this step.',
  estimateNote: 'Times marked "about" are estimates. Check them in a preview.',
  lengthUnknown: 'The video length cannot be worked out for this step.',
  progress: 'Going back: step {a} of {b}.',
  wentBack: 'Went back before this change. Redo brings the undone steps back until you make a new change.',
  redone: 'Redone: one step is back in your draft.',
  stopped: 'Stopped after {a} of {b} steps. {c} The list shows what is true now.',
  conflict: 'Your draft changed in another window.',
  listChanged: 'Your draft changed in another window. The list was reloaded: open the step again.',
  failed: 'Something went wrong. Nothing else was changed. Try again.',
  detailFailed: 'This step could not be opened.',
  actionMany: '{a} changes: {b}',
  actions: Object.freeze({
    'line.decision': 'Cut or keep a line', 'lines.decision': 'Cut or keep several lines', 'line.take': 'Pick another take for a line', 'take.exclude': 'Cut part of a take', 'take.switch': 'Switch to another take', 'trim.atWord': 'Trim at a word',
    'point.move': 'Move a point', 'point.remove': 'Remove a point', 'point.split': 'Split a point', 'point.duplicate': 'Copy a point', 'opening.use': 'Use another opening',
    'scene.layout': 'Change a point layout', 'scene.look': 'Show only your face on a point', 'scene.clip': 'Change where a clip starts or ends',
    'caption.override': 'Change caption words', 'caption.line': 'Change what a sentence shows on screen', 'caption.position': 'Move the captions', 'caption.place': 'Move the captions', 'captions.set': 'Change caption style', 'style.set': 'Change card style',
    'music.set': 'Change the music', 'sfx.set': 'Change sound effects', 'mix.set': 'Change the sound levels', 'pace.set': 'Change the pace', 'pauses.set': 'Change the pauses',
    'preset.apply': 'Use a preset', 'voice.pick': 'Choose a voice', 'asset.relink': 'Reconnect a missing file', 'motion.control': 'Move or resize a card',
    'words.cut': 'Cut or keep words', 'insert.set': 'Add or change an insert', 'insert.clear': 'Remove an insert', 'speed.range': 'Change the speed of a part',
    'effect.set': 'Add or change an effect', 'effect.move': 'Move an effect', 'effect.clear': 'Remove an effect',
  }),
  time: Object.freeze({ now: 'just now', minutes: '{a} min ago', hours: '{a} h ago' }),
});

// ---------------------------------------------------------------------------
// Chat reply card  (studio-chat-reply.js, editor-chat-reply-model.js) — R5 P5b
// ---------------------------------------------------------------------------
export const EDITOR_CHAT = Object.freeze({
  cardLabel: 'What happened to your request',
  notDone: 'Not done:',
  seeChanges: 'See changes',
  seeSuggestions: 'See suggestions',
  storyboardNote: 'The Storyboard above shows your last saved version, so it will not show this change until you apply the draft in the editor.',
});

// ---------------------------------------------------------------------------
// Settings switch "Suggest edits (beta)"  (setup-suggest.js) — R5 P5b
// ---------------------------------------------------------------------------
export const SUGGEST_SWITCH = Object.freeze({
  label: 'Suggest edits (beta)',
  help: 'Lets AI Edit suggest changes you tick and apply, and puts your simple chat requests straight into your draft (you can undo them). Nothing is rendered or published until you apply. Needs AI Edit set to Free.',
  needsFree: 'It cannot be turned on while AI Edit uses the Main AI, because that can cost money. In Studio, open AI Edit and set "AI for the storyboard" to Free Gemini first.',
  savedOn: 'Suggest edits is on.',
  savedOff: 'Suggest edits is off.',
  failed: 'Could not save. Suggest edits was left as it was.',
});
