// App v5: going where a picked line of the top bar's search leads. Typing moves nothing: this runs only on his pick. Pure: win is passed in.
// A screen with unsaved work still asks first: the router asks on a move inside the app, and the browser on a move out of it (the older
// look is a page of its own).

/** -> go(href): '#/...' is a move inside the app; any other address of the app is loaded. */
export function createSearchNav({ win }) {
  return (href) => {
    if (href.startsWith('#')) win.location.hash = href;
    else win.location.assign(href);
  };
}
