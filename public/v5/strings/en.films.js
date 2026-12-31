// The words of the films of posted videos: Settings, "Old files and disk room" (the list and its question), and the line
// every screen shows for a video whose file he deleted. Simple English; {n} and {size} are filled in.

export const films = Object.freeze({
  line: 'Videos you already posted take {size} on this computer.',
  see: 'See them',
  hide: 'Hide them',
  list: 'Posted videos on this computer',
  failed: 'The list of posted videos could not be read.',
  copiesLine: 'Only the copies made for Facebook: {size}.',
  copiesButton: 'Delete the copies',
  oldest: 'Oldest first',
  largest: 'Largest first',
  tickOld: 'Tick all posted more than 30 days ago',
  posted: 'Posted {date}',
  tick: 'Tick {title}',
  noneTicked: 'Nothing is ticked',
  ticked: Object.freeze({ one: '1 video, {size}', other: '{n} videos, {size}' }),
  delete: 'Delete ticked videos',
  nothingNow: 'None of them can be deleted yet.',
  later: Object.freeze({
    one: '1 more video ({size}) cannot be deleted yet: it was posted in the last 7 days, is not on every platform you chose, or something still waits for it.',
    other: '{n} more videos ({size}) cannot be deleted yet: they were posted in the last 7 days, are not on every platform you chose, or something still waits for them.',
  }),
  ask: Object.freeze({
    files: Object.freeze({ one: 'Delete 1 video file ({size}) from this computer?', other: 'Delete {n} video files ({size}) from this computer?' }),
    filesSay: 'They stay where you posted them. The script, cover, captions and results stay here. This cannot be undone.',
    copies: Object.freeze({ one: 'Delete 1 Facebook copy ({size}) from this computer?', other: 'Delete {n} Facebook copies ({size}) from this computer?' }),
    copiesSay: 'The videos stay here and where you posted them. A new copy would have to be made and checked again.',
    yes: 'Delete them',
    no: 'Keep them',
  }),
  done: Object.freeze({
    freed: Object.freeze({ one: 'Freed {size}. 1 video file deleted.', other: 'Freed {size}. {n} video files deleted.' }),
    copies: Object.freeze({ one: 'Freed {size}. 1 Facebook copy deleted.', other: 'Freed {size}. {n} Facebook copies deleted.' }),
    nothing: 'Nothing was deleted.',
    held: Object.freeze({ one: '1 file stayed because another program was using it.', other: '{n} files stayed because another program was using them.' }),
    stayed: Object.freeze({ one: '1 video stayed: something new waits for it.', other: '{n} videos stayed: something new waits for them.' }),
    unclear: 'The app answered, but did not say what was deleted. What is shown now is what is there.',
  }),
  gone: 'The video file was deleted from this computer on {date}.',
  watch: 'Watch it on',
  and: 'and',
});
