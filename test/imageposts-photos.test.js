// Tests for src/imageposts/photos.js — Wikimedia Commons photo search, pick, and download.
// All network calls go through injected fetchImpl; no real HTTP is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import {
  allowedLicense,
  plainArtist,
  creditLine,
  searchCommonsPhotos,
  commonsPhoto,
  downloadPhoto,
  withLocalThumbs,
  addCommonsPhoto,
  PHOTO_USER_AGENT,
} from '../src/imageposts/photos.js';

// ── minimal binary fixtures ──────────────────────────────────────────────────

// 16+ bytes with JPEG magic (0xff 0xd8 0xff) so sniffMedia returns 'jpeg'
const FAKE_JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
  Buffer.alloc(100, 0xaa),
]);
// 16+ bytes with PNG magic
const FAKE_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 0xbb),
]);
// A valid search-result page that passes all filters
const goodPage = (index = 1, overrides = {}) => ({
  index,
  title: 'File:Tesla_Roadster.jpg',
  imageinfo: [{
    url: 'https://upload.wikimedia.org/wikipedia/commons/tesla.jpg',
    thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/tesla.jpg/330px-tesla.jpg',
    thumbwidth: 330,
    width: 2048,
    height: 1536,
    mime: 'image/jpeg',
    descriptionurl: 'https://commons.wikimedia.org/wiki/File:Tesla_Roadster.jpg',
    extmetadata: {
      LicenseShortName: { value: 'CC BY-SA 4.0' },
      Artist: { value: 'Smnt' },
      Credit: { value: '<span class="int-own-work" lang="en">Own work</span>' },
      AttributionRequired: { value: 'true' },
      NonFree: { value: '' },
      Restrictions: { value: '' },
      LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0/' },
      ImageDescription: { value: 'Tesla Roadster at an event' },
    },
    ...overrides,
  }],
});

const searchJson = (pages) => JSON.stringify({ query: { pages } });

const fakeSearch = (pages, status = 200) => () =>
  Promise.resolve(new Response(searchJson(pages), { status, headers: { 'content-type': 'application/json' } }));

const fakeDownload = (buf = FAKE_JPEG, contentType = 'image/jpeg') => () =>
  Promise.resolve(new Response(buf, {
    status: 200,
    headers: { 'content-type': contentType, 'content-length': String(buf.length) },
  }));

// ── allowedLicense ────────────────────────────────────────────────────────────

test('allowedLicense: CC BY-SA 4.0 is allowed', () => assert.equal(allowedLicense('CC BY-SA 4.0'), true));
test('allowedLicense: CC BY 2.0 is allowed', () => assert.equal(allowedLicense('CC BY 2.0'), true));
test('allowedLicense: CC0 is allowed', () => assert.equal(allowedLicense('CC0'), true));
test('allowedLicense: Public domain is allowed', () => assert.equal(allowedLicense('Public domain'), true));
test('allowedLicense: PD-US is allowed', () => assert.equal(allowedLicense('PD-US'), true));
test('allowedLicense: CC BY-SA 3.0 de is allowed', () => assert.equal(allowedLicense('CC BY-SA 3.0 de'), true));
test('allowedLicense: case-insensitive', () => assert.equal(allowedLicense('cc by 4.0'), true));
test('allowedLicense: CC BY-NC 2.0 is refused', () => assert.equal(allowedLicense('CC BY-NC 2.0'), false));
test('allowedLicense: CC BY-ND 4.0 is refused', () => assert.equal(allowedLicense('CC BY-ND 4.0'), false));
test('allowedLicense: GFDL 1.2 is refused', () => assert.equal(allowedLicense('GFDL 1.2'), false));
test('allowedLicense: Fair use is refused', () => assert.equal(allowedLicense('Fair use'), false));
test('allowedLicense: empty string is refused', () => assert.equal(allowedLicense(''), false));
test('allowedLicense: nonFree:true refuses even CC BY-SA 4.0', () =>
  assert.equal(allowedLicense('CC BY-SA 4.0', { nonFree: true }), false));

// ── plainArtist ───────────────────────────────────────────────────────────────

test('plainArtist: extracts "Smnt" from link HTML', () => {
  const html = '<a href="//commons.wikimedia.org/w/index.php?title=User:Smnt&action=edit&redlink=1" class="new" title="User:Smnt (page does not exist)">Smnt</a>';
  assert.equal(plainArtist(html), 'Smnt');
});

