// RSS 2.0 / Atom / RDF parsing into a flat item list.
import { XMLParser } from 'fast-xml-parser';
import { htmlToText, isHttpUrl } from '../core/util.js';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: true,
  htmlEntities: true,
  trimValues: true,
});

const asArray = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const textOf = (v) => (v && typeof v === 'object' ? v['#text'] ?? v['@_href'] ?? '' : v ?? '');

function atomLink(entry) {
  const links = asArray(entry.link);
  const alt = links.find((l) => typeof l === 'object' && (!l['@_rel'] || l['@_rel'] === 'alternate')) ?? links[0];
  return typeof alt === 'string' ? alt : alt?.['@_href'] ?? '';
}

function toIso(value) {
  if (!value) return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function parseFeed(xml) {
  let doc;
  try {
    doc = parser.parse(xml);
  } catch (err) {
    throw new Error(`Feed is not valid XML: ${err.message}`);
  }
  let raw = [];
  if (doc.rss?.channel) {
    raw = asArray(doc.rss.channel.item).map((i) => ({
      title: textOf(i.title),
      link: textOf(i.link) || textOf(i.guid),
      published: i.pubDate ?? i['dc:date'],
      summary: textOf(i['content:encoded']) || textOf(i.description),
    }));
  } else if (doc.feed) {
    raw = asArray(doc.feed.entry).map((e) => ({
      title: textOf(e.title),
      link: atomLink(e),
      published: e.published ?? e.updated,
      summary: textOf(e.summary) || textOf(e.content),
    }));
  } else if (doc['rdf:RDF']) {
    raw = asArray(doc['rdf:RDF'].item).map((i) => ({
      title: textOf(i.title),
      link: textOf(i.link),
      published: i['dc:date'],
      summary: textOf(i.description),
    }));
  } else {
    throw new Error('Unrecognised feed format (expected RSS, Atom or RDF)');
  }
  return raw
    .map((r) => ({
      title: htmlToText(r.title, 300),
      link: String(r.link ?? '').trim(),
      publishedAt: toIso(r.published),
      summary: htmlToText(r.summary, 1500),
    }))
    .filter((r) => r.title && isHttpUrl(r.link));
}
