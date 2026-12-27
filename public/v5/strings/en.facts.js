// Words of "Facts you said" on Check (features/review/facts.*.js). Never "true" and never "wrong": on a page, or not.
export const FACTS = Object.freeze({
  title: 'Facts you said',
  short: Object.freeze({ not: '{n} not on the page', look: '{n} to look at', on: 'all on a page you checked' }),
  help: 'Each date and number you say in this video. Check them against the page you read.',
  field: 'Link of the page you read',
  button: 'Check my facts',
  reading: 'Reading the page…',
  state: Object.freeze({ on: 'On the page', not: 'Not on this page', unchecked: 'Not checked yet' }),
  readLast: 'Page read:',
  offer: 'Is it this page?',
  offerButton: 'Check this page',
  one: 'It is on a page you checked.',
  all: 'All {total} are on a page you checked.',
  some: '{found} of {total} are on a page you checked.',
  loadFailed: 'Your dates and numbers could not be listed. Reload this page to try again.',
  problem: Object.freeze({
    address: 'That is not a web link. Copy the whole link from the top of your browser.',
    private: 'That link opens something on this computer or your home network. Paste the link of a public web page.',
    unread: 'This page could not be read. Open it and look yourself.',
    failed: 'The page was not checked. Try again.',
  }),
});
