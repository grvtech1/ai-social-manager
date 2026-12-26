// Music and sound on the Edit screen (pure views): the panel.
import { html } from '../../core/html.js';
import { soundView } from './controls.view.js';

/** The whole Sound panel. */
export const soundPanel = ({ mix, on }) => html`${soundView({ mix, on })}`;