test('plainArtist: extracts "Ralf Roletschek" from bdi/span HTML', () => {
  const html = '<bdi><a href="https://www.wikidata.org/wiki/Q15080600" class="extiw" title="wikidata:Q15080600"><span title="German bicycle photographer">Ralf Roletschek</span></a></bdi>';
  assert.equal(plainArtist(html), 'Ralf Roletschek');
});

test('plainArtist: decodes &amp; entity', () => {
  assert.equal(plainArtist('Gaurav &amp; Co'), 'Gaurav & Co');
});

test('plainArtist: decodes numeric entity &#233;', () => {
  const result = plainArtist('Andr&#233;');
  assert.equal(result, 'André');
});

test('plainArtist: bare HTTPS URL returns empty string', () => {
  assert.equal(plainArtist('https://example.com/photo'), '');
});

test('plainArtist: empty input returns empty string', () => {
  assert.equal(plainArtist(''), '');
});

test('plainArtist: truncates to at most 60 chars', () => {
  const long = 'A'.repeat(80);
  const result = plainArtist(long);
  assert.ok(result.length <= 60);
});

// ── creditLine ────────────────────────────────────────────────────────────────

test('creditLine: standard format with artist and licence', () => {
  const line = creditLine({ artist: 'Smnt', license: 'CC BY-SA 4.0' });
  assert.equal(line, 'Photo: Smnt, CC BY-SA 4.0 · Wikimedia Commons');
  assert.ok(line.length <= 90);
});

test('creditLine: no artist uses Wikimedia Commons fallback', () => {
  const line = creditLine({ artist: '', license: 'CC0' });
  assert.equal(line, 'Photo: Wikimedia Commons, CC0');
});

test('creditLine: long artist is shortened to fit 90 chars', () => {
  const longArtist = 'A'.repeat(80);
  const line = creditLine({ artist: longArtist, license: 'CC BY-SA 4.0' });
  assert.ok(line.length <= 90, `Got ${line.length}: ${line}`);
  assert.ok(line.includes('CC BY-SA 4.0 · Wikimedia Commons'), 'licence part must be intact');
  assert.ok(line.includes('…'), 'artist must be shortened with ellipsis');
});

test('creditLine: result never contains a URL', () => {
  const line = creditLine({ artist: 'Alice', license: 'CC BY 2.0' });
  assert.ok(!/https?:\/\//.test(line));
});

// ── searchCommonsPhotos ───────────────────────────────────────────────────────

test('searchCommonsPhotos: throws invalid for empty query', async () => {
  await assert.rejects(
    () => searchCommonsPhotos({ query: '', fetchImpl: fakeSearch([]) }),
    (e) => e.code === 'validation_failed'
  );
});

test('searchCommonsPhotos: throws invalid for single-char query', async () => {
  await assert.rejects(
    () => searchCommonsPhotos({ query: 'a', fetchImpl: fakeSearch([]) }),
    (e) => e.code === 'validation_failed'
  );
});

test('searchCommonsPhotos: URL contains required Commons API parameters', async () => {
  let capturedUrl = '';
  let capturedHeaders = {};
  const fakeFetch = (url, opts) => {
    capturedUrl = url;
    capturedHeaders = opts?.headers ?? {};
    return Promise.resolve(new Response(searchJson([]), { status: 200 }));
  };

  await searchCommonsPhotos({ query: 'Tesla Roadster', fetchImpl: fakeFetch });

  assert.ok(capturedUrl.includes('generator=search'), 'generator=search missing');
  assert.ok(capturedUrl.includes('gsrnamespace=6'), 'gsrnamespace=6 missing');
  assert.ok(capturedUrl.includes('filetype%3Abitmap') || capturedUrl.includes('filetype:bitmap'), 'filetype:bitmap missing');
  assert.ok(capturedUrl.includes('formatversion=2'), 'formatversion=2 missing');
  assert.ok(capturedUrl.includes('iiurlwidth='), 'iiurlwidth missing');
  assert.equal(capturedHeaders['User-Agent'], PHOTO_USER_AGENT, 'User-Agent header required');
});

test('searchCommonsPhotos: returns results sorted by index, capped at limit', async () => {
  const pages = [
    goodPage(3, []),
    { ...goodPage(1, []), title: 'File:Best.jpg' },
    { ...goodPage(2, []), title: 'File:Second.jpg' },
  ];
  // fix structure — goodPage(index, overrides) puts overrides on imageinfo[0], not on page
  const pages2 = [
    { ...goodPage(), index: 3, title: 'File:Third.jpg' },
    { ...goodPage(), index: 1, title: 'File:Best.jpg' },
    { ...goodPage(), index: 2, title: 'File:Second.jpg' },
  ];

  const results = await searchCommonsPhotos({ query: 'Tesla', limit: 2, fetchImpl: fakeSearch(pages2) });
  assert.equal(results.length, 2);
  assert.equal(results[0].title, 'File:Best.jpg');
  assert.equal(results[1].title, 'File:Second.jpg');
});

test('searchCommonsPhotos: filters out GIF/SVG mime types', async () => {
  const gifPage = { ...goodPage(), imageinfo: [{ ...goodPage().imageinfo[0], mime: 'image/gif' }] };
  const results = await searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch([gifPage]) });
  assert.equal(results.length, 0);
});

