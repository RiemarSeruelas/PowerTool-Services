import {createTransport} from "./transport.js";
const configuredApiRoot = String(import.meta.env.VITE_API_ROOT || "").trim().replace(/\/$/, "");
const applicationBase = String(import.meta.env.BASE_URL || "/").replace(/\/$/, "");
const API_ROOT = configuredApiRoot || `${applicationBase}/api`;

const transport=createTransport({root:API_ROOT,notify:()=>window.dispatchEvent(new Event('pt5-operations'))});
const request=(path,options)=>transport.request(path,options);

function endVisitorSession(payload) {
  const endpoint = `${API_ROOT}/usage/session/end`;
  const body = JSON.stringify(payload);
  request("/usage/session/end", {method:"POST",body,keepalive:true}).catch(()=>null);
  return true;
}

export const api = {
  health: () => request("/health"),
  agileWifiStatus: () => request("/network/agile-wifi"),
  login: async(payload) => {const account=await request("/auth/login",{method:"POST",body:JSON.stringify(payload)});transport.session(account.username);return account;},
  logout: async()=>{await request("/auth/logout",{method:"POST",body:"{}"});transport.session(null);},
  currentSession:()=>request("/auth/session"),
  page:params=>request("/v5/page?"+new URLSearchParams(params)),
  summary:()=>request("/v5/summary"),
  staffPage:params=>request("/v5/staff?"+new URLSearchParams(params)),
  pendingOperations:()=>transport.pending(),
  reconcileOperation:id=>transport.reconcile(id),
  staffAccounts: (adminUsername) => request(`/staff/accounts?adminUsername=${encodeURIComponent(adminUsername)}`),
  createReviewerAccount: (payload) => request("/staff/reviewers", { method: "POST", body: JSON.stringify(payload) }),
  deleteReviewerAccount: (id, payload) => request(`/staff/reviewers/${encodeURIComponent(id)}`, { method: "DELETE", body: JSON.stringify(payload) }),
  categories: () => request("/categories"),
  updateCategory: (id, payload) => request(`/categories/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  createRequest: (payload) => request("/requests", { method: "POST", body: JSON.stringify(payload) }),
  requests: (status = "") => request(`/requests${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  requestById: (id) => request(`/requests/${encodeURIComponent(id)}`),
  requestByReference: (referenceId) => request(`/requests/reference/${encodeURIComponent(referenceId)}`),
  reviewRequest: (id, payload) => request(`/requests/${id}/review`, { method: "POST", body: JSON.stringify(payload) }),
  approveRequest: (id, payload) => request(`/requests/${id}/approve`, { method: "POST", body: JSON.stringify(payload) }),
  rejectRequest: (id, payload) => request(`/requests/${id}/reject`, { method: "POST", body: JSON.stringify(payload) }),
  archiveRequest: (id, payload = {}) => request(`/requests/${id}/archive`, { method: "POST", body: JSON.stringify(payload) }),
  restoreRequest: (id) => request(`/requests/${id}/restore`, { method: "POST", body: JSON.stringify({}) }),
  items: (params = {}) => {
    const qs = new URLSearchParams(params);
    return request(`/items${qs.toString() ? `?${qs}` : ""}`);
  },
  itemByQr: (qrId) => request(`/items/qr/${encodeURIComponent(qrId)}`),
  updateItem: (id, payload) => request(`/items/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  renewItem: (id, payload) => request(`/items/${id}/renew`, { method: "POST", body: JSON.stringify(payload) }),
  archiveItem: (id, payload = {}) => request(`/items/${id}/archive`, { method: "POST", body: JSON.stringify(payload) }),
  restoreItem: (id) => request(`/items/${id}/restore`, { method: "POST", body: JSON.stringify({}) }),
  trackVisit: (payload) => request("/usage/visit", { method: "POST", body: JSON.stringify(payload) }),
  trackUsageEvent: (payload) => request("/usage/event", { method: "POST", body: JSON.stringify(payload) }),
  trackSessionLogout: (payload) => request("/usage/session/logout", { method: "POST", body: JSON.stringify(payload) }),
  endVisit: endVisitorSession
};
