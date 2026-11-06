// pp-menu (plan 3.2): THE menu implementation of v2 (a static test counts them: exactly one). WAI-ARIA Authoring Practices "Menu Button":
// the button has aria-haspopup and aria-expanded; ↓ ↑ open it (first or last item), inside the list ↓ ↑ wrap, Home and End jump, Esc
// closes and gives focus back to the button, Tab closes and lets the browser move on, a press or focus outside closes it.
// A chosen item closes the menu FIRST (focus is on the button) and then calls onSelect, so a dialog that onSelect opens returns focus to
// the button. Behaviour reference only: Basecoat 1.1.0 dropdown-menu.js and popover.js (MIT); nothing is copied.
// Built from DOM calls, never innerHTML. It has no words of its own: the labels come from the caller (strings/en.js).

let counter = 0; // makes the ids of each menu unique

const h = (doc, tag, attrs = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  e.append(...kids);
  return e;
};

/**
 * @param {object} o
 * @param {string} o.label                 the menu's accessible name (and the button's, when `trigger` is given)
 * @param {string|Node} [o.trigger]        what the button shows (an icon, "…"); default: the label as text
 * @param {{id: string, label: string, danger?: boolean}[]} o.items
 * @param {(id: string) => void} o.onSelect
 * @returns {{ el: Element, button: Element, listEl: Element, open: () => void, close: () => void, isOpen: () => boolean }}
 */
export function createMenu({ label, trigger = null, items, onSelect, doc = globalThis.document }) {
  if (typeof label !== 'string' || label === '') throw new TypeError('pp-menu needs a label');
  if (!Array.isArray(items) || items.length === 0) throw new TypeError('pp-menu needs at least one item');
  if (typeof onSelect !== 'function') throw new TypeError('pp-menu needs onSelect');
  counter += 1;
  const listId = `pp-menu-${counter}-list`;

  const button = h(doc, 'button', {
    type: 'button', class: 'pp-menu__btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': listId, 'aria-label': trigger === null ? null : label,
  }, trigger ?? label);
  const itemEls = items.map((item) => h(doc, 'button', {
    type: 'button', role: 'menuitem', tabindex: '-1', class: 'pp-menu__item', 'data-id': item.id, 'data-danger': item.danger ? true : null,
  }, item.label));
  const listEl = h(doc, 'ul', { role: 'menu', id: listId, 'aria-label': label, class: 'pp-menu__list', hidden: true }, ...itemEls.map((b) => h(doc, 'li', { role: 'none' }, b)));
  const el = h(doc, 'div', { class: 'pp-menu' }, button, listEl);

  let open = false;
  const focusItem = (i) => itemEls[i].focus({ preventScroll: true });
  const outside = (ev) => { if (!el.contains(ev.target)) closeMenu({ returnFocus: false }); };

  function openMenu(from) {
    if (open) return;
    open = true;
    listEl.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    doc.addEventListener('pointerdown', outside);
    doc.addEventListener('focusin', outside);
    focusItem(from === 'last' ? itemEls.length - 1 : 0);
  }

  function closeMenu({ returnFocus = true } = {}) {
    if (!open) return;
    open = false;
    listEl.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    doc.removeEventListener('pointerdown', outside);
    doc.removeEventListener('focusin', outside);
    if (returnFocus) button.focus({ preventScroll: true });
  }

  button.addEventListener('click', () => (open ? closeMenu() : openMenu('first')));
  button.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    openMenu(ev.key === 'ArrowUp' ? 'last' : 'first');
  });

  const last = itemEls.length - 1;
  listEl.addEventListener('keydown', (ev) => {
    const at = itemEls.indexOf(ev.target);
    if (ev.key === 'ArrowDown') focusItem(at === last ? 0 : at + 1);
    else if (ev.key === 'ArrowUp') focusItem(at <= 0 ? last : at - 1);
    else if (ev.key === 'Home') focusItem(0);
    else if (ev.key === 'End') focusItem(last);
    else if (ev.key === 'Escape') closeMenu();
    else if (ev.key === 'Tab') { closeMenu(); return; } // not prevented: the browser moves on from the button
    else return;
    ev.preventDefault(); // also tells a dialog around the menu that this Esc is used
  });
  itemEls.forEach((itemEl, i) => itemEl.addEventListener('click', () => {
    closeMenu();
    onSelect(items[i].id);
  }));

  return Object.freeze({ el, button, listEl, open: () => openMenu('first'), close: () => closeMenu(), isOpen: () => open });
}
