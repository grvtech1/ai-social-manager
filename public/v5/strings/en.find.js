// App v5: the words of "Find a setting" on the Settings screen, and the other words people use for the same thing.
// Same rules as en.js: simple English, no Hinglish, no emoji. Pure: no imports.
export const find = Object.freeze({
  label: 'Find a setting',
  help: 'Type a word, for example captions, voice, time or cost.',
  quick: 'Often changed',
  notSet: 'Not set',
  one: '1 setting found',
  many: '{n} settings found',
  more: '{n} more. Add a word to make the list shorter.',
  none: 'Nothing found for “{query}”.',
  noneHelp: 'Try one simple word, or open a group below.',
  waits: 'Hidden now. It shows when “{label}” is set to {value}. This opens that setting.',
  found: '{label}: {place}',
  mainAi: 'the main AI',
  or: ' or ',
});

/** Words that belong to one setting only. */
export const ALSO = Object.freeze({
  'publishing.postTimes.youtube': 'schedule when to post upload time',
  'publishing.mode': 'autopost auto post automatic approve manual',
  'publishing.platforms': 'youtube instagram facebook where to post',
  'production.captions.style': 'subtitles look',
  'production.sfx.enabled': 'music sfx effects',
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
  ['kaggle', 'gpu', 'cloud'],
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
