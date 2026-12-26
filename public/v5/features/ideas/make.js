// App v5 Ideas: "Make this video". One at a time; a second press never makes a second video (the server answers with the video already made).
// Ends on the new video's Script screen. Pure: the api and the way to open a screen are passed in.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { lostReply } from '../../core/write-guard.js';
import { createMaker } from './ideas.api.js';
import { videoHref } from './words.js';

export const makeSentence = (err) => (lostReply(err) ? W.makeUnknown : fmt(W.makeFailed, { why: err?.message ?? String(err) }));

export function createMake({ api, open, onChange }) {
  const maker = createMaker(api);
  let making = null;
  let errors = {};
  const state = () => Object.freeze({ making, errors });
  const set = () => onChange(state());

  return Object.freeze({
    state,
    async press(topicId) {
      if (making) return false;
      making = topicId;
      errors = { ...errors, [topicId]: '' };
      set();
      try {
        const { videoId } = await maker(topicId);
        making = null;
        open(videoHref(videoId), topicId);
        set();
      } catch (err) {
        making = null;
        errors = { ...errors, [topicId]: makeSentence(err) };
        set();
      }
      return true;
    },
  });
}
