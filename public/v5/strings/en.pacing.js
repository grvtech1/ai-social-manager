// App v5 P10 E2: the pacing panel on the Edit screen (only when "Show pacing hints in the editor" is on). Hints only: no promise of a result.
// Same rules as en.js: simple English, no Hinglish, no emoji. Pure: no imports. en.js keeps it as STRINGS.pacing.
export const pacing = Object.freeze({
  heading: 'Pacing hints', lineLabel: 'Line {n}', empty: 'No pacing hints. Nothing stays the same for too long.', footer: 'Hints only. Your video is not changed.',
  row: '{where}: the picture does not change for {s} s ({from} to {to}). {idea} Your call.', rowTime: '{from} to {to}: the picture does not change for {s} s. {idea} Your call.',
  idea: Object.freeze({ cut: 'A cut or a new picture here is one way to add variety.', 'new picture': 'A new picture here is one way to add variety.', crop: 'A closer crop here is one way to add variety.', reveal: 'Showing one part at a time here is one way to add variety.' }),
  help: 'Why this may help: a long still picture can feel slow. This is a rule of thumb, not a result.', seek: 'Show me where', loading: 'The video is still loading.', stale: 'Reset the edit first.',
  keep: 'Keep as it is', notNow: 'Not now (hide 3 days)', meantStill: 'It is meant to be still (always hide)', needTime: 'People need time to read it (always hide)',
  cap: '{shown} shown. {hidden} more hidden. The longest stills come first.', saveFailed: 'Could not save this. The hint is still here. Try again.', laptop: 'Change this at the laptop',
  needsRender: 'Make this version of the video to see pacing hints.', notInVideo: 'This part is not in the video now.',
});
