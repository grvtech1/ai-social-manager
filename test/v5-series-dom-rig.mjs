// Test helper (not a test): small stand-in elements for the Series list card. A slot ("box") that is given the frame of series.view.js builds its three regions;
// each region builds buttons, boxes, selects and the question's controls from the markup written into it, drops focus when the element that had it is replaced
// (as a browser does), and counts how often it was written. The elements are kept while their region is not written again, so a test can see that typing never
// replaced the box being typed in. No real DOM, no layout, no real focus.
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}(?:="([^"]*)")?(?=\\s|>|/|$)`));
  return m ? (m[1] ?? '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : undefined;
};
const has = (tag, name) => new RegExp(`\\s${name}(?=\\s|>|=|/|$)`).test(tag);

export function seriesDom(doc) {
  let regions = [];
  let card = null;

  const make = (tag, kind) => {
    const node = {
      kind, tag, value: attr(tag, 'value') ?? '', checked: has(tag, 'checked'), focused: 0, scrolled: 0, region: null,
      dataset: Object.fromEntries([
        ['ser', attr(tag, 'data-ser')], ['uid', attr(tag, 'data-uid')], ['fid', attr(tag, 'data-fid')], ['field', attr(tag, 'data-field')],
        ...(has(tag, 'data-ser-in') ? [['serIn', '']] : []),
      ].filter(([, v]) => v !== undefined)),
      closest(sel) {
        if (sel === '[data-ser]') return node.dataset.ser === undefined ? null : node;
        if (sel === '[data-ser-in]') return node.dataset.serIn === undefined ? null : node;
        return null;
      },
      focus() { node.focused += 1; doc.activeElement = node; },
      scrollIntoView() { node.scrolled += 1; },
    };
    return node;
  };

  const parse = (markup) => {
    const nodes = [];
    for (const m of String(markup).matchAll(/<(button|input|select|textarea)\b([^>]*)>/g)) nodes.push(make(` ${m[2]}`, m[1]));
    return nodes;
  };

  const makeRegion = (name) => ({
    dataset: { region: name }, html: '', nodes: [], writes: 0,
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      if (this.nodes.includes(doc.activeElement)) doc.activeElement = doc.body; // the element that had focus is gone: the browser puts focus on the page
      this.html = value;
      this.writes += 1;
      this.nodes = parse(value);
      for (const n of this.nodes) n.region = this;
    },
  });

  const makeBox = () => ({
    html: '', frames: 0,
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      if (card === doc.activeElement) doc.activeElement = doc.body;
      this.html = value;
      this.frames += 1;
      regions = [...String(value).matchAll(/data-region="([\w-]+)"/g)].map((m) => makeRegion(m[1]));
      card = /id="ser-card"/.test(value) ? make(' id="ser-card" tabindex="-1"', 'section') : null;
    },
    contains: (n) => n === card || regions.some((r) => r.nodes.includes(n)),
    querySelector(sel) { return sel === '#ser-card' ? card : null; },
    querySelectorAll(sel) {
      const nodes = regions.flatMap((r) => r.nodes);
      if (sel === '[data-region]') return regions;
      if (sel === '[data-fid]') return nodes.filter((n) => n.dataset.fid);
      if (sel === '[data-ser-in]') return nodes.filter((n) => n.dataset.serIn !== undefined);
      return [];
    },
  });

  const nodes = () => regions.flatMap((r) => r.nodes);
  return {
    makeBox, nodes,
    card: () => card,
    byFid: (fid) => nodes().find((n) => n.dataset.fid === fid) ?? null,
    byAct: (act) => nodes().filter((n) => n.dataset.ser === act),
    field: (index, field, draft) => nodes().find((n) => n.dataset.uid === draft[index].uid && n.dataset.field === field) ?? null,
    region: (name) => regions.find((r) => r.dataset.region === name),
    html: () => regions.map((r) => r.html).join('\n'),
  };
}
