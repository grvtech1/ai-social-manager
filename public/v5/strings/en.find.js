// App v5: the words of "Find a setting" on the Settings screen, and the other words people use for the same thing.
// Same rules as en.js: simple English, no Hinglish, no emoji. Pure: no imports.
export const find = Object.freeze({
  label: 'Find a setting',
  help: 'Type a word: captions, voice, time, cost.',
  quick: 'Often changed',
  change: 'Change',
  accounts: 'Connect YouTube, Instagram and Facebook, turn Facebook posting on or off, set up your phone and Telegram, and keep your keys.',
  notSet: 'Not set',
  one: '1 setting found',
  many: '{n} settings found',
  more: '{n} more. Add a word to make the list shorter.',
  none: 'Nothing found for “{query}”.',
  noneHelp: 'Try one simple word, or open a card below.',
  waits: 'Hidden now. It shows when “{label}” is set to {value}. This opens that setting.',
  found: '{label}: {place}',
  mainAi: 'the main AI',
  or: ' or ',
});

/** The six notes on top, as he would say them. A value that has no words here is written with its own name. */
export const QUICK_WORDS = Object.freeze({
  'publishing.postTimes.youtube': Object.freeze({ label: 'YouTube posts at' }),
  'publishing.mode': Object.freeze({ label: 'Who posts', values: Object.freeze({ export_only: 'I post by hand, the app makes the files', publish_approved: 'The app posts after I approve', auto: 'The app posts by itself' }) }),
  'publishing.platforms': Object.freeze({ label: 'Where videos go' }),
  'production.voice.provider': Object.freeze({ label: 'Voice' }),
  'production.captions.style': Object.freeze({ label: 'Caption look' }),
  'production.sfx.enabled': Object.freeze({ label: 'Sound effects' }),
});

/** What the sections were called before: a name he remembers still finds its page. */
export const OLD_NAMES = Object.freeze({
  brand: 'brand and look brand memory', voice: 'voice and video', 'reel-engine': 'reel engine and sound', personal: 'personalization', rules: 'publishing rules',
  safety: 'safety emergency', system: 'system', operations: 'operations jobs repair', accounts: 'connections sign in', ai: 'main ai',
});

/** The rows of Backups and repairs, by the names they had and by other words for them. */
export const OPS_WORDS = Object.freeze({
  jobs: 'jobs running waiting failed stop', system: 'background work asleep', scripts: 'autodraft plan', week: 'weekly bundle export', links: 'posted urls', backups: 'backups restore',
  run: 'research weekly report account refresh experiments', cleanup: 'clean-up delete space', takes: 'free space', riso: 'riso engine pack', health: 'health check problems', vault: 'backup folder',
  costs: 'costs money spent', cloud: 'cloud accounts', data: 'data and logs',
});

/** Words that belong to one setting only. */
export const ALSO = Object.freeze({
  'publishing.postTimes.youtube': 'schedule when to post upload time',
  'publishing.mode': 'autopost auto post automatic approve manual',
  'publishing.platforms': 'youtube instagram facebook where to post',
  'production.captions.style': 'subtitles look',
  'production.sfx.enabled': 'music sfx effects',
  'hardware.x264Preset': 'render',
  'aiEdit.firstEdit': 'takes cut cuts cutting join repeats',
  'brand.colors.accent': 'accent hook pop up',
  'brand.colors.primary': 'primary image posts',
  'budget.dailyUsd': 'max maximum',
  'review.humanOnly': 'ai voice avatar allowed',
});

/** Words that mean the same here. A typed word also finds a setting that has any other word of its row. */
export const SAME_WORDS = Object.freeze([
  ['caption', 'captions', 'subtitle', 'subtitles', 'cc'],
  ['size', 'font', 'big', 'small'],
  ['sound', 'sfx', 'music', 'audio', 'noise', 'whoosh'],
  ['voice', 'speech', 'narration', 'tts', 'speaker'],
  ['time', 'hour', 'clock'],
  ['posting', 'post', 'publish', 'publishing', 'upload'],
  ['limit', 'cost', 'price', 'money', 'budget', 'spend', 'spending', 'usd'],
  ['pause', 'pauses', 'silence', 'gap', 'gaps', 'jump cuts', 'um'],
  ['presenter', 'avatar', 'face', 'selfie', 'camera', 'photo'],
  ['colour', 'colours', 'color', 'colors', 'theme', 'background'],
  ['key', 'token', 'password', 'api', 'secret', 'login'],
  ['connect', 'account', 'accounts', 'login'],
  ['ai', 'model', 'llm', 'gpt', 'claude', 'gemini'],
  ['kaggle', 'gpu', 'cloud', 'render', 'renders'],
  ['length', 'duration', 'seconds', 'long', 'short'],
  ['speed', 'pace', 'fast', 'slow', 'rate'],
  ['backup', 'backups', 'restore', 'copy'],
  ['delete', 'remove', 'clean-up', 'cleanup'],
  ['alert', 'alerts', 'notification', 'notifications', 'notify', 'phone'],
  ['blur', 'privacy', 'private', 'hide'],
  ['dm', 'dms', 'message', 'reply', 'replies', 'comment', 'comments'],
  ['language', 'hindi', 'hinglish', 'english'],
  ['zoom', 'punch'],
  ['quality', 'resolution', 'hd', 'preset'],
  ['name', 'handle', 'username'],
  ['stop', 'emergency', 'kill', 'halt'],
  ['news', 'research', 'topics', 'sources'],
  ['hashtag', 'hashtags', 'tags'],
]);
