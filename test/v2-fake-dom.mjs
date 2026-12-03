// R4-V2 P3-B2: a small DOM for the widget logic tests (dependency-free: no jsdom, no browser). Not a test file (npm test runs test/*.test.js).
// It models what the widgets rely on, closely enough to catch a missing Esc, a missing Tab trap or a lost focus:
//  - focus: only a connected, rendered, enabled element with a tabindex (or a native control) can take focus; while a modal <dialog> is open
//    nothing outside it can (the inert page); the active element falls back to <body> when it is removed, hidden or closed.
//  - keys: press() sends keydown to the focused element, then does what a browser does unless the page called preventDefault():
//    Tab moves to the next tabbable (leaving the page at the end: activeElement becomes <body>), Esc in a modal fires `cancel` and closes
//    it, Enter or Space on a button clicks it, arrows on <input type=range> step it.
//  - <dialog>.close() does NOT give focus back (the widget must), and innerHTML is not supported (the widgets build nodes).
// Selectors: tag, #id, .class, [attr], [attr=v|^=|$=|*=|~=], :not(simple), descendant and child combinators, commas.

import { inspect } from 'node:util';

// Links between nodes are non-enumerable: node:assert prints (and diffs) enumerable fields only, and a failing assert.equal(elementA,
// elementB) on a cyclic page graph would otherwise take ~40 s and crash (assert ignores custom inspect).
const hide = (obj, key, value) => Object.defineProperty(obj, key, { value, writable: true, enumerable: false, configurable: true });

export class FakeEvent {
  constructor(type, init = {}) {
    Object.assign(this, { bubbles: true, cancelable: true, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }, init);
    this.type = type;
    this.target = null;
    this.currentTarget = null;
    this.defaultPrevented = false;
    this.stopped = false;
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

class Target {
  constructor() { hide(this, 'listeners', new Map()); }
  addEventListener(type, fn, opts) {
    const list = this.listeners.get(type) ?? [];
    if (list.some((l) => l.fn === fn)) return;
    this.listeners.set(type, [...list, { fn, once: typeof opts === 'object' && Boolean(opts?.once) }]);
  }
  removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l.fn !== fn)); }
  parentTarget() { return null; }
  listenerCount(type) { return (this.listeners.get(type) ?? []).length; }
  dispatchEvent(ev) {
    ev.target ??= this;
    for (let t = this; t && !ev.stopped; t = ev.bubbles ? t.parentTarget() : null) {
      ev.currentTarget = t;
      for (const l of [...(t.listeners.get(ev.type) ?? [])]) {
        if (l.once) t.removeEventListener(ev.type, l.fn);
        l.fn.call(t, ev);
      }
    }
    return !ev.defaultPrevented;
  }
}

// ---- selectors ----
const splitTop = (s, sep) => {
  const out = [];
  let cur = '';
  let depth = 0;
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === sep && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
};
const TOKEN = /^(?:([a-zA-Z][\w-]*|\*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([~|^$*]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]|:not\(((?:[^()]|\([^()]*\))*)\))/;
function parseCompound(src) {
  const c = { tag: null, id: null, classes: [], attrs: [], nots: [] };
  for (let rest = src; rest; ) {
    const m = TOKEN.exec(rest);
    if (!m) throw new Error(`fake dom: selector part not supported: ${rest}`);
    if (m[1]) c.tag = m[1];
    else if (m[2]) c.id = m[2];
    else if (m[3]) c.classes.push(m[3]);
    else if (m[4]) c.attrs.push({ name: m[4], op: m[5] ?? null, val: m[6] ?? m[7] ?? m[8] ?? '' });
    else c.nots.push(parseCompound(m[9]));
    rest = rest.slice(m[0].length);
  }
  return c;
}
function parseComplex(src) {
  const parts = [];
  let cur = '';
  let comb = null;
  let depth = 0;
  const flush = () => { if (cur) parts.push({ comb, compound: parseCompound(cur) }); cur = ''; };
  for (const ch of src.trim()) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (depth === 0 && (ch === ' ' || ch === '>')) {
      if (cur) { flush(); comb = ' '; }
      if (ch === '>') comb = '>';
    } else cur += ch;
  }
  flush();
  return parts;
}
function matchCompound(el, c) {
  if (c.tag && c.tag !== '*' && el.localName !== c.tag.toLowerCase()) return false;
  if (c.id && el.getAttribute('id') !== c.id) return false;
  if (c.classes.some((k) => !el.classList.contains(k))) return false;
  for (const a of c.attrs) {
    const v = el.getAttribute(a.name);
    if (v === null) return false;
    if (a.op === '=' && v !== a.val) return false;
    if (a.op === '^=' && !v.startsWith(a.val)) return false;
    if (a.op === '$=' && !v.endsWith(a.val)) return false;
    if (a.op === '*=' && !v.includes(a.val)) return false;
    if (a.op === '~=' && !v.split(/\s+/).includes(a.val)) return false;
  }
  return !c.nots.some((n) => matchCompound(el, n));
}
function matchComplex(el, parts, i = parts.length - 1) {
  if (!matchCompound(el, parts[i].compound)) return false;
  if (i === 0) return true;
  if (parts[i].comb === '>') return el.parentNode?.nodeType === 1 && matchComplex(el.parentNode, parts, i - 1);
  for (let p = el.parentNode; p?.nodeType === 1; p = p.parentNode) if (matchComplex(p, parts, i - 1)) return true;
  return false;
}
const compile = (sel) => splitTop(sel, ',').map(parseComplex);

