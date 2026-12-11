// Medical travel agencies ask the practice for a visit through Kiorex; the patient has agreed before the practice can see it.
// Kiorex keeps the requests: this lists and answers them over the signed partner API (the same pair as the review replies), naming the practice in
// X-Kiorly-Org-Ref. Nothing is stored here; each answer is audited by request id and status only. dental.agency_requests is launch-locked off.
import { signKiorlyRequest } from "@kiorex/contracts";
import { DomainError } from "@kiorly/vertical-framework";
import type { Ctx, Deps, Op, Rec } from "./core.ts";
import { audit } from "./db.ts";

const PATH = "/api/v1/vertical/medical-travel/coordinations";
const ANSWERS = ["ACCEPTED", "DECLINED", "COMPLETED"];

export function agencyRequestsApi(d: Deps, op: Op) {
  const k = d.kiorexReviews;
  const gate = (x: Ctx) => { if (!x.flags.has("dental.agency_requests")) throw new DomainError("FEATURE_DISABLED", "dental.agency_requests is off for this practice"); };

  const call = async (orgId: string, method: "GET" | "POST", path: string, payload?: Rec): Promise<unknown> => {
    const body = payload ? JSON.stringify(payload) : undefined;
    const headers = { ...(signKiorlyRequest({ clientKey: k!.clientKey, clientSecret: k!.secret, method, path, ...(body ? { body } : {}) }).headers as unknown as Record<string, string>),
      "x-kiorly-org-ref": orgId, ...(body ? { "content-type": "application/json" } : {}) };
    const base = k!.baseUrl.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
    const res = await (k!.fetch ?? fetch)(`${base}${path}`, { method, headers, ...(body ? { body } : {}), signal: AbortSignal.timeout(8_000) }).catch(() => null);
    if (res?.status === 404 && method === "POST") throw new DomainError("NOT_FOUND", "the request is no longer open for this practice");
    if (res?.status === 409) throw new DomainError("INVALID_TRANSITION", "the request has already moved on");
    if (!res?.ok) throw new DomainError("KIOREX_UNAVAILABLE", "Kiorly could not be reached");
    return res.json();
  };

  const list = op({ name: "agency-requests-list", perm: ["dental.front_desk", "dental.admin"] }, async (x) => {
    gate(x); if (!k) return { items: [], configured: false };
    return { items: await call(x.orgId, "GET", PATH) as Rec[], configured: true };
  });
  const respond = op({ name: "agency-request-respond", perm: ["dental.front_desk", "dental.admin"], write: true, flag: "dental.agency_requests", entity: "agency-request" }, async (x, i: Rec) => {
    if (!k) throw new DomainError("NOT_CONFIGURED", "agency requests are not configured on this deployment");
    const id = String(i.requestId ?? ""); const status = String(i.status ?? "");
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(id) || !ANSWERS.includes(status)) throw new DomainError("BAD_REQUEST", "a request id and one of ACCEPTED, DECLINED, COMPLETED are required");
    const at = i.scheduledAt ? new Date(String(i.scheduledAt)) : null;
    if (at && Number.isNaN(at.getTime())) throw new DomainError("BAD_REQUEST", "scheduledAt must be a date and time");
    await call(x.orgId, "POST", `${PATH}/${id}/response`, { status, ...(at && status === "ACCEPTED" ? { scheduledAt: at.toISOString() } : {}) });
    await audit(x.c, x.orgId, x.p.userId, "AGENCY_REQUEST_ANSWERED", "agency_request", id, { status });
    return { id, status };
  });
  return { agencyRequestsList: list, agencyRequestRespond: respond };
}
