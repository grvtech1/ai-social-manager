// App v5: the words for stopping what runs in the background (Settings > Operations, the Jobs card). Its own file, apart from en.operations.js.
// Same rules as en.js: plain words, what happens and what stays. Pure: no imports.
export const opsStop = Object.freeze({
  ends: 'This cannot be stopped. It ends by itself.',
  stopped: 'You stopped this. It leaves the running jobs by itself.',
  aria: '{button}: {type}',
  keep: 'Keep it going',
  runs: Object.freeze({
    clips: Object.freeze({
      button: 'Stop the clips',
      title: 'Stop making these AI clips?',
      scope: 'One run of AI clips on Kaggle, and its files there.',
      effect: 'The run ends and its files on Kaggle are deleted. No clip comes back from it. The GPU minutes it has used stay used.',
      said: 'Stopped. The app ends the run on Kaggle and deletes its files there now. No clip comes back.',
    }),
    voice: Object.freeze({
      button: 'Stop the voice',
      title: 'Stop making this voice?',
      scope: 'One voice run on Kaggle, and its files there. The video and its script stay.',
      effect: 'The run ends and its files on Kaggle are deleted. The video gets no voice from it. The GPU minutes it has used stay used. You can start it again on Make.',
      said: 'Stopped. The app ends the run on Kaggle and deletes its files there now. To make the voice again, open the video on Make.',
    }),
    risoVoice: Object.freeze({
      button: 'Stop the voice',
      title: 'Stop making this voice?',
      scope: 'One voice run for a paper reel on Kaggle, and its files there. The reel and its script stay.',
      effect: 'The run ends and its files on Kaggle are deleted. The reel gets no voice from it. The GPU minutes it has used stay used.',
      said: 'Stopped. The app ends the run on Kaggle and deletes its files there now.',
    }),
    reel: Object.freeze({
      button: 'Stop the 3D reel',
      title: 'Stop making this 3D reel?',
      scope: 'The making of one video on this laptop. The files of the reel stay.',
      effect: 'The work ends and no video comes out of it. To have the video, you start it again from the beginning.',
      said: 'Stopped. No video comes out of it.',
    }),
    post: Object.freeze({
      button: 'Do not post this',
      title: 'Take this post out of the plan?',
      scope: 'One planned post. The video stays, with your OK.',
      effect: 'It is not posted. You can plan the video again on the Calendar.',
      confirm: 'Take it out',
      keep: 'Keep the plan',
      said: 'Taken out of the plan. Nothing was posted.',
      refused: 'The app did not take it out: it is on its way already, or it has ended. Open the video on Videos to see.',
    }),
  }),
  unclear: 'The app took this, but did not say that it stopped. Press Refresh to see.',
  nothingLeft: 'There is nothing left to stop: this has ended, or its result is being saved right now. Press Refresh to see.',
  screens: Object.freeze({
    riso: 'Stop it on the page of its paper reel',
    risoOlder: 'Stop it on its Series page, in the look before this one.',
    veo: 'Stop it in the first look of the app, on the video, under Presenter.',
  }),
});
