// On the "Sign-in needed" page (src/server.js): once he has opened the app from its icon, this browser is signed in, so the page he wanted opens by itself.
// A classic script: the page has nothing else, and an inline one is not allowed (CSP script-src 'self').
(function () {
  var MARK = 'asm-sign-in-reload'; // this tab was read again by itself: if that led here again though he is signed in, it stays
  function open() {
    try {
      if (window.sessionStorage.getItem(MARK)) return;
      window.sessionStorage.setItem(MARK, '1');
    } catch {
      return; // nothing can be marked in this browser: he opens the page himself, never a loop
    }
    // A reload counts as a press in the app: what a link on another site put behind the "?" (/?ui=1) must not go with it.
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    window.location.reload();
  }
  function look() {
    if (document.visibilityState === 'hidden') return;
    fetch('/api/jobs?status=running').then(function (res) {
      if (res.ok) open();
      else if (res.status === 401) forget();
    }, function () {
      // the app does not answer just now: the next look asks again
    });
  }
  // Really signed out (the app was started again): the next sign-in may open the page by itself again.
  function forget() {
    try {
      window.sessionStorage.removeItem(MARK);
    } catch {
      // no storage: open() does nothing either
    }
  }
  look();
  setInterval(look, 5000);
  document.addEventListener('visibilitychange', look);
}());
