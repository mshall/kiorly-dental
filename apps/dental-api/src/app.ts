import { onlinePaymentsApi } from "./online-payments.ts";
import { makeOp } from "./core.ts";
import type { Deps } from "./core.ts";
import { adminApi } from "./admin.ts";
import { chartsApi } from "./charts.ts";
import { plansApi } from "./plans.ts";
import { clinicOpsApi } from "./clinicops.ts";
import { mobileApi } from "./mobile.ts";
import { patientsApi } from "./patients.ts";
import { scheduleApi } from "./schedule.ts";
import { recordsApi } from "./records.ts";
import { moneyApi } from "./money.ts";
import { onboardingApi } from "./onboarding.ts";
import { serviceApi } from "./service.ts";
import { catalogApi } from "./catalog.ts";
import { listsApi } from "./lists.ts";
import { auditChainApi } from "./audit-chain.ts";
import { queueApi } from "./queue.ts";
import { providerApi } from "./providers.ts";
import { inboxApi } from "./inbox.ts";
import { outboxApi } from "./outbox.ts";
import { dentalComms } from "./comms.ts";
import { clinicalWcApi } from "./wc-clinical.ts";
import { practiceWcApi } from "./wc-practice.ts";
import { staffWcApi } from "./wc-staff.ts";
import { verticalApi } from "./vertical.ts";
import { documentsApi, verifyDocument } from "./documents.ts";
import { payLinksApi } from "./paylinks.ts";
import { reviewsApi } from "./reviews.ts";
import { payoutsApi } from "./payouts.ts";
import { terminologyApi } from "./terminology.ts";
import { safetyApi } from "./safety.ts";
import { identityApi } from "./identity.ts";
import { quotationsApi } from "./quotations.ts";
import { materialsApi } from "./materials.ts";
import { commandCenterApi } from "./command-center.ts";
import { actionCenterApi } from "./action-center.ts";
import { kiorexConnectApi } from "./kiorex-connect.ts";

/** Application facade: one object, used by HTTP, workers and tests. Every rule lives in @kiorly/dental-domain; this layer gates, persists and records. */
export function buildApp(d: Deps) {
  const op = makeOp(d);
  const prov = providerApi(d, op); const admin = adminApi(d, op); const records = recordsApi(d, op, prov.scanUpload);
  const onboarding = onboardingApi(d, op, admin, records);
  const comms = dentalComms(d); const px = practiceWcApi(d, op); const kp = onlinePaymentsApi(d, op);
  return { ...kp, ...payLinksApi(d, op, kp), receiveCommsStatus: comms.receiveCommsStatus, commsStore: comms.commsStore, ...inboxApi(d), ...outboxApi(d), ...admin, ...chartsApi(op), plans: plansApi(op), ...clinicOpsApi(d, op), ...mobileApi(d), ...patientsApi(op, d), ...scheduleApi(d, op), ...records, ...moneyApi(op), ...onboarding, ...kiorexConnectApi(d, op), ...serviceApi(op), ...catalogApi(op), ...listsApi(op), ...auditChainApi(d.db, op, { ...(d.auditSealMarginMs !== undefined ? { sealMarginMs: d.auditSealMarginMs } : {}) }), ...queueApi(op), providerSettings: prov.providerSettings, providerSettingsList: prov.providerSettingsList, providerEligibility: prov.providerEligibility, providerClaimSubmit: prov.providerClaimSubmit, wc: clinicalWcApi(op), px, st: staffWcApi(op, d), ...verticalApi(d, op, px), ...documentsApi(d, op), ...reviewsApi(d, op), ...payoutsApi(op), ...safetyApi(op), ...identityApi(d, op), ...quotationsApi(op), ...materialsApi(op), ...commandCenterApi(op), ...actionCenterApi(op), ...terminologyApi({ db: d.db, now: d.now, ...(d.referenceFetch ? { fetch: d.referenceFetch } : {}), ...(d.referenceFeed !== undefined ? { feed: d.referenceFeed } : {}) }, op), verifyDocument: (orgId: string, code: string) => verifyDocument(d.db, orgId, code) };
}
export type App = ReturnType<typeof buildApp>;
export type { Deps };
