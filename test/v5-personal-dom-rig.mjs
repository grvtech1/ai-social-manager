// Test helper (not a test): small stand-in elements for the Personalization group. A slot ("box") that is given the frame of personal.view.js builds its cards,
// its regions and its fields from the markup; each region builds buttons and the sample's sound element from the markup written into it, drops focus when the
// element that had it is replaced (as a browser does), and counts how often it was written. No real DOM, no layout, no real focus, no real file box.
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

export function personalDom(doc) {
  let regions = [];
  let cards = [];
  let frameNodes = []; // the file, words and consent boxes of the frame: written once, never replaced

  const make = (props) => {
    const node = {
      focused: 0, scrolled: 0, played: 0, paused: 0, ...props,
      closest(sel) {
        if (sel === '[data-per]') return node.dataset.per ? node : null;
        if (sel === '.per-card') return node.section ?? null;
        return null;
      },
      focus() { node.focused += 1; doc.activeElement = node; },
      scrollIntoView() { node.scrolled += 1; },
      play() { node.played += 1; return Promise.resolve(); },
      pause() { node.paused += 1; },
    };
    return node;
  };

  const parseRegion = (markup, section) => {
    const nodes = [];
    for (const m of String(markup).matchAll(/<button[^>]*>/g)) nodes.push(make({ tag: m[0], section, dataset: { per: attr(m[0], 'data-per'), fid: attr(m[0], 'data-fid') } }));
    for (const m of String(markup).matchAll(/<audio[^>]*data-per-audio[^>]*>/g)) nodes.push(make({ tag: m[0], section, dataset: { perAudio: '' } }));
    return nodes;
  };
  const parseFrame = (markup, section) => {
    const nodes = [];
    for (const m of String(markup).matchAll(/<(?:input|textarea)[^>]*data-per-input="(\w+)"[^>]*>/g)) {
      const node = make({ tag: m[0], section, dataset: { perInput: m[1], fid: attr(m[0], 'data-fid') }, checked: /\schecked[\s>=]/.test(m[0]), files: [], text: '' });
      Object.defineProperty(node, 'value', { get: () => node.text, set(v) { node.text = String(v); if (m[1] === 'file' && node.text === '') node.files = []; } });
      nodes.push(node);
    }
    return nodes;
  };

  const makeRegion = (name, section) => ({
    dataset: { region: name }, html: '', nodes: [], writes: 0,
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      if (this.nodes.includes(doc.activeElement)) doc.activeElement = doc.body; // the element that had focus is gone: the browser puts focus on the page
      this.html = value;
      this.writes += 1;
      this.nodes = parseRegion(value, section);
    },
  });

  const makeBox = () => ({
    html: '', frames: 0,
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      this.html = value;
      this.frames += 1;
      regions = [];
      cards = [];
      frameNodes = [];
      for (const sec of String(value).matchAll(/<section[^>]*id="(per-[\w-]+)"[^>]*>(.*?)<\/section>/gs)) {
        const node = make({ dataset: {}, id: sec[1] });
        node.section = node;
        cards.push(node);
        for (const reg of sec[2].matchAll(/data-region="([\w-]+)"/g)) regions.push(makeRegion(reg[1], node));
        frameNodes.push(...parseFrame(sec[2], node));
      }
      if (/data-region="top"/.test(value)) regions.unshift(makeRegion('top', null));
    },
    contains: (n) => regions.some((r) => r.nodes.includes(n)) || cards.includes(n) || frameNodes.includes(n),
    querySelector(sel) { return sel === '[data-per-audio]' ? regions.flatMap((r) => r.nodes).find((n) => n.dataset.perAudio !== undefined) ?? null : null; },
    querySelectorAll(sel) {
      if (sel === '[data-region]') return regions;
      if (sel === '.per-card') return cards;
      const nodes = [...frameNodes, ...regions.flatMap((r) => r.nodes)];
      if (sel === '[data-fid]') return nodes.filter((n) => n.dataset.fid);
      if (sel === '[data-per-input]') return frameNodes;
      return [];
    },
  });

  const nodes = () => [...frameNodes, ...regions.flatMap((r) => r.nodes)];
  return {
    makeBox, nodes,
    byFid: (fid) => nodes().find((n) => n.dataset.fid === fid) ?? null,
    byPer: (per) => nodes().find((n) => n.dataset.per === per) ?? null,
    region: (name) => regions.find((r) => r.dataset.region === name),
    card: (id) => cards.find((c) => c.id === id) ?? null,
    html: () => regions.map((r) => r.html).join('\n'),
  };
}

/** A stand-in chosen file: only what the page reads (its name, size, time and first bytes). */
export function fakeFile({ name = 'chosen.wav', size = 4000, bytes = new Uint8Array(16), lastModified = 1 } = {}) {
  return { name, size, lastModified, slice: (from, to) => ({ arrayBuffer: async () => bytes.slice(from, to).buffer }) };
}
