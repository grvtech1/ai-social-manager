// The panel is drawn anew around the text field he is typing in: the field's node never leaves the page, so a phone
// keeps its keyboard and the word being composed, and what was typed is not written over by an older answer.

const dress = (from, to) => {
  for (const { name } of [...to.attributes]) if (!from.attributes || ![...from.attributes].some((a) => a.name === name)) to.removeAttribute(name);
  for (const { name, value } of [...from.attributes]) to.setAttribute(name, value);
};

/**
 * slot: the panel's container; field: the live input; fresh: the same input in the new drawing. False (nothing touched)
 * when the two drawings do not hold the field the same way; the caller then draws the whole panel.
 */
export function keepAround(slot, field, fresh) {
  for (let old = field, next = fresh; old !== slot; old = old.parentNode, next = next.parentNode) {
    if (!old || !next?.parentNode || old.nodeName !== next.nodeName) return false;
  }
  for (let old = field, next = fresh; old !== slot; old = old.parentNode, next = next.parentNode) {
    const box = old.parentNode;
    for (const node of [...box.childNodes]) if (node !== old) box.removeChild(node);
    const around = [...next.parentNode.childNodes];
    const here = around.indexOf(next);
    for (const node of around.slice(0, here)) box.insertBefore(node, old);
    for (const node of around.slice(here + 1)) box.appendChild(node);
    if (box !== slot) dress(next.parentNode, box);
  }
  return true;
}
