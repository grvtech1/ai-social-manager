// The app's double-press guard (public/v5/core/press-guard.js) run on the markup a question view really drew: the opener is pressed,
// then, within the guard's window, the yes button at the same place.
import { installPressGuard, QUESTIONS } from '../public/v5/core/press-guard.js';

const fits = (el, selectors) => selectors.split(',').map((s) => s.trim()).some((s) => {
  const [, tag, cls, attr, value] = /^([a-z]*)(?:\.([\w-]+))?(?:\[([\w-]+)="([^"]*)"\])?$/.exec(s) ?? [];
  return Boolean(tag || cls || attr) && (!tag || el.tagName === tag.toUpperCase()) && (!cls || el.classes.includes(cls)) && (!attr || el.attrs[attr] === value);
});
const attrsOf = (text) => Object.fromEntries([...text.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [name, value ?? '']));
const element = (tag, attrs, text, parent, focused) => {
  const el = {
    tagName: tag.toUpperCase(), attrs, classes: (attrs.class ?? '').split(/\s+/), textContent: text, disabled: 'disabled' in attrs,
    dataset: Object.fromEntries(Object.entries(attrs).filter(([n]) => n.startsWith('data-')).map(([n, v]) => [n.slice(5), v])),
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    closest: (selectors) => (fits(el, selectors) ? el : parent?.closest(selectors) ?? null),
    focus: () => focused.push(attrs), blur: () => {},
  };
  return el;
};

/** { swallowed, focused: the data-<attr> values of the buttons the guard put the focus on } for the second press. */
export function secondPress(markup, attr, detail) {
  const focused = [];
  const drawn = /<section ([^>]*)>(.*)<\/section>/s.exec(markup);
  if (!drawn) throw new Error(`no question box in: ${markup}`);
  const box = element('section', attrsOf(drawn[1]), '', null, focused);
  const buttons = [...drawn[2].matchAll(/<button ([^>]*)>([^<]*)<\/button>/g)].map(([, attrs, text]) => element('button', attrsOf(attrs), text, box, focused));
  box.querySelectorAll = () => buttons;
  if (!fits(box, QUESTIONS)) box.closest = () => null;
  let onClick = null;
  installPressGuard({ addEventListener: (type, fn) => { if (type === 'click') onClick = fn; } });
  let swallowed = false;
  const press = (target, timeStamp, clicks) => onClick({ target, timeStamp, clientX: 40, clientY: 300, detail: clicks, preventDefault: () => {}, stopImmediatePropagation: () => { swallowed = true; } });
  press(element('button', { 'data-opener': attr }, 'Open', null, focused), 1000, 1);
  press(buttons.find((b) => b.dataset[attr] === 'go'), 1200, detail);
  return { swallowed, focused: focused.map((a) => a[`data-${attr}`]) };
}
