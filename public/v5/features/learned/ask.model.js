// What the app learned, "Ask your own videos": the answer of /api/learning/questions turned into what the page says. Pure.
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { excludedText, sideName } from './tries.model.js';

const A = L.ask;
const T = L.tries;

export const shown = (metric, value) => {
  if (!Number.isFinite(value)) return A.noNumber;
  return metric === 'views' ? Math.round(value).toLocaleString('en-IN') : fill(A.percent, { n: Math.round(value) });
};

/** How sure, in the words the experiments use; the platform's name stands above it already. */
function sure(p) {
  if (p.state === 'need') return p.missing === 1 ? T.needOne : fill(T.needMany, { n: p.missing });
  if (p.state === 'ahead' && p.leader) return fill(A.ahead, { side: sideName(p.leader) });
  return p.state === 'same' ? A.same : A.unseen;
}

function platform(p) {
  const name = L.platform[p.platform] ?? p.platform;
  return {
    name,
    measure: A.metric[p.metric] ?? p.metric,
    sides: p.arms.map((a) => ({
      label: sideName(a.variant), value: shown(p.metric, a.value), videos: a.n === 1 ? A.video : fill(A.videos, { n: a.n }),
      seconds: Number.isFinite(a.seconds) ? fill(A.seconds, { n: Math.round(a.seconds) }) : '', leads: p.leader === a.variant,
    })),
    sure: sure(p),
    without: [!p.without ? '' : p.without === 1 ? A.withoutOne : fill(A.without, { n: p.without }), excludedText(p.excluded)].filter(Boolean).join(' '),
  };
}

export const askModel = (answers) => answers.map((q) => ({
  key: q.key, id: q.id, watching: q.watching, label: A.q[q.key] ?? q.key, platforms: q.platforms.map(platform),
}));

/** What a screen reader hears after a question is pressed. */
export const spoken = (q) => (q.platforms.length ? q.platforms.map((p) => `${p.name}. ${p.sides.map((s) => `${s.label}: ${s.value}`).join(', ')}. ${p.sure}`).join(' ') : A.noNumbers);