test('searchCommonsPhotos: filters out images smaller than 1080px on long side', async () => {
  const smallPage = { ...goodPage(), imageinfo: [{ ...goodPage().imageinfo[0], width: 800, height: 600 }] };
  const results = await searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch([smallPage]) });
  assert.equal(results.length, 0);
});

test('searchCommonsPhotos: filters out NC licence', async () => {
  const ncPage = {
    ...goodPage(),
    imageinfo: [{
      ...goodPage().imageinfo[0],
      extmetadata: {
        ...goodPage().imageinfo[0].extmetadata,
        LicenseShortName: { value: 'CC BY-NC 2.0' },
      },
    }],
  };
  const results = await searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch([ncPage]) });
  assert.equal(results.length, 0);
});

test('searchCommonsPhotos: filters out files with no usable author', async () => {
  const noAuthorPage = {
    ...goodPage(),
    imageinfo: [{
      ...goodPage().imageinfo[0],
      extmetadata: {
        ...goodPage().imageinfo[0].extmetadata,
        Artist: { value: '' },
        Credit: { value: '<span class="int-own-work">Own work</span>' },
      },
    }],
  };
  const results = await searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch([noAuthorPage]) });
  assert.equal(results.length, 0);
});

test('searchCommonsPhotos: NonFree:true is refused', async () => {
  const nfPage = {
    ...goodPage(),
    imageinfo: [{
      ...goodPage().imageinfo[0],
      extmetadata: {
        ...goodPage().imageinfo[0].extmetadata,
        NonFree: { value: 'true' },
      },
    }],
  };
  const results = await searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch([nfPage]) });
  assert.equal(results.length, 0);
});

test('searchCommonsPhotos: HTTP 503 throws retryable IntegrationError', async () => {
  await assert.rejects(
    () => searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch([], 503) }),
    (e) => e.name === 'IntegrationError' && e.retryable === true
  );
});

test('searchCommonsPhotos: passing result has expected shape', async () => {
  const [r] = await searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch([goodPage()]) });
  assert.ok(r, 'Expected one result');
  assert.equal(r.title, 'File:Tesla_Roadster.jpg');
  assert.ok(r.thumbUrl.startsWith('https://'));
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(r.license, 'CC BY-SA 4.0');
  assert.equal(r.artist, 'Smnt');
  assert.ok(r.credit.includes('Smnt'));
  assert.ok(r.credit.length <= 90);
});

// ── commonsPhoto ──────────────────────────────────────────────────────────────

test('commonsPhoto: bad title throws invalid before fetching', async () => {
  let fetched = false;
  const fakeFetch = () => { fetched = true; return Promise.resolve(new Response('{}', { status: 200 })); };
  await assert.rejects(
    () => commonsPhoto({ title: 'not-a-file.gif', fetchImpl: fakeFetch }),
    (e) => e.code === 'validation_failed'
  );
  assert.equal(fetched, false, 'fetch must not be called for bad title');
});

test('commonsPhoto: missing page returns null', async () => {
  const missingJson = JSON.stringify({ query: { pages: [{ missing: true, title: 'File:Gone.jpg' }] } });
  const fakeFetch = () => Promise.resolve(new Response(missingJson, { status: 200 }));
  const result = await commonsPhoto({ title: 'File:Gone.jpg', fetchImpl: fakeFetch });
  assert.equal(result, null);
});

