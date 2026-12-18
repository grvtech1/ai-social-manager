// App v5 W3.2 S7: the one write of the Approve box. body comes from approve.model.js (null until every condition is met).
export const postApprove = (api, id, body) => api('POST', `/api/content/${encodeURIComponent(id)}/approve`, body);
