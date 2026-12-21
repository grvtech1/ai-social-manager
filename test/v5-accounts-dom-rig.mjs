// Test helper (not a test): small stand-in elements for the Accounts group. A slot ("box") that is given the frame of accounts.view.js builds its
// regions and sections from the markup; each region builds buttons, fields and the pairing-code heading from the markup written into it, drops focus
// when the element that had it is replaced (as a browser does), and counts how often it was written. No real DOM, no layout, no real focus.
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

export function accountsDom(doc) {
  let regions = [];
  let sectionNodes = [];
  let frameNodes = []; // elements of the frame itself (the key fields), which are written once and never replaced
  let rowNodes = [];

  const make = (props) => {
    const node = {
      value: '', focused: 0, scrolled: 0, ...props,
      closest(sel) { if (sel === '[data-acc]') return node.dataset.acc ? node : null; return sel === '.acc-card' ? node.section ?? null : null; },
      focus() { node.focused += 1; doc.activeElement = node; },
      scrollIntoView() { node.scrolled += 1; },
    };
    return node;
  };

  const parse = (markup, section) => {
    const nodes = [];
    for (const m of String(markup).matchAll(/<button[^>]*>/g)) nodes.push(make({ tag: m[0], section, dataset: { acc: attr(m[0], 'data-acc'), fid: attr(m[0], 'data-fid'), platform: attr(m[0], 'data-platform'), device: attr(m[0], 'data-device'), name: attr(m[0], 'data-name') } }));
    for (const m of String(markup).matchAll(/<(?:input|select)[^>]*data-acc-input="(\w+)"[^>]*>/g)) nodes.push(make({ tag: m[0], section, dataset: { accInput: m[1], fid: attr(m[0], 'data-fid') } }));
    for (const m of String(markup).matchAll(/<h4[^>]*data-fid="([^"]+)"[^>]*>/g)) nodes.push(make({ tag: m[0], section, dataset: { fid: m[1] } }));
    return nodes;
  };

  const makeRegion = (name, section) => ({
    dataset: { region: name }, html: '', nodes: [], writes: 0,
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      if (this.nodes.includes(doc.activeElement)) doc.activeElement = doc.body; // the element that had focus is gone: the browser puts focus on the page
      this.html = value;
      this.writes += 1;
      this.nodes = parse(value, section);
    },
  });

  const makeBox = () => ({
    html: '', frames: 0,
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      this.html = value;
      this.frames += 1;
      regions = [];
      sectionNodes = [];
      frameNodes = [];
      rowNodes = [];
      for (const sec of String(value).matchAll(/<section[^>]*id="(acc-[\w-]+)"[^>]*>(.*?)<\/section>/g)) {
        const node = make({ dataset: {}, id: sec[1] });
        node.section = node;
        sectionNodes.push(node);
        for (const reg of sec[2].matchAll(/data-region="([\w-]+)"/g)) regions.push(makeRegion(reg[1], node));
        frameNodes.push(...parse(sec[2], node));
        for (const row of sec[2].matchAll(/<li class="key-row" id="([\w-]+)"/g)) rowNodes.push(make({ dataset: {}, id: row[1], section: node }));
      }
      if (/data-region="top"/.test(value)) regions.unshift(makeRegion('top', null));
    },
    contains: (n) => regions.some((r) => r.nodes.includes(n)) || sectionNodes.includes(n) || frameNodes.includes(n) || rowNodes.includes(n),
    querySelectorAll(sel) {
      if (sel === '[data-region]') return regions;
      if (sel === '.acc-card') return sectionNodes;
      if (sel === '.key-row') return rowNodes;
      const nodes = [...frameNodes, ...regions.flatMap((r) => r.nodes)];
      if (sel === '[data-fid]') return nodes.filter((n) => n.dataset.fid);
      if (sel === '[data-acc-input]') return nodes.filter((n) => n.dataset.accInput);
      return [];
    },
  });

  const nodes = () => [...frameNodes, ...regions.flatMap((r) => r.nodes)];
  return {
    makeBox, nodes,
    byFid: (fid) => nodes().find((n) => n.dataset.fid === fid) ?? null,
    byAct: (act) => nodes().find((n) => n.dataset.acc === act) ?? null,
    region: (name) => regions.find((r) => r.dataset.region === name),
    html: () => regions.map((r) => r.html).join('\n'),
  };
}
