// Words of four small things on Check and Post: "Play it" at a check, what a video claims, a new cover on a live post, a square or wide copy.
export const CHECK_POST = Object.freeze({
  // features/review/jump.*.js
  play: Object.freeze({
    one: 'Play it at {time}',
    many: 'Play it at',
    name: 'Play it at {time}: {name}',
  }),
  // features/review/claims.*.js
  claims: Object.freeze({
    title: 'What it claims',
    count: Object.freeze({ one: '1 claim', many: '{n} claims' }),
    reading: 'Reading the claims and their pages…',
    failed: 'The claims could not be read. Nothing was changed.',
    retry: 'Try again',
    changed: 'The script has changed since you opened this page. Load the page again to read its claims.',
    reload: 'Load the page again',
    sum: Object.freeze({ look: '{n} to look at yourself', found: '{n} found on the page', nothing: '{n} with nothing to look up' }),
    kinds: Object.freeze({ confirmed_fact: 'Fact', vendor_claim: 'What the company says', demonstrated_result: 'A result that was shown', prediction: 'Prediction', rumor: 'Rumour', advice: 'Advice' }),
    kindOther: 'Claim',
    word: Object.freeze({
      quoted: 'Found on the page',
      worked: 'Worked out from the page',
      partial: Object.freeze({ one: 'One number is missing', many: '{n} numbers are missing' }),
      review: 'Look yourself',
      unchecked: 'Not checked',
      nothing_to_check: 'No number or date in it',
      advice: 'Needs no proof',
    }),
    says: 'The page says:',
    reviewSays: '{text} is on the page, but this sentence may say something else:',
    elsewhere: '{text} is on another page of this video:',
    missing: 'Not on the page: {list}.',
    unchecked: '{why} Not checked: {list}.',
    why: Object.freeze({
      noPage: 'No page is linked to this claim.',
      notSaved: 'Its page was not saved.',
      firstPart: 'Only the first part of its page is saved.',
      blocked: 'Its site does not let the app read the page.',
      noWords: 'The words of its page are not saved.',
      other: 'The app could not read its page.',
    }),
    worked: 'Worked out: {how}.',
    spoken: 'Said in words: {list}. Listen if it is the number on the page.',
    otherDate: 'The script says {said}. {publisher} says {date}.',
    quotes: Object.freeze({
      not_in_source: 'The quote on line {n} is not word for word on the page of {publisher}. Compare the two.',
      unchecked: 'The quote on line {n} was not checked: the words of its page are not saved.',
    }),
    pageChecked: '{word}, checked {date}',
  }),
});
