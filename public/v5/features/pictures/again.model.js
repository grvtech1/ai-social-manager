// "Write it again", the pure part. The server sets this post aside for good and makes a NEW post about the same thing (src/web/api-imageposts.js, rewrite):
// which posts can be written again, which looks can be picked for it, and the body of the one request.
import { MAKE } from '../../strings/en.pictures-make.js';
import { looksFor, NOTE_MAX } from './new.model.js';

/** The note the server leaves on a post that was written again. */
export const SET_ASIDE = 'replaced by a new attempt';
export const isSetAside = (d) => d.state === 'rejected' && d.lastError === SET_ASIDE;

/** Can the AI write this post again? Never his own imported design, a single picture made from a post, or a post that has a newer version already. */
export const canWriteAgain = (d) => !d.importStatus && d.spec?.format !== 'single' && !isSetAside(d);

/** What he filled in: words for the AI, the look ('same' = as it has now), and the looks once they are read (null until then). */
export const AGAIN = Object.freeze({ text: '', look: 'same', looksOpen: false, options: null });

/** What the question is about, fixed when it opens. */
export const askOf = (d) => Object.freeze({ kind: 'rewrite', template: d.template ?? 'classic', about: d.kind ?? null, words: Boolean(d.spec), approved: d.state === 'approved', hash: d.specHash ?? null });

/** Is the post still the one he was asked about? Another tab may have approved it or changed its words while the question stood open. */
export const isAsAsked = (ask, d) => { const now = askOf(d); return now.hash === ask.hash && now.approved === ask.approved && now.words === ask.words; };

const nameOf = (id, options) => MAKE.look.name[id] ?? options?.looks.find((l) => l.id === id)?.name ?? id;
export const lookName = (ask, options) => nameOf(ask.template, options);

/** The looks he can change to: the ones that suit this kind of post, without the one it has. */
export const otherLooks = (ask, options) => (options ? looksFor(options, ask.about).filter((l) => l.id !== ask.template) : []);

/** -> { instructions, template }: no look means the one it has. */
export const bodyAgain = (again) => Object.freeze({ instructions: again.text.trim().slice(0, NOTE_MAX), template: again.look === 'same' ? null : again.look });
