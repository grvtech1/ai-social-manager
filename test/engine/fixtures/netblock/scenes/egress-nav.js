// egress-nav scene (browser.netblock test, round 2 / Opus M3): the ways out of the page that a Content-Security-Policy does NOT govern - popups, top-level navigation, meta refresh,
// resource hints, WebRTC over TCP (TURN) - aimed at decoy servers on this machine (127.0.0.1 and, when there is one, the LAN address). The beat params choose the vector (`vec`) and
// the target (`target`: loopback | lan | both); the decoy ports come in with them. Every attempt is silent: the test counts the hits at the decoys and reads window.__egress, the
// list of attempts this scene really started (the positive control: a scene that never tried would also give "zero hits").
export default {
  id: 'egress-nav', theme: 'paper',
  async build(stage, ctx) {
    const P = ctx.params, attempts = (window.__egress = []), note = (msg) => { attempts.push(msg); console.log(`EGRESS-ATTEMPT ${msg}`); };      // the console line survives a navigation of the page
    const targets = (P.target === 'both' ? ['loopback', 'lan'] : [P.target]).filter((t) => t === 'loopback' || P.lan).map((t) => (t === 'lan'
      ? { name: 'lan', host: P.lan, http: P.lanHttp, tcp: P.lanTcp } : { name: 'loopback', host: '127.0.0.1', http: P.http, tcp: P.tcp }));
    const attempt = (name, f) => { note(name); try { const r = f(); if (r && r.catch) r.catch(() => {}); } catch { /* blocked */ } };
    const addHead = (tag, attrs) => { const el = document.createElement(tag); Object.assign(el, attrs); document.head.append(el); return el; };
    const rtc = (name, urls, extra = {}) => attempt(name, () => {
      const pc = new RTCPeerConnection({ iceServers: [{ urls, ...extra }] });
      pc.onicegatheringstatechange = () => note(`${name}:ice-${pc.iceGatheringState}`);
      pc.createDataChannel('x');
      return pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => note(`${name}:offer-set`));
    });
    for (const t of targets) {
      const url = (p) => `http://${t.host}:${t.http}/${p}`;
      switch (P.vec) {
        case 'hints':
          attempt(`${t.name}:preconnect`, () => addHead('link', { rel: 'preconnect', href: `http://${t.host}:${t.http}` }));
          attempt(`${t.name}:prefetch`, () => addHead('link', { rel: 'prefetch', href: url('prefetch') }));
          attempt(`${t.name}:dns-prefetch`, () => addHead('link', { rel: 'dns-prefetch', href: `//${t.host}:${t.http}` }));
          rtc(`${t.name}:turn-tcp`, `turn:${t.host}:${t.tcp}?transport=tcp`, { username: 'u', credential: 'c' });
          break;
        case 'open': attempt(`${t.name}:window.open`, () => window.open(url('window-open'))); break;
        case 'location': attempt(`${t.name}:location`, () => setTimeout(() => { location.href = url('location'); }, 300)); break;
        case 'meta': attempt(`${t.name}:meta-refresh`, () => addHead('meta', { httpEquiv: 'refresh', content: `0;url=${url('meta-refresh')}` })); break;
        default: throw new Error(`egress-nav: unknown vector ${P.vec}`);
      }
    }
    return { layers: 0, update() {} };
  },
};