test('commonsPhoto: imageUrl uses original url when original is smaller than requested width', async () => {
  const smallOriginalJson = JSON.stringify({
    query: {
      pages: [{
        title: 'File:Small.jpg',
        imageinfo: [{
          url: 'https://upload.wikimedia.org/original.jpg',
          thumburl: 'https://upload.wikimedia.org/thumb/small.jpg/1920px-small.jpg',
          thumbwidth: 1920,
          width: 800,   // original is only 800px wide — smaller than requested 1920
          height: 1200, // long side >= 1080 so it passes the size filter
          mime: 'image/jpeg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Small.jpg',
          extmetadata: {
            LicenseShortName: { value: 'CC BY 4.0' },
            Artist: { value: 'TestUser' },
            Credit: { value: 'Own work' },
            NonFree: { value: '' },
            Restrictions: { value: '' },
            LicenseUrl: { value: '' },
            ImageDescription: { value: '' },
          },
        }],
      }],
    },
  });
  const fakeFetch = () => Promise.resolve(new Response(smallOriginalJson, { status: 200 }));
  const result = await commonsPhoto({ title: 'File:Small.jpg', width: 1920, fetchImpl: fakeFetch });
  assert.ok(result, 'Expected a result');
  assert.equal(result.imageUrl, 'https://upload.wikimedia.org/original.jpg', 'Should use original url when it is smaller');
});

test('commonsPhoto: imageUrl uses thumbUrl when original is larger than requested width', async () => {
  const largeOriginalJson = JSON.stringify({
    query: {
      pages: [{
        title: 'File:Big.jpg',
        imageinfo: [{
          url: 'https://upload.wikimedia.org/big.jpg',
          thumburl: 'https://upload.wikimedia.org/thumb/big.jpg/1920px-big.jpg',
          thumbwidth: 1920,
          width: 4000,
          height: 3000,
          mime: 'image/jpeg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Big.jpg',
          extmetadata: {
            LicenseShortName: { value: 'CC BY 4.0' },
            Artist: { value: 'TestUser' },
            Credit: { value: 'Own work' },
            NonFree: { value: '' },
            Restrictions: { value: '' },
            LicenseUrl: { value: '' },
            ImageDescription: { value: '' },
          },
        }],
      }],
    },
  });
  const fakeFetch = () => Promise.resolve(new Response(largeOriginalJson, { status: 200 }));
  const result = await commonsPhoto({ title: 'File:Big.jpg', width: 1920, fetchImpl: fakeFetch });
  assert.ok(result, 'Expected a result');
  assert.equal(result.imageUrl, 'https://upload.wikimedia.org/thumb/big.jpg/1920px-big.jpg');
});

// ── downloadPhoto ─────────────────────────────────────────────────────────────

