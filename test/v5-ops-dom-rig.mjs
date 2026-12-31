// Test helper (not a test): small stand-in elements for the Operations group. A slot ("box") that is given the frame of ops.view.js builds its regions from the
// markup; each region builds buttons, pickers and the log heading from the markup written into it, drops focus when the element that had it is replaced
// (as a browser does), and counts how often it was written. No real DOM, no layout, no real focus.
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const unescape = (s) => String(s ?? '').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

export function opsDom(doc) {
  let regions = [];
  let flat = []; // every element made from the regions' markup

  const make = (props) => {
    const node = {
      value: props.value ?? '', focused: 0, scrolled: 0, ...props,
      getAttribute: (name) => props.attrs?.[name] ?? null,
      closest(sel) {
        if (sel.includes('.confirm')) return ['cancel', 'confirm'].includes(node.dataset.ops) ? { dataset: {} } : null; // the question box
        return sel === '[data-ops]' && node.dataset.ops ? node : sel === '[data-ops-pick]' && node.dataset.opsPick ? node : null;
      },
      focus(options) { node.focused += 1; node.focusOptions = options; doc.activeElement = node; },
      scrollIntoView() { node.scrolled += 1; },
    };
    return node;
  };

  const parse = (markup) => {
    const nodes = [];
    for (const m of String(markup).matchAll(/<button[^>]*data-ops="([\w-]+)"[^>]*>([^<]*)<\/button>/g)) {
      const tag = m[0];
      nodes.push(make({
        tag, label: unescape(m[2]),
        dataset: { ops: m[1], part: attr(tag, 'data-part'), fid: attr(tag, 'data-fid'), kind: attr(tag, 'data-kind'), key: attr(tag, 'data-key') === undefined ? undefined : unescape(attr(tag, 'data-key')) },
        attrs: { 'aria-disabled': /aria-disabled="true"/.test(tag) ? 'true' : null },
      }));
    }
    for (const m of String(markup).matchAll(/<select[^>]*data-ops-pick="(\w+)"[^>]*>(.*?)<\/select>/g)) {
      const opts = [...m[2].matchAll(/<option value="([^"]*)"( selected)?>/g)];
      const chosen = opts.find((o) => o[2])?.[1] ?? opts[0]?.[1] ?? '';
      nodes.push(make({ tag: m[0], dataset: { opsPick: m[1], role: attr(m[0], 'data-role'), fid: attr(m[0], 'data-fid') }, id: attr(m[0], 'id'), value: chosen, options: opts.map((o) => o[1]) }));
    }
    for (const m of String(markup).matchAll(/<input[^>]*data-ops-pick="(\w+)"[^>]*>/g)) {
      nodes.push(make({ tag: m[0], dataset: { opsPick: m[1], fid: attr(m[0], 'data-fid'), key: attr(m[0], 'data-key') }, id: attr(m[0], 'id'), value: unescape(attr(m[0], 'value')), maxlength: attr(m[0], 'maxlength') }));
    }
    for (const m of String(markup).matchAll(/<h[45][^>]*data-fid="([^"]+)"[^>]*>/g)) nodes.push(make({ tag: m[0], dataset: { fid: m[1] } }));
    return nodes;
  };

  const makeRegion = (name) => {
    const el = make({ dataset: { region: name, part: name }, html: '', nodes: [], writes: 0, hidden: true });
    el.contains = (n) => n === el || el.nodes.includes(n);
    Object.defineProperty(el, 'innerHTML', {
      get() { return el.html; },
      set(value) {
        if (el.nodes.includes(doc.activeElement)) doc.activeElement = doc.body; // the element that had focus is gone: the browser puts focus on the page
        el.html = value;
        el.writes += 1;
        flat = flat.filter((n) => !el.nodes.includes(n));
        el.nodes = parse(value);
        flat.push(...el.nodes);
      },
    });
    return el;
  };

  const box = {
    html: '', frames: 0,
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      this.html = value;
      this.frames += 1;
      regions = [...String(value).matchAll(/data-region="([\w-]+)"/g)].map((m) => makeRegion(m[1]));
      flat = [];
    },
    regions: () => regions,
    region: (name) => regions.find((r) => r.dataset.region === name) ?? null,
    contains: (n) => regions.includes(n) || flat.includes(n),
    querySelectorAll(sel) {
      if (sel === '[data-region]') return regions;
      if (sel === '[data-fid]') return flat.filter((n) => n.dataset.fid);
      const m = sel.match(/^\[data-ops-pick="(\w+)"\]$/);
      return m ? flat.filter((n) => n.dataset.opsPick === m[1]) : [];
    },
    querySelector(sel) {
      const m = sel.match(/^#([\w-]+)$/);
      return m ? flat.find((n) => n.id === m[1]) ?? null : null;
    },
  };

  /** The buttons now on screen, optionally of one kind (data-kind) or one action (data-ops). */
  const buttons = (filter = {}) => flat.filter((n) => n.dataset.ops && Object.entries(filter).every(([k, v]) => n.dataset[k] === v));
  return { box, buttons, all: () => flat };
}
