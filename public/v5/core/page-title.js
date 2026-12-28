// App v5: the browser tab's title names the screen that is open ("Results · AI PopUp"), so several tabs can be told apart. Pure: no DOM.
import { STRINGS } from '../strings/en.js';
import { home as W } from '../strings/en.home.js';
import { RECORD } from '../strings/en.record.js';
import { CAL } from '../strings/en.calendar.js';
import { PIC } from '../strings/en.pictures.js';
import { COM } from '../strings/en.comments.js';
import { IDEAS } from '../strings/en.ideas.js';
import { PLAN } from '../strings/en.plan.js';
import { TAKES } from '../strings/en.takes.js';
import { LEARN } from '../strings/en.learned.js';
import { FILES } from '../strings/en.files.js';
import { PAGECARD } from '../strings/en.pagecard.js';
import { RISO } from '../strings/en.riso-desk.js';
import { HOW } from '../strings/en.how.js';
import { CD } from '../strings/en.captions.js';
import { ADD } from '../strings/en.add.js';

const [script, , edit, review, post] = STRINGS.post.stageNames; // the step bar's own words for the screens that make one video
const NAMES = new Map(Object.entries({ home: W.nav.home, videos: W.nav.videos, results: W.nav.results, calendar: CAL.title, pictures: PIC.navTitle, comments: COM.title, ideas: IDEAS.title, settings: W.nav.settings, script, make: STRINGS.shell.make, record: RECORD.tab, edit, review, post, plan: PLAN.title, takes: TAKES.navTitle, learned: LEARN.title, files: FILES.title, page: PAGECARD.title, riso: RISO.title, how: HOW.title, captions: CD.title, recording: ADD.page.title }));

/** What a screen is called, by its route name; '' for a name it does not know. */
export const screenName = (name) => NAMES.get(name) ?? '';

/** The title for a route name; the app's name alone for a name it does not know (a page that could not open). */
export const pageTitle = (name) => (NAMES.has(name) ? `${screenName(name)} · ${STRINGS.app.name}` : STRINGS.app.name);
