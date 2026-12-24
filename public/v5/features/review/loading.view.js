// UI3 step 5b (D7): what Review shows while it reads the video: the way back, one sentence, and grey places where the video and the checks come. Pure.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { LOADING } from '../../strings/en.loading.js';

const ROWS = 4;

export const loadingPage = () => html`<div class="wrap rv-page rv-loading"><div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${STRINGS.review.back}</a></div>
<p class="rv-load" role="status">${LOADING.review}</p>
<div class="rv-grid" aria-hidden="true"><span class="rv-ghost rv-ghost-video"></span><div class="rv-right">${Array.from({ length: ROWS }, () => html`<span class="rv-ghost rv-ghost-row"></span>`)}</div></div></div>`;
