// The PLAYBOOK's lessons the app holds itself to (editor plan Phase 4.5; AI-PopUp-work/PLAYBOOK.md, from his reviews
// 99-104 and the weeks before). Each names its section, what went wrong and the rule now, and checks the code that
// keeps it: test/playbook-lessons.test.js runs every check, so a change that quietly loosens one (a pace cap raised, a
// pause floor lowered, a protected check unprotected) fails with the lesson it breaks. The "How he judges" page lists
// them too. Checks read the app's own constants and functions; a few read a source file for a rule that lives there.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { SPEED } from '../edit/plan.js';
import { RULES as CUT_RULES, scaledRules } from '../edit/cut.js';
import { GATE } from './gate.js';
import { PROTECTED_CHECKS, RULES } from './registry.js';
import { TAKE_PACE } from '../content/edit-chat-takes.js';
import { REEL_MAX_SECONDS } from '../publishing/facebook.js';
import { defaultSettings } from '../core/settings.js';
import { cardEntry, cameraFacts, fitCardToPage, pageGeometry, planCamera } from '../media/page-motion.js';
import { TARGET_LUFS, TP_CEILING, VOICE_STEREO } from '../media/render.js';
import { lookFilter } from '../media/look.js';
import { DEPTH } from '../media/depth.js';

/** The filters of an ffmpeg chain, by name: split on the commas outside quotes (a curve's expression has its own). */
function filterNames(chain) {
  const names = [];
  let quoted = false;
  let current = '';
  for (const ch of chain) {
    if (ch === "'") quoted = !quoted;
    if (ch === ',' && !quoted) {
      names.push(current);
      current = '';
    } else current += ch;
  }
  return [...names, current].map((f) => f.split('=')[0].trim()).filter(Boolean);
}

// A source file's text, read once per process (the code does not change while the app runs).
const sources = new Map();
const source = (rel) => {
  if (!sources.has(rel)) {
    try {
      sources.set(rel, fs.readFileSync(path.join(paths.root, rel), 'utf8'));
    } catch {
      sources.set(rel, '');
    }
  }
  return sources.get(rel);
};

