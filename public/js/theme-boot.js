// Applied before first paint to avoid a white flash in dark mode.
// Must be a classic (non-module) script loaded in <head>.
// CSP is script-src 'self' so this cannot be inline.
(function () {
  try {
    var t = localStorage.getItem('theme');
    if (t === 'dark' || t === 'light') {
      document.documentElement.setAttribute('data-theme', t);
    }
  } catch (e) {
    // localStorage unavailable (private browsing / blocked) — ignore
  }
}());
