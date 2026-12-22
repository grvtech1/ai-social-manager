// App v5 (UI3 Settings B3, System): the Series list card's calls to the existing API (src/web/api-core.js: GET /api/settings, PUT /api/settings). No new
// endpoint and no new request shape. `request(method, path, body)` is the Settings screen's own (v2's transport: the page's CSRF header, timeouts), so
// nothing here ever calls fetch itself. The save request is built by series.model.js (a list in, one PUT with { series } out).

/** GET the settings and keep only the series list (the answer also holds every other setting; none of it is kept). */
export const readSettingsSeries = async (request) => (await request('GET', '/api/settings'))?.settings?.series;

/** Sends a request built by series.model.js; a missing request sends nothing. */
export const sendSeries = (request, req) => (req ? request(req.method, req.path, req.body) : Promise.resolve(null));