function tempDest() {
  ensureDataDirs();
  return path.join(paths.uploads, `dl-test-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
}

test('downloadPhoto: refuses http:// URL', async () => {
  const dest = tempDest();
  await assert.rejects(
    () => downloadPhoto({ url: 'http://upload.wikimedia.org/photo.jpg', dest, fetchImpl: fakeDownload() }),
    (e) => e.name === 'IntegrationError' && /Refusing/.test(e.message)
  );
});

test('downloadPhoto: refuses a redirect to a disallowed host', async () => {
  let calls = 0;
  const fakeFetch = () => {
    calls += 1;
    if (calls === 1) {
      // First call: redirect to evil host
      return Promise.resolve(new Response('', {
        status: 302,
        headers: { location: 'https://evil.example/photo.jpg' },
      }));
    }
    return Promise.resolve(new Response(FAKE_JPEG, { status: 200 }));
  };
  const dest = tempDest();
  await assert.rejects(
    () => downloadPhoto({ url: 'https://upload.wikimedia.org/photo.jpg', dest, fetchImpl: fakeFetch }),
    (e) => e.name === 'IntegrationError' && /Refusing/.test(e.message)
  );
});

test('downloadPhoto: follows a same-host redirect and saves the file', async () => {
  let calls = 0;
  const fakeFetch = () => {
    calls += 1;
    if (calls === 1) {
      return Promise.resolve(new Response('', {
        status: 302,
        headers: { location: 'https://upload.wikimedia.org/photo-final.jpg' },
      }));
    }
    return Promise.resolve(new Response(FAKE_JPEG, {
      status: 200,
      headers: { 'content-type': 'image/jpeg', 'content-length': String(FAKE_JPEG.length) },
    }));
  };
  const dest = tempDest();
  try {
    const result = await downloadPhoto({ url: 'https://upload.wikimedia.org/photo.jpg', dest, fetchImpl: fakeFetch });
    assert.equal(result.file, dest);
    assert.equal(result.type, 'jpeg');
    assert.ok(fs.existsSync(dest));
  } finally {
    fs.rmSync(dest, { force: true });
  }
});

test('downloadPhoto: refuses content-length above maxBytes', async () => {
  const bigFetch = () => Promise.resolve(new Response(FAKE_JPEG, {
    status: 200,
    headers: { 'content-type': 'image/jpeg', 'content-length': String(20_000_000) },
  }));
  const dest = tempDest();
  await assert.rejects(
    () => downloadPhoto({ url: 'https://upload.wikimedia.org/photo.jpg', dest, maxBytes: 15_000_000, fetchImpl: bigFetch }),
    (e) => e.name === 'IntegrationError' && /larger than/.test(e.message)
  );
});

test('downloadPhoto: refuses a stream exceeding maxBytes byte-by-byte', async () => {
  // No content-length, but streaming body is over cap
  const bigBuf = Buffer.alloc(200);
  bigBuf[0] = 0xff; bigBuf[1] = 0xd8; bigBuf[2] = 0xff;
  const bigFetch = () => Promise.resolve(new Response(bigBuf, {
    status: 200,
    headers: { 'content-type': 'image/jpeg' }, // no content-length
  }));
  const dest = tempDest();
  await assert.rejects(
    () => downloadPhoto({ url: 'https://upload.wikimedia.org/photo.jpg', dest, maxBytes: 50, fetchImpl: bigFetch }),
    (e) => e.name === 'IntegrationError'
  );
});

test('downloadPhoto: refuses a non-image body and leaves no .part file', async () => {
  const pdfFetch = () => Promise.resolve(new Response(Buffer.alloc(100, 0x25), { // 0x25 = '%', not image magic
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-length': '100' },
  }));
  const dest = tempDest();
  await assert.rejects(
    () => downloadPhoto({ url: 'https://upload.wikimedia.org/photo.jpg', dest, fetchImpl: pdfFetch }),
    (e) => e.name === 'IntegrationError'
  );
  // No .part files left behind
  const dir = path.dirname(dest);
  const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.part'));
  assert.equal(leftovers.length, 0, 'no .part files should remain');
});

test('downloadPhoto: renames to dest on success, returns correct type and bytes', async () => {
  const dest = tempDest();
  try {
    const result = await downloadPhoto({
      url: 'https://upload.wikimedia.org/photo.jpg',
      dest,
      fetchImpl: fakeDownload(FAKE_JPEG),
    });
    assert.equal(result.file, dest);
    assert.equal(result.type, 'jpeg');
    assert.equal(result.bytes, FAKE_JPEG.length);
    assert.ok(fs.existsSync(dest));
  } finally {
    fs.rmSync(dest, { force: true });
  }
});

// ── withLocalThumbs ───────────────────────────────────────────────────────────

test('withLocalThumbs: adds thumbFile path to each result', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-thumb-'));
  try {
    const results = [goodPage()].map((p) => {
      const info = p.imageinfo[0];
      return {
        title: p.title, thumbUrl: info.thumburl, page: info.descriptionurl,
        width: info.width, height: info.height, mime: info.mime,
        license: 'CC BY-SA 4.0', licenseUrl: '', artist: 'Smnt',
        credit: 'Photo: Smnt, CC BY-SA 4.0 · Wikimedia Commons',
        description: '', restrictions: '',
      };
    });
    const withThumbs = await withLocalThumbs(results, { dir, fetchImpl: fakeDownload(FAKE_JPEG) });
    assert.equal(withThumbs.length, 1);
    assert.ok(withThumbs[0].thumbFile, 'thumbFile should be set');
    assert.ok(fs.existsSync(withThumbs[0].thumbFile));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('withLocalThumbs: reuses cached file, does not re-fetch', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-thumb-'));
  try {
    let fetchCount = 0;
    const countingFetch = () => { fetchCount += 1; return fakeDownload(FAKE_JPEG)(); };
    const r = {
      title: 'File:Tesla_Roadster.jpg',
      thumbUrl: 'https://upload.wikimedia.org/thumb/tesla.jpg/330px-tesla.jpg',
      page: 'https://commons.wikimedia.org/wiki/File:Tesla_Roadster.jpg',
      width: 2048, height: 1536, mime: 'image/jpeg',
      license: 'CC BY-SA 4.0', licenseUrl: '', artist: 'Smnt',
      credit: '', description: '', restrictions: '',
    };
    await withLocalThumbs([r], { dir, fetchImpl: countingFetch });
    await withLocalThumbs([r], { dir, fetchImpl: countingFetch });
    assert.equal(fetchCount, 1, 'second call must reuse the cached file');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('withLocalThumbs: one failing thumb gives thumbFile null; others still work', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-thumb-'));
  try {
    const goodResult = {
      title: 'File:Good.jpg',
      thumbUrl: 'https://upload.wikimedia.org/good.jpg',
      page: 'https://commons.wikimedia.org/wiki/File:Good.jpg',
      width: 2048, height: 1536, mime: 'image/jpeg',
      license: 'CC BY-SA 4.0', licenseUrl: '', artist: 'Smnt',
      credit: '', description: '', restrictions: '',
    };
    const badResult = {
      title: 'File:Bad.jpg',
      thumbUrl: 'https://upload.wikimedia.org/bad.jpg',
      page: 'https://commons.wikimedia.org/wiki/File:Bad.jpg',
      width: 2048, height: 1536, mime: 'image/jpeg',
      license: 'CC BY-SA 4.0', licenseUrl: '', artist: 'Smnt',
      credit: '', description: '', restrictions: '',
    };
    const selectiveFetch = (url) => {
      if (url.includes('bad.jpg')) return Promise.reject(new Error('Network error'));
      return fakeDownload(FAKE_JPEG)();
    };
    const withThumbs = await withLocalThumbs([goodResult, badResult], { dir, fetchImpl: selectiveFetch });
    assert.equal(withThumbs.length, 2);
    assert.ok(withThumbs[0].thumbFile !== null, 'good result should have thumbFile');
    assert.equal(withThumbs[1].thumbFile, null, 'bad result should have thumbFile null');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('withLocalThumbs: prunes directory to keep newest N files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-thumb-'));
  try {
    // Pre-populate with 5 old copies (named as the cache names them)
    for (let i = 0; i < 5; i++) {
      fs.writeFileSync(path.join(dir, `${String(i).repeat(64)}.jpg`), `x${i}`);
    }
    const r = {
      title: 'File:New.jpg',
      thumbUrl: 'https://upload.wikimedia.org/new.jpg',
      page: 'https://commons.wikimedia.org/wiki/File:New.jpg',
      width: 2048, height: 1536, mime: 'image/jpeg',
      license: 'CC BY-SA 4.0', licenseUrl: '', artist: 'Smnt',
      credit: '', description: '', restrictions: '',
    };
    // keep=3 means only 3 newest files survive
    await withLocalThumbs([r], { dir, fetchImpl: fakeDownload(FAKE_JPEG), keep: 3 });
    const remaining = fs.readdirSync(dir);
    assert.ok(remaining.length <= 3, `Expected ≤ 3 files, got ${remaining.length}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── addCommonsPhoto ───────────────────────────────────────────────────────────

function makeApiResponse(title = 'File:Tesla_Roadster.jpg') {
  return JSON.stringify({
    query: {
      pages: [{
        title,
        imageinfo: [{
          url: 'https://upload.wikimedia.org/wikipedia/commons/tesla.jpg',
          thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/tesla.jpg/1920px-tesla.jpg',
          thumbwidth: 1920,
          width: 4000,
          height: 3000,
          mime: 'image/jpeg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Tesla_Roadster.jpg',
          extmetadata: {
            LicenseShortName: { value: 'CC BY-SA 4.0' },
            Artist: { value: 'Smnt' },
            Credit: { value: 'Own work' },
            NonFree: { value: '' },
            Restrictions: { value: '' },
            LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0/' },
            ImageDescription: { value: 'Tesla Roadster' },
          },
        }],
      }],
    },
  });
}

test('addCommonsPhoto: inserts asset row and returns row with credit', async () => {
  const db = freshDb('photos-add');
  ensureDataDirs();
  const title = 'File:Tesla_Roadster.jpg';
  let downloadCalls = 0;
  const fakeFetch = (url) => {
    if (url.includes('api.php')) return Promise.resolve(new Response(makeApiResponse(title), { status: 200 }));
    downloadCalls += 1;
    return fakeDownload(FAKE_JPEG)();
  };
  const result = await addCommonsPhoto(db, { title, fetchImpl: fakeFetch });
  assert.ok(result.id, 'should have id');
  assert.equal(result.kind, 'image');
  assert.equal(result.origin, 'wikimedia');
  assert.equal(result.original_name, title);
  assert.equal(result.license, 'CC BY-SA 4.0');
  assert.ok(result.attribution.includes('Smnt'), 'attribution should contain artist');
  assert.ok(result.credit, 'should have credit');
  assert.equal(result.usage_rights, 'cc');
  assert.equal(result.voice_consent, 0);
  assert.equal(result.illustrative, 0);
  assert.equal(result.privacy_checked, 0);
  assert.ok(fs.existsSync(result.path));
  assert.equal(downloadCalls, 1);
});

test('addCommonsPhoto: second call with same title reuses existing asset, no second download', async () => {
  const db = freshDb('photos-reuse');
  ensureDataDirs();
  const title = 'File:Tesla_Roadster.jpg';
  let downloadCalls = 0;
  const fakeFetch = (url) => {
    if (url.includes('api.php')) return Promise.resolve(new Response(makeApiResponse(title), { status: 200 }));
    downloadCalls += 1;
    return fakeDownload(FAKE_JPEG)();
  };
  const first = await addCommonsPhoto(db, { title, fetchImpl: fakeFetch });
  const second = await addCommonsPhoto(db, { title, fetchImpl: fakeFetch });
  assert.equal(second.id, first.id, 'same asset row should be reused');
  assert.equal(downloadCalls, 1, 'binary downloaded only once');
});

test('addCommonsPhoto: refused licence throws conflict', async () => {
  const db = freshDb('photos-refused');
  ensureDataDirs();
  const title = 'File:FairUse.jpg';
  const badJson = JSON.stringify({
    query: {
      pages: [{
        title,
        imageinfo: [{
          url: 'https://upload.wikimedia.org/fairuse.jpg',
          thumburl: 'https://upload.wikimedia.org/thumb/fairuse.jpg/1920px-fairuse.jpg',
          thumbwidth: 1920,
          width: 2000,
          height: 1500,
          mime: 'image/jpeg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:FairUse.jpg',
          extmetadata: {
            LicenseShortName: { value: 'Fair use' },
            Artist: { value: 'Someone' },
            Credit: { value: 'Own work' },
            NonFree: { value: 'true' },
            Restrictions: { value: '' },
            LicenseUrl: { value: '' },
            ImageDescription: { value: '' },
          },
        }],
      }],
    },
  });
  const fakeFetch = () => Promise.resolve(new Response(badJson, { status: 200 }));
  await assert.rejects(
    () => addCommonsPhoto(db, { title, fetchImpl: fakeFetch }),
    (e) => e.code === 'conflict'
  );
});

// ── review fixes (17 Oct) ─────────────────────────────────────────────────────

test('creditLine leaves out an author\'s emoji and web address (a slide credit cannot carry them)', () => {
  assert.equal(creditLine({ artist: 'Jane \u{1F4F7} Doe (flickr.com/photos/jane)', license: 'CC BY 2.0' }), 'Photo: Jane Doe, CC BY 2.0 · Wikimedia Commons');
  assert.equal(creditLine({ artist: 'https://example.org/me', license: 'CC0' }), 'Photo: Wikimedia Commons, CC0');
});

test('downloadPhoto says who is asking (User-Agent) on every request to Wikimedia\'s file servers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-photos-ua-'));
  const seen = [];
  const fetchImpl = async (url, options = {}) => {
    seen.push(options.headers?.['User-Agent']);
    return seen.length === 1
      ? new Response(null, { status: 302, headers: { location: 'https://upload.wikimedia.org/wikipedia/commons/b.jpg' } })
      : new Response(FAKE_JPEG, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(FAKE_JPEG.length) } });
  };
  await downloadPhoto({ url: 'https://upload.wikimedia.org/wikipedia/commons/a.jpg', dest: path.join(dir, 'a.jpg'), fetchImpl });
  assert.deepEqual(seen, [PHOTO_USER_AGENT, PHOTO_USER_AGENT]);
});

