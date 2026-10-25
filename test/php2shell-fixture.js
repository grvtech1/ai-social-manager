// The PHP2Shell story as the app saw it on 25 Oct 2026: what fetchPage() returned for each link (recorded live once,
// test/fixtures/php2shell-pages.json) and the evidence rows that point at them. Four of the ten links are the ones an
// earlier research agent made up; tests replay the recording and never read the network.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RECORDED = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'php2shell-pages.json'), 'utf8'));

export const PHP2SHELL_TOPIC = 'Widespread PHP Flaw May Cause Many Site Outages Today';

/** fetchPage as it answered on 25 Oct 2026: the recorded page, or the recorded error. */
export function recordedFetch() {
  const byUrl = Object.fromEntries(RECORDED.pages.map((p) => [p.url, p]));
  return async (url) => {
    const r = byUrl[url];
    if (!r) throw new Error(`no recording for ${url}`);
    if (r.error) throw new Error(r.error.message);
    return r.page;
  };
}

/** The recorded page text of each link that loaded. */
export const recordedText = () => Object.fromEntries(RECORDED.pages.filter((p) => p.page?.ok).map((p) => [p.url, p.page.excerpt]));

const ev = (url, publisher, title, published_at, trust_tier = 'reputable') => ({ url, publisher, title, published_at, trust_tier });

export const REAL_EVIDENCE = [
  ev('https://krebsonsecurity.com/2026/10/widespread-php-flaw-may-cause-many-site-outages-today/', 'Krebs on Security', 'Widespread PHP Flaw May Cause Many Site Outages Today', '2026-10-21T14:00:00Z'),
  ev('https://www.php.net/archive/2026.php', 'PHP', 'PHP: News Archive - 2026', '2026-10-21T00:00:00Z', 'primary'),
  ev('https://www.wiz.io/blog/php2shell-php-rce', 'Wiz', 'PHP2Shell: AI uncovers critical RCE vulnerabilities affecting 70% of the Internet', '2026-10-21T13:59:59Z'),
  ev('https://en.wikipedia.org/wiki/PHP2Shell', 'Wikipedia', 'PHP2Shell', '2026-10-21T07:50:01Z', 'community'),
  ev('https://www.thestar.com.my/tech/tech-news/2026/10/21/factbox-websites-taken-offline-over-php-risks', 'The Star (Reuters)', 'Factbox-Websites taken offline over PHP risks', '2026-10-21T23:24:00Z'),
  ev('https://w3techs.com/technologies/details/pl-php', 'W3Techs', 'Usage Statistics and Market Share of PHP for Websites, October 2026', '2026-10-25T00:00:00Z'),
];

// The four links the earlier research agent made up for this story (sources_v1_MADE-UP-URLS.md).
export const MADE_UP_EVIDENCE = [
  ev('https://www.secucenter.org/n24888/black-october-2026-php2shell-cve-2026-109618-109619', 'SecuCenter', 'Black October 2026: PHP2Shell CVE-2026-109618/109619', '2026-10-21T08:00:00Z'),
  ev('https://www.bleepingcomputer.com/news/security/php-issues-emergency-patches-for-critical-php2shell-rce-vulnerabilities/', 'BleepingComputer', 'PHP issues emergency patches for critical PHP2Shell RCE vulnerabilities', '2026-10-21T09:00:00Z'),
  ev('https://www.wiz.io/blog/php2shell-rce-cve-2026-109618-cve-2026-109619', 'Wiz', 'PHP2Shell RCE: CVE-2026-109618 and CVE-2026-109619', '2026-10-21T10:00:00Z'),
  ev('https://www.reuters.com/technology/cybersecurity/ai-agents-exploited-php2shell-breach-over-100-websites-2026-10/', 'Reuters', 'AI agents exploited PHP2Shell to breach over 100 websites', '2026-10-21T11:00:00Z'),
];

export const ALL_EVIDENCE = [...REAL_EVIDENCE, ...MADE_UP_EVIDENCE];
