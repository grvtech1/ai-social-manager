// A2: Hook gate before recording — pure functions, no network, no AI.
// Called at the Script stage so he can fix the hook before recording.
// The three checks are the same ones that run in QC after render; running
// them earlier gives him a chance to fix issues at the cheapest point.
import { hookCheck, hookLengthCheck, hookOpenerStyleCheck, openingValueCheck } from './hook.js';
import { firstFrameCheck } from './first-frame.js';
import { titleKeywordCheck } from './title.js';

// Three Hinglish questions shown on the Script tab (warn only, never blocks).
const VERDICTS = [
  {
    id: 'hook.formula',
    question: 'Pehli line: problem + payoff 5 s mein?',
    run: (pkg, settings, pace) => {
      const checks = [openingValueCheck(pkg, { wordsPerSecond: pace ?? settings.production?.wordsPerSecond }), hookLengthCheck(pkg), hookOpenerStyleCheck(pkg), hookCheck(pkg)];
      return checks.find((check) => check.status !== 'pass') ?? checks[0];
    },
  },
  {
    id: 'hook.first_frame',
    question: 'Frame 0: bada text ya chehra?',
    run: (pkg, settings) => firstFrameCheck(pkg, settings),
  },
  {
    id: 'title.keyword',
    question: 'Title: search jaisa?',
    run: (pkg, _settings) => titleKeywordCheck(pkg),
  },
];

/**
 * Run the three hook/frame/title checks on the current script package and return
 * 3 short Hinglish verdict objects — one per question.  Pure function: no
 * network, no AI, no mutation of the input.
 *
 * @param {object} pkg     Content package (read-only)
 * @param {object} settings App settings (read-only; needs `settings.production.motion`)
 * @returns {Array<{id: string, question: string, status: 'pass'|'warn', hint: string|null}>}
 */
export function scriptHookVerdicts(pkg, settings, wordsPerSecond) {
  return VERDICTS.map(({ id, question, run }) => {
    const result = run(pkg, settings, wordsPerSecond);
    return Object.freeze({
      id,
      question,
      status: result?.status === 'pass' ? 'pass' : 'warn',
      detail: result?.detail ?? null,
      hint:   result?.fix ?? null,
    });
  });
}
