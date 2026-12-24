// Role to guide persona map for the in-app Help (KFB guide viewer). The guides name five personas: coordinator, dentist, assistant, hygienist, billing.
// Dental's staff roles (mobile.ts DEV_ROLES / staff-signin STAFF_ROLES) map as below; the administrator sees every guide (null = all).
// A person whose permission set matches no named role (a custom Passport grant) is mapped from the permissions instead, so nobody gets an empty Help by accident.
const BY_ROLE = { DENTIST: ["dentist"], HYGIENIST: ["hygienist"], ASSISTANT: ["assistant"], FRONTDESK: ["coordinator"], BILLING: ["billing"], ADMIN: null };
const BY_PERMISSION = [["dental.chart", ["dentist", "hygienist"]], ["dental.sign", ["dentist"]], ["dental.assist", ["assistant"]], ["dental.front_desk", ["coordinator"]], ["dental.billing.view", ["billing"]], ["dental.billing.manage", ["billing"]], ["dental.lab.manage", ["assistant"]], ["dental.sterilization.manage", ["assistant"]]];

/** @param {{ user?: { role?: string }, permissions?: string[] } | null | undefined} me the bootstrap answer. Returns the persona list, or null for every guide. */
export function personasForMe(me) {
  const perms = me?.permissions ?? [];
  const role = String(me?.user?.role ?? "").toUpperCase();
  if (perms.includes("dental.admin")) return null;
  if (Object.hasOwn(BY_ROLE, role)) return BY_ROLE[role];
  const out = new Set(); for (const [p, who] of BY_PERMISSION) if (perms.includes(p)) for (const w of who) out.add(w);
  return [...out];
}
