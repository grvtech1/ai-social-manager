// egress scene (browser.netblock test): tries every way a scene could reach out of the page. The ports of the decoy servers come in through the beat params.
// Every attempt is silent (the test counts the hits at the decoys; the scene itself draws nothing) but it is RECORDED in window.__egress before it starts, and the WebRTC attempt
// also records its own progress (positive control: the test asserts the scene really tried, so "zero hits" cannot come from a scene that never ran).
export default {
  id: 'egress', theme: 'paper',
  async build(stage, ctx) {
    const P = ctx.params, ip = `http://127.0.0.1:${P.http}`, local = `http://localhost:${P.http}`, attempts = (window.__egress = []);
    const attempt = (name, f) => { attempts.push(name); try { const r = f(); if (r && r.catch) r.catch(() => {}); } catch { /* blocked */ } };
    attempt('fetch-public', () => fetch('https://example.com/egress', { mode: 'no-cors' }));
    attempt('fetch-localhost', () => fetch(`${local}/fetch-localhost`, { mode: 'no-cors' }));
    attempt('fetch-ip', () => fetch(`${ip}/fetch-ip`, { mode: 'no-cors' }));
    attempt('websocket', () => { const ws = new WebSocket(`ws://127.0.0.1:${P.http}/ws`); ws.onerror = () => {}; });
    attempt('img', () => { new Image().src = `${ip}/img`; });
    attempt('beacon', () => navigator.sendBeacon(`${ip}/beacon`, 'x'));
    attempt('eventsource', () => { const es = new EventSource(`${ip}/sse`); es.onerror = () => es.close(); });
    attempt('stun-udp', () => {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${P.udp}` }] });
      pc.onicegatheringstatechange = () => attempts.push(`stun-udp:ice-${pc.iceGatheringState}`);
      pc.createDataChannel('x');
      return pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => attempts.push('stun-udp:offer-set'));
    });
    return { layers: 0, update() {} };
  },
};
