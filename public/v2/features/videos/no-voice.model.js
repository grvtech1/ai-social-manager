// A failed video with no voice yet: which failures mean that, and what the status box says and offers then. Pure at import (no document).
import { STRINGS } from '../../strings/en.js';
import { isNoVoice } from '../../../js/no-voice.js';

const T = STRINGS.videos;

export { isNoVoice }; // the five sentences it knows: public/js/no-voice.js, shared with the server and the older page

const MAKE_VOICE = 'act-fullai';

/** No voice: say what is missing and offer the two ways to get one (the AI voice tool of the video page, or recording). */
export const noVoiceStatus = () => ({
  line: T.status.noVoice,
  sub: T.status.noVoiceSub,
  primary: { label: T.actions.makeVoice, action: MAKE_VOICE },
  secondary: { label: T.acts.tools.record, action: 'record' },
});

/** True for the status box above: the tools panel then leaves out the two buttons the box already offers (the same button is never shown twice). */
export const isNoVoiceStatus = (status) => status?.primary?.action === MAKE_VOICE;
