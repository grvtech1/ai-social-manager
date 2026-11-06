// browserflags.mjs - the Chrome flags every session shares (lib/gpu.mjs builds GPU_FLAGS from BASE_FLAGS).
// F4: Chrome runs SANDBOXED (the app does too on this machine). REEL_CHROME_NO_SANDBOX=1 puts --no-sandbox back for a machine where Chrome will not launch otherwise;
// session.mjs then prints a loud WARNING and reports it. The network block: scene code gets nothing but this machine's own server (the CSP of lib/server.mjs is the
// other half): every host name except 127.0.0.1 fails to resolve, WebRTC may not use UDP on its own, and Chrome's background networking is off
// (the last group is the set the app's own launcher uses, src/media/cdp.js).
export const noSandboxRequested = (env = process.env) => env.REEL_CHROME_NO_SANDBOX === '1';

// Round 2 (Opus M3): the CSP does not cover popups, top-level navigation, <meta refresh> or WebRTC over TCP, and the host rule above leaves 127.0.0.1 open on every port. So every request
// that Chrome sends through its network stack goes to a DEAD proxy (port 9 = discard: nothing listens there), except the engine's own server: the bypass list is
// `<-loopback>;127.0.0.1:<enginePort>` (<-loopback> removes the implicit "loopback needs no proxy" rule). The port is only known after the server started, so launchArgs() adds that
// one flag at launch (proxyBypassFlag); it is not part of the hashed GPU_FLAGS.
export const DEAD_PROXY = 'http://127.0.0.1:9';
/** the one per-session flag: loopback is proxied (= dead) except `127.0.0.1:<enginePort>`; no port (gpu-test --check, no server) = nothing bypasses */
export function proxyBypassFlag(enginePort) {
  if (enginePort === undefined || enginePort === null) return '--proxy-bypass-list=<-loopback>';
  if (!Number.isInteger(enginePort) || enginePort < 1 || enginePort > 65535) throw new Error(`the engine port must be an integer from 1 to 65535, got ${String(enginePort).slice(0, 40)}`);
  return `--proxy-bypass-list=<-loopback>;127.0.0.1:${enginePort}`;
}

export const NETWORK_BLOCK_FLAGS = [
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--proxy-server=${DEAD_PROXY}`,
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--no-first-run', '--no-default-browser-check',
  '--disable-features=Translate,MediaRouter,OptimizationHints',
];

export const BASE_FLAGS = [...(noSandboxRequested() ? ['--no-sandbox'] : []), '--hide-scrollbars', '--force-color-profile=srgb', '--ignore-gpu-blocklist', ...NETWORK_BLOCK_FLAGS];
