// On the "Sign-in needed" page (src/server.js): once he has opened the app from its icon, this browser is signed in, so the page he wanted opens by itself.
// A classic script: the page has nothing else, and an inline one is not allowed (CSP script-src 'self').
(function () {
  function look() {
    if (document.visibilityState === 'hidden') return;
    fetch('/api/jobs?status=running').then(function (res) {
      if (res.ok) window.location.reload();
    }, function () {
      // the app does not answer just now: the next look asks again
    });
  }
  setInterval(look, 5000);
  document.addEventListener('visibilitychange', look);
}());
