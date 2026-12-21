// pageguard.mjs - what shot-guard.test.mjs G2b does about the recorded shared key inputs (page, rig, poses, assets, vendor, chrome, puppeteer, fonts).
// drift = the names of the inputs whose value differs from the recording. page = { golden, goldenLf, now, nowLf }: the digest of the engine page folder in the recording, and today, as
// recorded / computed (golden, now) and with CRLF turned into LF in every file first (goldenLf, nowLf). -> { action: 'run' | 'skip' | 'fail', msg }
export function guardDecision({ drift, page }) {
  const { golden, goldenLf, now, nowLf } = page;
  if (now !== golden && nowLf !== goldenLf) {            // not just line endings: the page files themselves changed. Never a skip, whatever else differs on this machine
    return { action: 'fail', msg: `page/ differs from the recording by more than line endings: recorded ${golden} (without CR ${goldenLf}), now ${now} (without CR ${nowLf}). If the page/ edit is intended, re-record test/fixtures/shot-guard.golden.json (keys.shared.page and keys.pageLf) on purpose` };
  }
  if (drift.length) {
    const why = now !== golden ? 'the page/ files differ only in line endings (CRLF vs LF checkout), and/or another rig / poses / vendor / chrome' : 'another rig / poses / vendor / chrome';
    return { action: 'skip', msg: `shared key inputs differ from the recording (${drift.join(', ')}): ${why}` };
  }
  return { action: 'run', msg: '' };
}
