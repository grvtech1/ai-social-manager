// App v5: the words of the sheet with today's brief (ui/brief.*.js). The points themselves are the server's own text.
export const brief = Object.freeze({
  name: 'Today’s brief',
  title: 'Today’s brief, {day}',
  read: 'Read today’s brief',
  reading: 'Reading…',
  unread: 'The brief could not be read. Is the app still running?',
  again: 'Try again',
  none: 'Nothing to tell today.',
  failedOne: '1 part could not be read.',
  failedMany: '{n} parts could not be read.',
  close: 'Close',
  open: Object.freeze({
    results: 'Open Results', ideas: 'Open Ideas', learned: 'Open What the app learned', videos: 'Open My videos',
    comments: 'Open Comments', rules: 'Open Publishing rules',
  }),
});
