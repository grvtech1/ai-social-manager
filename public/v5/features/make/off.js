// App v5 P1D (PR D4): how a Make control says it cannot be used now. `off` (the phone, a look that cannot be made) is a real
// `disabled`. `wait` (a change is on its way, or a reason shown beside it) is aria-disabled: the button stays focusable, so
// the focus survives the redraw and Escape keeps working; the route's click handler ignores it.
import { html } from '../../core/html.js';

export const offAttr = (off, wait = false) => (off ? html` disabled` : wait ? html` aria-disabled="true"` : '');

/** True when a click on this element must do nothing. */
export const isOff = (el) => Boolean(el?.disabled) || el?.getAttribute?.('aria-disabled') === 'true';