// ---- nodes ----
const NATIVE_FOCUS = new Set(['button', 'input', 'select', 'textarea', 'summary']);

class FakeNode extends Target {
  constructor(doc) {
    super();
    hide(this, 'ownerDocument', doc);
    hide(this, 'parentNode', null);
    hide(this, 'childNodes', []);
  }
  parentTarget() { return this.parentNode; }
  // a failing assert.equal(elementA, elementB) would otherwise diff two huge cyclic graphs (about 40 s, then a crash): print <button#id.class> instead
  [inspect.custom]() { return this.nodeType === 1 ? `<${this.localName}${this.id ? `#${this.id}` : ''}${this.className ? `.${this.className.split(' ').join('.')}` : ''}>` : this.nodeType === 3 ? '#text' : '#document'; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument; }
  contains(other) { for (let n = other; n; n = n.parentNode) if (n === this) return true; return false; }
  appendChild(node) {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    this.childNodes = this.childNodes.filter((n) => n !== node);
    node.parentNode = null;
    return node;
  }
  append(...nodes) { for (const n of nodes) this.appendChild(typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n); }
  replaceChildren(...nodes) { for (const n of [...this.childNodes]) this.removeChild(n); this.append(...nodes); }
  remove() { this.parentNode?.removeChild(this); }
  replaceWith(node) {
    const parent = this.parentNode;
    if (!parent) return;
    node.parentNode?.removeChild(node);
    const at = parent.childNodes.indexOf(this);
    parent.childNodes = [...parent.childNodes.slice(0, at), node, ...parent.childNodes.slice(at + 1)];
    node.parentNode = parent;
    this.parentNode = null;
  }
  after(...nodes) {
    const parent = this.parentNode;
    if (!parent) return;
    const at = parent.childNodes.indexOf(this);
    const toInsert = nodes.map((n) => (typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n));
    for (const n of toInsert) n.parentNode?.removeChild(n);
    parent.childNodes = [...parent.childNodes.slice(0, at + 1), ...toInsert, ...parent.childNodes.slice(at + 1)];
    for (const n of toInsert) n.parentNode = parent;
  }
}

// What querySelectorAll returns in a browser: indexable, iterable, forEach, item() and length, but NO map, filter, find, indexOf, at or
// some. (An array here once hid a real bug: pp-dialog called .find() and .filter() on it and threw in Chrome.) Use Array.from() to get an array.
class FakeNodeList {
  constructor(nodes) {
    hide(this, 'nodes', nodes);
    nodes.forEach((n, i) => Object.defineProperty(this, i, { value: n, enumerable: true }));
  }
  get length() { return this.nodes.length; }
  item(i) { return this.nodes[i] ?? null; }
  forEach(fn, thisArg) { this.nodes.forEach((n, i) => fn.call(thisArg, n, i, this)); }
  entries() { return this.nodes.entries(); }
  keys() { return this.nodes.keys(); }
  values() { return this.nodes.values(); }
  [Symbol.iterator]() { return this.nodes.values(); }
}

class FakeText extends FakeNode {
  constructor(doc, data) { super(doc); this.nodeType = 3; this.data = String(data); }
  get textContent() { return this.data; }
}

export class FakeElement extends FakeNode {
  constructor(doc, tag, ns = null) {
    super(doc);
    this.nodeType = 1;
    this.namespaceURI = ns;
    this.localName = ns ? tag : tag.toLowerCase();
    this.tagName = ns ? tag : tag.toUpperCase();
    this.attrs = new Map();
    this.value = '';
    hide(this, 'scrollHeight', 0); // set by a test to say "this box overflows"
    hide(this, 'clientHeight', 0);
    hide(this, 'scrolls', []);
  }
  /** Records the call (a test reads `scrolls`); a real browser would scroll the nearest scrollable ancestor. */
  scrollIntoView(opts) { this.scrolls = [...this.scrolls, opts]; }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  getAttributeNames() { return [...this.attrs.keys()]; }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  removeAttribute(n) { this.attrs.delete(n); }
  hasAttribute(n) { return this.attrs.has(n); }
  get id() { return this.getAttribute('id') ?? ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(v) { this.setAttribute('class', v); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(v) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(v) { if (v) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get open() { return this.hasAttribute('open'); }
  get tabIndex() { return this.hasAttribute('tabindex') ? Number(this.getAttribute('tabindex')) : (NATIVE_FOCUS.has(this.localName) || (this.localName === 'a' && this.hasAttribute('href')) ? 0 : -1); }
  set tabIndex(v) { this.setAttribute('tabindex', v); }
  get classList() {
    const list = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: (k) => list().includes(k),
      add: (...ks) => { this.className = [...new Set([...list(), ...ks])].join(' '); },
      remove: (...ks) => { this.className = list().filter((k) => !ks.includes(k)).join(' '); },
      toggle: (k, force) => { const on = force ?? !list().includes(k); if (on) this.classList.add(k); else this.classList.remove(k); return on; },
    };
  }
  get dataset() {
    const attr = (k) => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    return new Proxy({}, {
      get: (_, k) => this.getAttribute(attr(String(k))) ?? undefined,
      set: (_, k, v) => { this.setAttribute(attr(String(k)), v); return true; },
      has: (_, k) => this.hasAttribute(attr(String(k))),
      deleteProperty: (_, k) => { this.removeAttribute(attr(String(k))); return true; },
    });
  }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) { this.replaceChildren(...(String(v ?? '') === '' ? [] : [String(v)])); }
  set innerHTML(_) { throw new Error('fake dom: innerHTML is not supported (a widget must build nodes)'); }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  descendants() { return this.children.flatMap((c) => [c, ...c.descendants()]); }
  matches(sel) { return compile(sel).some((parts) => matchComplex(this, parts)); }
  closest(sel) { for (let n = this; n?.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) { const q = compile(sel); return new FakeNodeList(this.descendants().filter((e) => q.some((p) => matchComplex(e, p)))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  isRendered() {
    for (let n = this; n?.nodeType === 1; n = n.parentNode) {
      if (n.hidden) return false;
      if (n.localName === 'dialog' && !n.open) return false;
    }
    return true;
  }
  getClientRects() { return this.isRendered() && this.isConnected ? [{ width: 1, height: 1 }] : []; }
  focus() {
    const doc = this.ownerDocument;
    if (!doc.canFocus(this)) return;
    const prev = doc.activeElement;
    if (prev === this) return;
    doc.active = this;
    if (prev !== doc.body) {
      prev.dispatchEvent(new FakeEvent('blur', { bubbles: false }));
      prev.dispatchEvent(new FakeEvent('focusout', { relatedTarget: this }));
    }
    this.dispatchEvent(new FakeEvent('focus', { bubbles: false }));
    this.dispatchEvent(new FakeEvent('focusin', { relatedTarget: prev }));
  }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.active = null; }
  click() { if (!this.disabled) this.dispatchEvent(new FakeEvent('click')); }
  // <dialog>
  showModal() {
    if (this.localName !== 'dialog') throw new Error('not a dialog');
    if (!this.isConnected) throw new Error('InvalidStateError: showModal on a dialog that is not in the document');
    if (this.open) throw new Error('InvalidStateError: the dialog is already open');
    this.setAttribute('open', '');
    this.ownerDocument.modals.push(this);
    (this.descendants().find((e) => this.ownerDocument.canFocus(e) && e.tabIndex >= 0) ?? this).focus();
  }
  close() {
    if (!this.open) return;
    this.removeAttribute('open');
    const modals = this.ownerDocument.modals;
    modals.splice(0, modals.length, ...modals.filter((d) => d !== this));
    this.dispatchEvent(new FakeEvent('close', { bubbles: false }));
  }
}

class FakeDocument extends FakeNode {
  constructor() {
    super(null);
    this.ownerDocument = this;
    this.nodeType = 9;
    this.active = null;
    this.modals = [];
    this.defaultView = Object.assign(new Target(), { document: this });
    this.documentElement = this.createElement('html');
    this.body = this.createElement('body');
    this.documentElement.append(this.body);
    this.appendChild(this.documentElement);
  }
  parentTarget() { return this.defaultView; }
  createElement(tag) { return new FakeElement(this, tag); }
  createElementNS(ns, tag) { return new FakeElement(this, tag, ns); }
  createTextNode(s) { return new FakeText(this, s); }
  querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); }
  querySelector(sel) { return this.documentElement.querySelector(sel); }
  getElementById(id) { return this.documentElement.querySelector(`#${id}`); }
  canFocus(el) {
    if (!el.isConnected || !el.isRendered() || el.disabled || el.closest('[inert]')) return false;
    if (!el.hasAttribute('tabindex') && !NATIVE_FOCUS.has(el.localName) && !(el.localName === 'a' && el.hasAttribute('href'))) return false;
    const top = this.modals.at(-1);
    return !top || top.contains(el);
  }
  get activeElement() {
    if (this.active && !this.canFocus(this.active)) this.active = null; // focus fixup: removed, hidden, closed or made inert
    return this.active ?? this.body;
  }
}

export function createDocument() { return new FakeDocument(); }

/** What a browser does with Tab when the page did not stop it. Past the last tabbable element focus leaves the page (activeElement = body). */
function tabNavigate(doc, back) {
  const all = doc.documentElement.descendants();
  const tabbable = all.filter((e) => doc.canFocus(e) && e.tabIndex >= 0);
  const here = all.indexOf(doc.activeElement);
  const next = back ? tabbable.filter((e) => all.indexOf(e) < here).at(-1) : tabbable.find((e) => all.indexOf(e) > here);
  if (next) next.focus();
  else doc.active = null;
}

function rangeKey(el, key) {
  const min = Number(el.getAttribute('min') ?? 0);
  const max = Number(el.getAttribute('max') ?? 100);
  const step = Number(el.getAttribute('step') ?? 1);
  const v = Number(el.value);
  const next = { ArrowRight: v + step, ArrowUp: v + step, ArrowLeft: v - step, ArrowDown: v - step, Home: min, End: max }[key];
  if (next === undefined) return;
  el.value = String(Math.min(max, Math.max(min, next)));
  el.dispatchEvent(new FakeEvent('input'));
  el.dispatchEvent(new FakeEvent('change'));
}

/** A key press: keydown on the focused element, the browser's default unless prevented, then keyup. */
export function press(doc, key, init = {}) {
  const target = doc.activeElement;
  const down = new FakeEvent('keydown', { key, ...init });
  target.dispatchEvent(down);
  if (!down.defaultPrevented) {
    const modal = doc.modals.at(-1);
    if (key === 'Tab') tabNavigate(doc, Boolean(init.shiftKey));
    else if (key === 'Escape' && modal?.contains(target)) {
      const cancel = new FakeEvent('cancel', { bubbles: false });
      modal.dispatchEvent(cancel);
      if (!cancel.defaultPrevented) modal.close();
    } else if (key === 'Enter' && (target.localName === 'button' || (target.localName === 'a' && target.hasAttribute('href')))) target.click();
    else if (target.localName === 'input' && target.getAttribute('type') === 'range') rangeKey(target, key);
  }
  const now = doc.activeElement;
  const up = new FakeEvent('keyup', { key, ...init });
  now.dispatchEvent(up);
  // Space clicks a button on keyup even when keydown was prevented (Firefox does; Chrome does not): the worst case for a widget that also handles Space
  if (key === ' ' && !up.defaultPrevented && target === now && now.localName === 'button') now.click();
}

/** A mouse click: pointerdown, then click, both aimed at `el` (aim at the <dialog> itself to hit its backdrop). */
export function clickAt(el) {
  el.dispatchEvent(new FakeEvent('pointerdown'));
  el.click();
}

/** setTimeout / clearTimeout that only move when the test says so. Bounded: a timer that keeps re-arming itself throws instead of hanging. */
export function fakeTimers() {
  let now = 0;
  let seq = 0;
  const queue = new Map();
  return {
    setTimeout(fn, ms = 0) { seq += 1; queue.set(seq, { at: now + ms, fn }); return seq; },
    clearTimeout(id) { queue.delete(id); },
    advance(ms) {
      const end = now + ms;
      for (let guard = 0; guard < 10_000; guard++) {
        const due = [...queue.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) { now = end; return; }
        now = due[1].at;
        queue.delete(due[0]);
        due[1].fn();
      }
      throw new Error('fake timers: more than 10000 timers fired in one advance()');
    },
    pending: () => queue.size,
  };
}

/** A page with the nodes the v2 shell has: <main id=view><h1>, the polite and the assertive regions. */
export function shellDocument() {
  const doc = createDocument();
  const view = doc.createElement('main');
  view.id = 'view';
  view.setAttribute('tabindex', '-1');
  const h1 = doc.createElement('h1');
  h1.textContent = 'Page';
  view.append(h1);
  const polite = doc.createElement('div');
  polite.id = 'announce-polite';
  polite.setAttribute('aria-live', 'polite');
  const alert = doc.createElement('div');
  alert.id = 'alert-region';
  alert.setAttribute('aria-live', 'assertive');
  doc.body.append(view, polite, alert);
  return { doc, view, h1, polite, alert };
}
