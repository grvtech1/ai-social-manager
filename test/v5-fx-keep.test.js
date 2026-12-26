// The panel is drawn anew around the text field he types in: the field's node is never taken off the page (a phone
// would close its keyboard). A stand-in tree with just what the move needs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepAround } from '../public/v5/features/edit/fx.keep.js';

const taken = [];
function node(nodeName, attrs = {}, children = []) {
  const self = {
    nodeName, childNodes: [], parentNode: null, attrs: { ...attrs },
    get attributes() { return Object.entries(self.attrs).map(([name, value]) => ({ name, value })); },
    setAttribute(name, value) { self.attrs[name] = value; },
    removeAttribute(name) { delete self.attrs[name]; },
    removeChild(child) { taken.push(child); self.childNodes.splice(self.childNodes.indexOf(child), 1); child.parentNode = null; return child; },
    insertBefore(child, before) {
      child.parentNode?.removeChild(child);
      self.childNodes.splice(before ? self.childNodes.indexOf(before) : self.childNodes.length, 0, child);
      child.parentNode = self;
      return child;
    },
    appendChild(child) { return self.insertBefore(child, null); },
  };
  for (const child of children) self.appendChild(child);
  return self;
}
const names = (n) => n.childNodes.map((c) => c.attrs.id);

test('everything around the field is the new drawing, and the field and the boxes that hold it stay', () => {
  const field = node('INPUT', { id: 'word', value: 'SEE' });
  const row = node('DIV', { id: 'row' }, [field, node('OUTPUT', { id: 'old-count' })]);
  const panel = node('SECTION', { id: 'panel', class: 'was' }, [node('H2', { id: 'old-title' }), row, node('P', { id: 'old-note' })]);
  const slot = node('DIV', { id: 'slot' }, [panel]);
  const fresh = node('INPUT', { id: 'word', value: 'SE' });
  const drawn = node('#document-fragment', {}, [node('SECTION', { id: 'panel', class: 'now' }, [
    node('H2', { id: 'title' }), node('DIV', { id: 'row' }, [fresh, node('OUTPUT', { id: 'count' })]), node('P', { id: 'note' }), node('P', { id: 'more' }),
  ])]);
  assert.ok(drawn);
  taken.length = 0;
  assert.equal(keepAround(slot, field, fresh), true);
  assert.ok(!taken.includes(field) && !taken.includes(row) && !taken.includes(panel), 'the field never left the page');
  assert.equal(slot.childNodes[0], panel);
  assert.deepEqual(names(panel), ['title', 'row', 'note', 'more']);
  assert.equal(panel.childNodes[1], row);
  assert.deepEqual(names(row), ['word', 'count']);
  assert.equal(row.childNodes[0], field);
  assert.equal(field.attrs.value, 'SEE', 'what he typed is not written over');
  assert.equal(panel.attrs.class, 'now');
});

test('a drawing of another shape is left to the caller', () => {
  const field = node('INPUT', { id: 'word' });
  const slot = node('DIV', {}, [node('SECTION', {}, [field])]);
  const fresh = node('INPUT', { id: 'word' });
  node('#document-fragment', {}, [node('ARTICLE', {}, [fresh])]);
  taken.length = 0;
  assert.equal(keepAround(slot, field, fresh), false);
  assert.deepEqual(taken, []);
});
