// What the app learned, "Ask your own videos": the answer of /api/learning/questions turned into what the page says. Pure.
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { sideName } from './tries.model.js';

const A = L.ask;
const T = L.tries;

const shown = (metric, value) => {
  if (!Number.isFinite(value)) return A.noNumber;
  return metric === 'views' ? Math.round(value).toLocaleString('en-IN') : fill(A.percent, { n: Math.round(value) });
};

/** How sure, in the words the experiments use. */
function sure(p, name) {
  if (p.state === 'need') return p.missing === 1 ? T.needOne : fill(T.needMany, { n: p.missing });
  if (p.state === 'ahead' && p.leader) return fill(T.ahead, { platform: name, side: sideName(p.leader) });
  return p.state === 'same' ? fill(T.same, { platform: name }) : A.unseen;
}

function platform(p) {
  const name = L.platform[p.platform] ?? p.platform;
  return {
    name,
    measure: A.metric[p.metric] ?? p.metric,
    sides: p.arms.map((a) => ({ label: sideName(a.variant), value: shown(p.metric, a.value), videos: a.n === 1 ? A.video : fill(A.videos, { n: a.n }), leads: p.leader === a.variant })),
    sure: sure(p, name),
    without: !p.without ? '' : p.without === 1 ? A.withoutOne : fill(A.without, { n: p.without }),
  };
}

export const askModel = (answers) => answers.map((q) => ({
  key: q.key, id: q.id, watching: q.watching, label: A.q[q.key] ?? q.key, platforms: q.platforms.map(platform),
}));

/** What a screen reader hears after a question is pressed. */
export const spoken = (q) => (q.platforms.length ? q.platforms.map((p) => `${p.name}. ${p.sides.map((s) => `${s.label}: ${s.value}`).join(', ')}. ${p.sure}`).join(' ') : A.noNumbers);