test('withLocalThumbs names a copy by what its bytes are (metadata said JPEG, the file is a PNG) and reuses it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-photos-type-'));
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    return new Response(FAKE_PNG, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(FAKE_PNG.length) } });
  };
  const result = { title: 'File:X.jpg', thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/x/330px-x.jpg', mime: 'image/jpeg' };
  const [first] = await withLocalThumbs([result], { dir, fetchImpl });
  assert.match(first.thumbFile, /\.png$/);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).length, 0, 'no JPEG-named PNG left behind');
  const [again] = await withLocalThumbs([result], { dir, fetchImpl });
  assert.equal(again.thumbFile, first.thumbFile);
  assert.equal(fetches, 1, 'the copy is reused');
});

// ── security review fixes (17 Oct) ────────────────────────────────────────────

test('a download that cannot be written (a missing or locked folder, a full disk) fails cleanly and never crashes the app', async () => {
  const dest = path.join(os.tmpdir(), `asm-no-such-folder-${Date.now()}`, 'x.jpg');
  const slow = new ReadableStream({
    async pull(c) {
      await new Promise((r) => setTimeout(r, 20));
      c.enqueue(new Uint8Array(FAKE_JPEG));
      c.close();
    },
  });
  const fetchImpl = async () => new Response(slow, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  await assert.rejects(downloadPhoto({ url: 'https://upload.wikimedia.org/a.jpg', dest, fetchImpl }), (e) => e.code === 'ENOENT');
});

test('licence names are matched exactly and against their licence link (a page anyone can edit cannot slip words in)', () => {
  for (const s of ['cc0 but NonCommercial only', 'CC0 follow @scam', 'cc-0 visit evil.com', 'CC BY 4.0 nc', 'CC BY-SA 4.0 see example.com']) {
    assert.equal(allowedLicense(s), false, s);
  }
  assert.equal(allowedLicense('CC BY-SA 4.0', { url: 'https://creativecommons.org/licenses/by-sa/4.0' }), true);
  assert.equal(allowedLicense('CC BY-SA 3.0 de', { url: '//creativecommons.org/licenses/by-sa/3.0/de/deed.en' }), true);
  assert.equal(allowedLicense('CC BY 4.0', { url: 'https://creativecommons.org/licenses/by-nc/4.0/' }), false, 'a link to another licence');
  assert.equal(allowedLicense('CC0', { url: 'https://evil.example/cc0' }), false);
  assert.equal(allowedLicense('Public domain', { url: 'https://en.wikipedia.org/wiki/Public_domain' }), true);
});

test('results on another port or plain http and long strips are never offered; hidden characters never reach a credit', async () => {
  const meta = goodPage(1).imageinfo[0].extmetadata;
  const pages = [
    goodPage(1, { thumburl: 'https://upload.wikimedia.org:8443/x/330px-a.jpg' }),
    goodPage(2, { descriptionurl: 'http://commons.wikimedia.org/wiki/File:B.jpg' }),
    goodPage(3, { width: 1200, height: 9000 }),
    goodPage(4, { extmetadata: { ...meta, Artist: { value: 'Zero\u200Bwidth \u202Eflip' } } }),
  ];
  const results = await searchCommonsPhotos({ query: 'Tesla', fetchImpl: fakeSearch(pages) });
  assert.equal(results.length, 1);
  assert.equal(results[0].credit, 'Photo: Zero width flip, CC BY-SA 4.0 · Wikimedia Commons');
});

test('pruning deletes only the cache\'s own copies, and nothing when the cache folder is a link to another folder', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-prune-'));
  const dir = path.join(root, 'cache');
  fs.mkdirSync(dir);
  for (let i = 0; i < 4; i++) fs.writeFileSync(path.join(dir, `${String(i).repeat(64)}.jpg`), 'x');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep me');
  const r = { title: 'File:N.jpg', thumbUrl: 'https://upload.wikimedia.org/n.jpg', mime: 'image/jpeg' };
  await withLocalThumbs([r], { dir, fetchImpl: fakeDownload(FAKE_JPEG), keep: 1 });
  assert.ok(fs.existsSync(path.join(dir, 'notes.txt')), 'a file the cache did not make stays');
  assert.equal(fs.readdirSync(dir).filter((f) => /^[0-9a-f]{64}\.jpg$/.test(f)).length, 1);

  const target = path.join(root, 'elsewhere');
  fs.mkdirSync(target);
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(target, `${String(i + 5).repeat(64)}.jpg`), 'y');
  const link = path.join(root, 'linked');
  fs.symlinkSync(target, link, 'junction');
  await withLocalThumbs([r], { dir: link, fetchImpl: fakeDownload(FAKE_JPEG), keep: 0 });
  assert.ok(fs.readdirSync(target).length >= 3, 'nothing deleted through a link');
  fs.rmSync(root, { recursive: true, force: true });
});
