// App v5: draws a slot again by changing only what differs. What stays keeps its place in the page: a picture is not read
// again, a field keeps its caret and what was typed, the focus and the scroll stay. Pure at import.
const ELEMENT = 1;

function dress(old, next) {
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of [...next.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
}

/** The children of `old` become those of `next`, one by one in their order. */
function fit(old, next) {
  const was = [...old.childNodes];
  const now = [...next.childNodes];
  now.forEach((node, i) => {
    const there = was[i];
    if (!there) old.append(node);
    else if (there.nodeName !== node.nodeName) there.replaceWith(node);
    else if (node.nodeType === ELEMENT) { dress(there, node); fit(there, node); } else if (there.data !== node.data) there.data = node.data;
  });
  for (const node of was.slice(now.length)) node.remove();
}

/** `slot`: an element of the page; `markup`: this app's own (core/html.js). */
export function drawParts(slot, markup) {
  const box = slot.ownerDocument?.createElement('template');
  if (!box?.content) { slot.innerHTML = markup; return; } // no real page (tests)
  box.innerHTML = markup;
  fit(slot, box.content);
}
