// A video with no voice yet: the sentences a render stops with when there is no voice to speak the script (the server's own words:
// src/media/tts.js, tts-indicf5.js, render.js; the first is the old one, still on videos that failed before the wording changed).
// Pure and shared: the server (src/content/next-step.js) and both video pages ask this one place.
const NO_VOICE = /Uploaded narration is handled separately|This video has no voice yet|No AI voice for this version yet|No IndicF5 narration for this version yet|Waiting for your voice recording/i;

/** True when a failure's words say the video has no voice yet (making it again would only fail again). */
export const isNoVoice = (why) => NO_VOICE.test(String(why ?? ''));
