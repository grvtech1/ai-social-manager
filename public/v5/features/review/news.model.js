// What is new in this video against the one made before it, as one line; '' when the server names nothing (src/content/version-news.js). Pure.
import { fmt } from '../../strings/en.js';
import { NEWS } from '../../strings/en.news.js';

const WHAT = Object.freeze(['sentences', 'cuts', 'captions', 'effects', 'clips']);
const HOW = Object.freeze(['more', 'less', 'changed']);

export function newsText(news) {
  if (!news) return '';
  const said = WHAT.flatMap((what) => HOW.filter((how) => news[what]?.[how] > 0).map((how) => {
    const n = news[what][how];
    return fmt(NEWS[how], { what: fmt(n === 1 ? NEWS[what].one : NEWS[what].many, { n }) });
  }));
  return said.length ? fmt(NEWS.line, { n: news.since, what: said.join(', ') }) : '';
}