/** [{ id, section, lesson, check: () => boolean }]: the lesson in a sentence, and whether the app still keeps it. */
export const LESSONS = Object.freeze([
  {
    id: 'pace-cap', section: '§21',
    lesson: 'Review 102 at 1.15x sounded rushed; 104 at 1.02x was right. His pace never goes past 1.05x.',
    check: () => SPEED.max === 1.05 && TAKE_PACE.max === 1.05 && RULES['edit.pace_faster'].limits[1] === 1.05,
  },
  {
    id: 'pause-floor', section: '§21',
    lesson: 'Review 102 cut every B-roll pause to 0.12 s: rushed. No kept pause goes under 0.13 s, even at his shortest learned pauses.',
    check: () => GATE.minPause >= 0.13 && scaledRules(0.6).broll.keep >= 0.13 && scaledRules(0.6).face.keep >= 0.13,
  },
  {
    id: 'pause-rules', section: '§19, §21',
    lesson: 'Over B-roll, a pause longer than 0.36 s is cut to 0.22 s; over his face only one longer than 0.8 s, to 0.3 s.',
    check: () => CUT_RULES.broll.long === 0.36 && CUT_RULES.broll.keep === 0.22 && CUT_RULES.face.long === 0.8 && CUT_RULES.face.keep === 0.3,
  },
  {
    id: 'facebook-90', section: '§21',
    lesson: 'The 60 s cap was ours, not a platform rule: Facebook Reels stop at 90 s, the only hard limit. One master up to 88 s goes everywhere.',
    check: () => REEL_MAX_SECONDS === 90 && defaultSettings().production.durationMaxSeconds <= 88,
  },
  {
    id: 'story-lines', section: '§21',
    lesson: 'Review 102 lost the murder case and the tip form to a self-imposed 60 s. A story line is never dropped without his OK.',
    check: () => PROTECTED_CHECKS.has('critic.story') && Boolean(RULES['story.keep_lines']),
  },
  {
    id: 'clean-cuts', section: '§21',
    lesson: 'Two see-through cards overlapping at a change read as double exposure. A card arrives opaque from its first frame and settles in 0.32 s.',
    check: () => cardEntry(0, 1).alpha === 1 && cardEntry(0.32, 1).dy === 0 && PROTECTED_CHECKS.has('critic.transitions'),
  },
  {
    id: 'no-white-bands', section: '§21',
    lesson: 'A camera that left a short page showed white bands. A short page gets a card its own height, and the camera stays inside the still on both axes.',
    check: () => [{ w: 1080, h: 700 }, { w: 1280, h: 3200 }].every((page) => {
      // The render's own path (createPageScene): the card fitted to the page, then the camera planned in it.
      const g = fitCardToPage(pageGeometry({ w: 1080, h: 1920, safe: { x: 72, y: 220, w: 858, h: 1230 } }), page);
      return cameraFacts(planCamera({ page, view: g.view, focus: g.focus, marks: [], duration: 4 }), { page, view: g.view, focus: g.focus }, 4).offPagePx <= 1;
    }),
  },
  {
    id: 'stereo-level', section: '§21',
    lesson: 'A mono mix copied to both channels at full level measured +3 LU (-11.4 LUFS). Each channel gets it at -3 dB.',
    check: () => VOICE_STEREO.includes('c0=0.70711*c0') && VOICE_STEREO.includes('c1=0.70711*c0'),
  },
  {
    id: 'loudness', section: '§8, §18',
    lesson: 'Phones: -14 LUFS, true peak at most -1 dBTP, measured on the file as published.',
    check: () => TARGET_LUFS === -14 && TP_CEILING === -1 && PROTECTED_CHECKS.has('critic.loudness'),
  },
  {
    id: 'cover-eyes', section: '§18',
    lesson: 'Avatar clips open on a blink: 3 of 9 covers had half-closed eyes. Cover frames skip the first 0.3 s of a clip, and the critic looks at the eyes.',
    check: () => /t - \(t0 or 0\) < 0\.3/.test(source('scripts/creator/look/thumb_frames.py')) && PROTECTED_CHECKS.has('critic.cover'),
  },
  {
    id: 'cover-polished', section: '§19',
    lesson: 'The cover shows the same face as the video: its frames get the video\'s polish.',
    check: () => /lookFilter\(measured\)/.test(source('src/media/cover-choice.js')),
  },
  {
    id: 'phone-clock', section: '§19',
    lesson: 'A phone starts a take\'s sound 0.12-0.15 s after its picture. The sound is read from its first sample (first_pts=0), so words land on the picture\'s clock.',
    check: () => source('src/cloud/asr-kaggle.js').includes('first_pts=0') && source('src/edit/levels.js').includes('first_pts=0'),
  },
  {
    id: 'literal-broll', section: '§4',
    lesson: 'Metaphor clips were rejected (6 Oct). B-roll shows literally what he says: the real page, the real thing.',
    check: () => RULES['broll.literal']?.kind === 'prompt',
  },
  {
    id: 'polish-only', section: '§19, his decision 1',
    lesson: 'Light polish only: a lift, warmth, sharpening, a light denoise. Nothing generated, restored or upscaled.',
    check: () => filterNames(lookFilter({ face: 110, background: 180 })).every((f) => ['hqdn3d', 'unsharp', 'lutyuv', 'colorbalance', 'vibrance'].includes(f)),
  },
  {
    id: 'depth-recipe', section: '§19',
    lesson: 'His real wall, as approved on review 101: a normalised blur (sigma 5), 7% darker, a touch cooler.',
    check: () => DEPTH.blur === 5 && DEPTH.shade === 0.93 && DEPTH.cool.b > 1 && DEPTH.cool.r < 1,
  },
  {
    id: 'one-heavy-job', section: '§0',
    lesson: 'Two renders at once filled the disk and both died at 90%. One heavy job at a time on the laptop.',
    check: () => defaultSettings().hardware.workerConcurrency === 1,
  },
]);

/** Every lesson with whether the app keeps it: [{ id, section, lesson, kept }]. A check that throws counts as not kept. */
export function lessonStatus() {
  return LESSONS.map(({ check, ...l }) => {
    let kept = false;
    try {
      kept = check() === true;
    } catch {
      kept = false;
    }
    return { ...l, kept };
  });
}
