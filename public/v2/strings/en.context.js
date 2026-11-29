// Context strips: one-line rule summaries shown on Calendar, Ideas, the publish sheet and Home where settings act.
// Each strip tells him what rule is in effect and links to the exact field in Settings that changes it.
// Same rules as en.js: simple English, sentence case, no Hinglish. Pure: no DOM, no imports.
export const context = {
  strip: {
    indiaTime: 'India time',
    posting: {
      prefix: 'Posts go out at',
      platforms: {
        three: 'on YouTube, Instagram and Facebook',
        youtubeInstagram: 'on YouTube and Instagram',
        youtubeFacebook: 'on YouTube and Facebook',
        instagramFacebook: 'on Instagram and Facebook',
        youtube: 'on YouTube',
        instagram: 'on Instagram',
        facebook: 'on Facebook',
        none: '',
      },
      missedHold: 'If the PC misses a time, it waits for you.',
      missedWindow: 'If the PC misses a time, it may publish late.',
      missedSkip: 'If the PC misses a time, it skips the video.',
      changeText: 'Change posting time',
    },
    plan: {
      video: { one: '1 video a day.', other: '{n} videos a day.' },
      mix: 'Mix: {tutorial}% how-to, {news}% news, {experiment}% experiments.',
      draft: { one: 'Scripts drafted 1 day ahead.', other: 'Scripts drafted {n} days ahead.', off: 'Script drafting is off.' },
      changeText: 'Change plan rules',
    },
    research: {
      text: { one: 'Ideas from {scope} news up to {days} day old, checked daily at {time}.', other: 'Ideas from {scope} news up to {days} days old, checked daily at {time}.' },
      blocked: { one: '1 topic is never suggested.', other: '{n} topics are never suggested.' },
      scopes: { ai_tech: 'AI and tech', ai: 'AI', default: 'AI and tech' },
      changeText: 'Research settings',
    },
    publishDefaults: {
      exportOnly: 'The app will not post: How videos go out is set to Make files only. You upload by hand.',
      approved: 'Posts when you approve each video.',
      auto: 'Posts by itself when the rules pass.',
      missedHold: 'If a time is missed, it waits for you.',
      missedWindow: 'If a time is missed, it may publish late.',
      missedSkip: 'If a time is missed, it skips the video.',
      changeText: 'Change defaults',
    },
    aiPause: {
      text: 'Main AI ({model}) is paused: {reason}.',
      changeText: 'Change AI',
    },
  },
};
