// V6-B06: the Dental service plane behind a practice's OWN provider website. Only kiorly-provider-services calls it, signed with its own HMAC credential
// (the secret never travels). Every call names one practice and the branches its site may show; both are enforced here (row level security for the practice,
// a filter for the branches). Fail closed: nothing is served unless the practice published a profile, `dental.passport_portal` (launch-locked, OFF) is on and
// the practice is activated (GDN1). Practitioners appear only by their own consent and only with a verified licence. No patient record is read or created here:
// a website visitor is not a patient until the front desk registers them. Releasing a slot is never blocked by a flag.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { verifyControlPlaneRequest } from "@kiorly/contracts";
import { DomainError } from "@kiorly/vertical-framework";
import { appointmentEvent } from "@kiorly/dental-domain";
import type { Appointment } from "@kiorly/dental-domain";
import { activationOf, arr, bad, effectiveFlags, ident, isoDate, loadConfig, notFound, obj, oneOf, str } from "./core.ts";
import type { Deps, Op, Rec } from "./core.ts";
import { audit } from "./db.ts";
import type { Tx } from "./db.ts";
import { dayBounds, localDate } from "./clinic-time.ts";
import { clinicalStanding, staffCredentials } from "./credential-standing.ts";
import { siteBusy } from "./provider-site-busy.ts";
import { PORTAL_FLAG } from "./passport-portal.core.ts";
import { BOOKABLE, OPEN_WEEKDAYS } from "./wc-practice.ts";
import { SERVICE_NAMES } from "./vertical.ts";

export const SITE_SERVICE_PATH = "/v1/site-service/";
export interface SiteServiceCredential { productKey: string; secret: string }
export type SiteAction = "facility" | "resources" | "hold" | "confirm" | "cancel" | "appointment" | "urgent";
const ACTIONS: readonly SiteAction[] = ["facility", "resources", "hold", "confirm", "cancel", "appointment", "urgent"];
const BOOKING_FLAG = "dental.online_booking";
const MAX_LIVE_PER_OWNER = 3;
const PAYMENT_CODES = ["CASH", "CARD", "WALLET", "BANK_TRANSFER", "INSURANCE"] as const; // no INSTALMENTS or deposits: website payments are not wired

export interface SiteRequest { method: string; path: string; headers: Record<string, string | string[] | undefined>; rawBody: string }

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const i18n = (v: unknown, n: string, max = 200) => { const o = obj(v, n); return { en: str(o.en, `${n}.en`, max), ar: str(o.ar, `${n}.ar`, max) }; };
const optI18n = (v: unknown, n: string) => (v === undefined || v === null ? null : i18n(v, n, 1000));
const list = (v: unknown, n: string, max = 50) => { const a = arr(v, n); if (a.length > max) throw bad(`${n} has too many entries`); return a; };
const idents = (v: unknown, n: string) => [...new Set(list(v, n, 100).map((x) => ident(x, n)))];
const notOffered = () => new DomainError("NOT_FOUND", "this practice does not offer its website booking");

/** The staff-authored public profile. Explicit allow-list: unknown fields are dropped, nothing is taken from clinical tables. */
export function validateProfile(i: Rec, branchesWithChairs: ReadonlySet<string>) {
  const branches = list(i.branches, "branches").map((b) => { const o = obj(b, "branches"); const branchId = ident(o.branchId, "branchId"); if (!branchesWithChairs.has(branchId)) throw bad(`branch ${branchId} has no chair`); return { branchId, name: i18n(o.name, "name"), address: optI18n(o.address, "address"), phone: o.phone ? str(o.phone, "phone", 40) : null }; });
  const known = new Set(branches.map((b) => b.branchId));
  const services = list(i.services, "services").map((s) => {
    const o = obj(s, "services"); const serviceRef = oneOf(o.serviceRef, "serviceRef", Object.keys(BOOKABLE));
    if (!Number.isInteger(o.priceMinor) || (o.priceMinor as number) < 0 || (o.priceMinor as number) > 100_000_000) throw bad("priceMinor must be a whole amount in minor units");
    const cutoff = Number(o.cancellationCutoffHours ?? 24); if (!Number.isInteger(cutoff) || cutoff < 0 || cutoff > 720) throw bad("cancellationCutoffHours must be 0 to 720");
    const branchIds = idents(o.branchIds, "branchIds"); if (branchIds.some((b) => !known.has(b))) throw bad("a service names a branch that is not in the profile");
    return { serviceRef, priceMinor: o.priceMinor as number, currency: oneOf(o.currency, "currency", ["EGP", "USD", "AED", "SAR"]), branchIds, bookableOnline: o.bookableOnline === true, acceptMode: oneOf(o.acceptMode ?? "REQUEST", "acceptMode", ["INSTANT", "REQUEST"]), paused: o.paused === true, preparation: optI18n(o.preparation, "preparation"), cancellationCutoffHours: cutoff, cancellationText: optI18n(o.cancellationText, "cancellationText") };
  });
  if (new Set(services.map((s) => s.serviceRef)).size !== services.length) throw bad("a service is listed twice");
  const paymentOptions = list(i.paymentOptions ?? [], "paymentOptions", 10).map((p) => { const o = obj(p, "paymentOptions"); return { code: oneOf(o.code, "code", PAYMENT_CODES), label: i18n(o.label, "label"), note: optI18n(o.note, "note") }; });
  const pp = obj(i.planPolicy ?? {}, "planPolicy");
  return { enabled: i.enabled === true, branches, services, paymentOptions, planPolicy: { plansAfterExamination: pp.plansAfterExamination !== false, depositPolicy: optI18n(pp.depositPolicy, "depositPolicy"), instalmentsAvailable: pp.instalmentsAvailable === true, revisionPolicy: optI18n(pp.revisionPolicy, "revisionPolicy") } };
}
export type SiteProfile = ReturnType<typeof validateProfile>;

export function providerSiteApi(d: Deps, op: Op) {
  const nonces = new Map<string, number>(); // one instance, as the other signed doors: a shared store is a deployment item

  function authenticate(r: SiteRequest): boolean {
    const cred = d.providerSite; if (!cred) return false;
    const h = (n: string) => { const v = r.headers[n]; return Array.isArray(v) ? v[0] ?? "" : v ?? ""; };
    const key = h("x-kiorly-product-key");
    if (key.length !== cred.productKey.length || !timingSafeEqual(Buffer.from(key), Buffer.from(cred.productKey))) return false;
    if (!verifyControlPlaneRequest({ headers: r.headers as Record<string, string>, method: r.method, path: r.path, body: r.rawBody, secret: cred.secret }).ok) return false;
    const nonce = h("x-kiorly-nonce"); const now = Date.now();
    for (const [n, t] of nonces) if (now - t > 10 * 60_000) nonces.delete(n);
    if (!nonce || nonces.has(nonce)) return false; nonces.set(nonce, now);
    return true;
  }

  async function state(c: Tx, orgId: string) {
    const flagRows = (await c.query("select key, enabled, gate_evidence, updated_by, updated_at from flag_state where org_id=$1", [orgId])).rows;
    const flags = effectiveFlags(flagRows);
    const ents = (await c.query("select key from entitlements where org_id=$1 and granted", [orgId])).rows.map((r) => r.key as string);
    const profile = (await c.query("select data from provider_site_profiles where org_id=$1", [orgId])).rows[0]?.data as SiteProfile | undefined;
    const open = !!profile?.enabled && flags.has(PORTAL_FLAG) && flags.has("dental.enabled") && activationOf(flagRows, ents).state === "ACTIVE";
    return { flags, profile: open ? profile! : null, cfg: await loadConfig(c, orgId) };
  }
  type State = Awaited<ReturnType<typeof state>>;

  const chairsOf = async (c: Tx, orgId: string) => (await c.query("select id, branch_id, status, capabilities from chairs where org_id=$1 order by id", [orgId])).rows as { id: string; branch_id: string; status: string; capabilities: string[] }[];
  /** Consented, not withdrawn, licence verified today. */
  async function team(c: Tx, orgId: string, today: string) {
    const rows = (await c.query("select staff_ref, public_ref, data from provider_site_listings where org_id=$1 and withdrawn_at is null order by public_ref", [orgId])).rows;
    const out: { staffRef: string; publicRef: string; data: Rec }[] = [];
    for (const r of rows) if (clinicalStanding(await staffCredentials(c, orgId, r.staff_ref), orgId, r.staff_ref, today).state === "ALLOWED") out.push({ staffRef: r.staff_ref, publicRef: r.public_ref, data: r.data });
    return out;
  }
  const openWindow = (s: State, day: string) => (OPEN_WEEKDAYS.includes(new Date(`${day}T00:00:00Z`).getUTCDay()) ? dayBounds(day, s.cfg.timezone, s.cfg.dayStartHour, s.cfg.dayEndHour) : null);

  async function facility(c: Tx, orgId: string, scope: ReadonlySet<string>) {
    const s = await state(c, orgId); if (!s.profile) throw notOffered();
    const branches = s.profile.branches.filter((b) => scope.has(b.branchId)); const inScope = new Set(branches.map((b) => b.branchId));
    const booking = s.flags.has(BOOKING_FLAG);
    const services = s.profile.services.map((v) => ({ v, at: v.branchIds.filter((b) => inScope.has(b)) })).filter((x) => x.at.length).map(({ v, at }) => ({
      serviceRef: v.serviceRef, kind: v.serviceRef === "dental_emergency" ? "URGENT_REQUEST" : "CONSULTATION", label: { en: SERVICE_NAMES[v.serviceRef]![0], ar: SERVICE_NAMES[v.serviceRef]![1] }, durationMinutes: BOOKABLE[v.serviceRef]!,
      priceMinor: v.priceMinor, currency: v.currency, depositMinor: 0, preparation: v.preparation, specialty: null, chairCapabilities: [], equipmentKinds: [], branchIds: at,
      publicListed: true, bookableOnline: booking && v.bookableOnline, acceptMode: v.acceptMode, paused: v.paused, cancellationCutoffHours: v.cancellationCutoffHours, cancellationText: v.cancellationText, insurers: [],
    }));
    const people = (await team(c, orgId, localDate(d.now(), s.cfg.timezone))).map((p) => ({ practitionerRef: p.publicRef, name: p.data.name, role: p.data.role, specialties: p.data.specialties, languages: p.data.languages, branchIds: (p.data.branchIds as string[]).filter((b) => inScope.has(b)), credentialVerified: true, listedPublicly: true, photoAssetId: null })).filter((p) => p.branchIds.length);
    return { branches, team: people, services, paymentOptions: s.profile.paymentOptions, planPolicy: s.profile.planPolicy, facilityAssetIds: [] };
  }

  async function resources(c: Tx, orgId: string, scope: ReadonlySet<string>, i: Rec) {
    const s = await state(c, orgId); const branchId = ident(i.branchId, "branchId");
    if (!s.profile || !s.flags.has(BOOKING_FLAG) || !scope.has(branchId) || !s.profile.branches.some((b) => b.branchId === branchId)) throw notOffered();
    const from = isoDate(i.from, "from"), to = isoDate(i.to, "to"); const span = Date.parse(to) - Date.parse(from);
    if (!(span > 0) || span > 16 * 86_400_000) throw bad("at most 16 days at a time");
    const open: { start: string; end: string }[] = [];
    for (let t = Date.parse(from) - 86_400_000; t <= Date.parse(to) + 86_400_000; t += 86_400_000) { const w = openWindow(s, localDate(new Date(t).toISOString(), s.cfg.timezone)); if (w && !open.some((o) => o.start === w.start)) open.push(w); }
    const chairs = await chairsOf(c, orgId); const branchOfChair = new Map(chairs.map((x) => [x.id, x.branch_id]));
    const people = await team(c, orgId, localDate(d.now(), s.cfg.timezone)); const publicOf = new Map(people.map((p) => [p.staffRef, p.publicRef]));
    const down = (await c.query("select data from vertical_records where org_id=$1 and kind='downtime' and state='OPEN'", [orgId])).rows.map((r) => r.data as Rec);
    const busy: { dentist: string | null; chair: string; start: string; end: string }[] = [];
    for (const r of (await c.query("select b.chair_id, b.starts_at, b.ends_at, a.dentist_id from chair_bookings b left join appointments a on a.org_id=b.org_id and a.id=b.id where b.org_id=$1 and b.active and b.starts_at < $3 and b.ends_at > $2", [orgId, from, to])).rows) busy.push({ dentist: r.dentist_id, chair: r.chair_id, start: (r.starts_at as Date).toISOString(), end: (r.ends_at as Date).toISOString() });
    for (const r of await siteBusy(c, orgId, d.now(), from, to)) busy.push({ dentist: r.dentistId, chair: r.chairId, start: r.start, end: r.end });
    for (const r of (await c.query("select data from vertical_records where org_id=$1 and kind='hold' and state='HELD'", [orgId])).rows.map((x) => x.data as Rec)) if (r.holdExpiresAt > d.now()) busy.push({ dentist: null, chair: r.resourceRef, start: r.startsAt, end: r.endsAt });
    return {
      branchId, branchOpen: open,
      clinicians: people.filter((p) => (p.data.branchIds as string[]).includes(branchId)).map((p) => ({ id: p.publicRef, branchIds: (p.data.branchIds as string[]).filter((b) => scope.has(b)), specialties: p.data.specialties, working: open, absences: [] })),
      chairs: chairs.filter((x) => x.branch_id === branchId && x.status === "ACTIVE").map((x) => ({ id: x.id, branchId, capabilities: x.capabilities ?? [], downtime: down.filter((v) => v.resourceRef === x.id).map((v) => ({ start: v.startsAt as string, end: (v.endsAt ?? "2999-01-01T00:00:00.000Z") as string })) })),
      equipment: [],
      // Numbered, never the appointment's own id: no patient reference leaves through a booking.
      bookings: busy.map((b, n) => ({ appointmentRef: `busy-${n}`, branchId: branchOfChair.get(b.chair) ?? "", clinicianId: (b.dentist && publicOf.get(b.dentist)) || "", chairId: b.chair, equipmentIds: [], start: b.start, end: b.end })),
      turnoverMinutes: s.cfg.chairTurnoverMinutes,
    };
  }

  /** Clinician and chair free, under the same advisory locks the front desk takes (schedule.ts), so two channels never both pass. */
  async function assertFree(c: Tx, orgId: string, s: State, i: { id: string; dentistId: string; chairId: string; start: string; end: string }) {
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [`dentist:${orgId}:${i.dentistId}`]);
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [`chair:${orgId}:${i.chairId}`]);
    const tail = s.cfg.chairTurnoverMinutes * 60_000; const st = Date.parse(i.start), en = Date.parse(i.end);
    const overlaps = (a: string, b: string, pad = 0) => st < Date.parse(b) + pad && Date.parse(a) < en + pad;
    const taken = new DomainError("SLOT_UNAVAILABLE", "that time was just taken");
    if ((await c.query("select 1 from appointments where org_id=$1 and dentist_id=$2 and state in ('BOOKED','CONFIRMED','CHECKED_IN','IN_CHAIR') and starts_at < $4 and ends_at > $3 limit 1", [orgId, i.dentistId, i.start, i.end])).rowCount) throw taken;
    for (const r of await siteBusy(c, orgId, d.now(), new Date(st - tail).toISOString(), new Date(en + tail).toISOString())) {
      if (r.id === i.id) continue;
      if (r.dentistId === i.dentistId && Date.parse(r.start) < en && Date.parse(r.end) > st) throw taken;
      if (r.chairId === i.chairId && overlaps(r.start, r.end, tail)) throw taken;
    }
    for (const r of (await c.query("select starts_at, ends_at from chair_bookings where org_id=$1 and chair_id=$2 and active", [orgId, i.chairId])).rows) if (overlaps((r.starts_at as Date).toISOString(), (r.ends_at as Date).toISOString(), tail)) throw taken;
    for (const r of (await c.query("select data from vertical_records where org_id=$1 and kind='hold' and state='HELD'", [orgId])).rows.map((x) => x.data as Rec)) if (r.resourceRef === i.chairId && r.holdExpiresAt > d.now() && overlaps(r.startsAt, r.endsAt, tail)) throw taken;
    if ((await c.query("select data from vertical_records where org_id=$1 and kind='downtime' and state='OPEN'", [orgId])).rows.some((x) => x.data.resourceRef === i.chairId && Date.parse(x.data.startsAt) < en && Date.parse(x.data.endsAt ?? "2999-01-01T00:00:00Z") > st)) throw taken;
  }

  const publicRefOf = async (c: Tx, orgId: string, staffRef: string | null) => (staffRef ? ((await c.query("select public_ref from provider_site_listings where org_id=$1 and staff_ref=$2", [orgId, staffRef])).rows[0]?.public_ref as string | undefined) ?? "" : "");
  async function snapshot(c: Tx, orgId: string, r: Rec) {
    let st: string = r.state === "CONFIRMED" ? "CONFIRMED" : r.state === "HELD" && (r.hold_expires_at as Date).toISOString() > d.now() ? "HELD" : "CANCELLED";
    let start = (r.starts_at as Date).toISOString(), end = (r.ends_at as Date).toISOString();
    if (r.state === "ATTACHED") {
      const a = (await c.query("select state, starts_at, ends_at from appointments where org_id=$1 and id=$2", [orgId, r.appointment_id])).rows[0];
      st = a?.state === "COMPLETED" ? "COMPLETED" : a?.state === "NO_SHOW" ? "NO_SHOW" : a && !["CANCELLED", "RESCHEDULED"].includes(a.state) ? "CONFIRMED" : "CANCELLED";
      if (a) { start = (a.starts_at as Date).toISOString(); end = (a.ends_at as Date).toISOString(); }
    }
    return { appointmentRef: r.id as string, branchId: r.branch_id as string, serviceRef: r.service_ref as string, clinicianId: await publicRefOf(c, orgId, r.dentist_id), chairId: r.chair_id as string, equipmentIds: [], start, end, state: st, holdExpiresAt: st === "HELD" ? (r.hold_expires_at as Date).toISOString() : null, depositPaidMinor: 0 };
  }
  /** A reservation of this practice AND one of the named branches; anything else is the same "unknown". */
  async function mine(c: Tx, orgId: string, scope: ReadonlySet<string>, ref: unknown) {
    const r = (await c.query("select * from provider_site_reservations where org_id=$1 and id=$2 and kind='APPOINTMENT' for update", [orgId, ident(ref, "appointmentRef")])).rows[0];
    if (!r || !scope.has(r.branch_id)) throw notFound("appointment");
    return r as Rec;
  }
  const trace = (c: Tx, orgId: string, action: string, id: string) => audit(c, orgId, "kiorly-provider-site", action, "provider-site-reservation", id, {});

  const contactOf = (v: unknown, required: boolean) => {
    if ((v === undefined || v === null) && !required) return null;
    const o = obj(v, "contact"); return { name: str(o.name, "contact.name", 120), phone: str(o.phone, "contact.phone", 40) };
  };
  const ownerOf = (v: unknown) => sha(str(v, "ownerRef", 200)).slice(0, 40);

  async function replay(c: Tx, orgId: string, key: string, hash: string) {
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [`site-req:${orgId}:${key}`]);
    const r = (await c.query("select * from provider_site_reservations where org_id=$1 and request_key=$2", [orgId, key])).rows[0];
    if (r && r.request_hash !== hash) throw new DomainError("IDEMPOTENCY_KEY_REUSED", "this request key was used for a different request");
    return r as Rec | undefined;
  }
  async function capOwner(c: Tx, orgId: string, owner: string) {
    // Contact details of lapsed holds are not kept: the request never happened.
    await c.query("update provider_site_reservations set contact=null where org_id=$1 and state='HELD' and hold_expires_at <= $2 and contact is not null", [orgId, d.now()]);
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [`site-owner:${orgId}:${owner}`]);
    const n = (await c.query("select count(*)::int n from provider_site_reservations where org_id=$1 and owner_ref=$2 and (state='WAITING' or (state='HELD' and hold_expires_at > $3))", [orgId, owner, d.now()])).rows[0].n as number;
    if (n >= MAX_LIVE_PER_OWNER) throw new DomainError("SLOT_UNAVAILABLE", "too many open requests from this visitor");
  }

  async function hold(c: Tx, orgId: string, scope: ReadonlySet<string>, i: Rec) {
    const s = await state(c, orgId); if (!s.profile || !s.flags.has(BOOKING_FLAG)) throw notOffered();
    const requestKey = str(i.requestKey, "requestKey", 200); const branchId = ident(i.branchId, "branchId"); const serviceRef = ident(i.serviceRef, "serviceRef");
    const publicRef = ident(i.clinicianId, "clinicianId"), chairId = ident(i.chairId, "chairId"); const start = new Date(isoDate(i.start, "start")).toISOString(), end = new Date(isoDate(i.end, "end")).toISOString();
    if (list(i.equipmentIds ?? [], "equipmentIds").length) throw bad("equipment is not bookable from the website");
    const owner = ownerOf(i.ownerRef); const contact = contactOf(i.contact, false);
    const hash = sha(JSON.stringify([branchId, serviceRef, publicRef, chairId, start, end, owner]));
    const prior = await replay(c, orgId, requestKey, hash); if (prior) return snapshot(c, orgId, prior);
    const svc = s.profile.services.find((v) => v.serviceRef === serviceRef);
    if (!scope.has(branchId) || !svc || svc.paused || !svc.bookableOnline || serviceRef === "dental_emergency" || !svc.branchIds.includes(branchId)) throw notOffered();
    if (Date.parse(end) - Date.parse(start) !== BOOKABLE[serviceRef]! * 60_000) throw bad("the duration does not match the service");
    const w = openWindow(s, localDate(start, s.cfg.timezone));
    if (start <= d.now() || !w || start < w.start || end > w.end) throw new DomainError("SLOT_UNAVAILABLE", "outside opening hours");
    const who = (await team(c, orgId, localDate(d.now(), s.cfg.timezone))).find((p) => p.publicRef === publicRef);
    if (!who || !(who.data.branchIds as string[]).includes(branchId)) throw new DomainError("SLOT_UNAVAILABLE", "that clinician is not available");
    if (!(await chairsOf(c, orgId)).some((x) => x.id === chairId && x.branch_id === branchId && x.status === "ACTIVE")) throw new DomainError("SLOT_UNAVAILABLE", "that chair is not available");
    await capOwner(c, orgId, owner);
    const id = `site-${randomBytes(12).toString("base64url")}`;
    await assertFree(c, orgId, s, { id, dentistId: who.staffRef, chairId, start, end });
    const minutes = Math.min(Math.max(Math.trunc(Number(i.holdMinutes) || 15), 5), 30);
    const r = (await c.query("insert into provider_site_reservations(org_id,id,request_key,request_hash,kind,branch_id,service_ref,dentist_id,chair_id,starts_at,ends_at,state,hold_expires_at,owner_ref,contact) values($1,$2,$3,$4,'APPOINTMENT',$5,$6,$7,$8,$9,$10,'HELD',$11,$12,$13) returning *",
      [orgId, id, requestKey, hash, branchId, serviceRef, who.staffRef, chairId, start, end, new Date(Date.parse(d.now()) + minutes * 60_000).toISOString(), owner, contact ? JSON.stringify(contact) : null])).rows[0];
    await trace(c, orgId, "SITE_HOLD", id);
    return snapshot(c, orgId, r);
  }

  async function confirm(c: Tx, orgId: string, scope: ReadonlySet<string>, i: Rec) {
    const r = await mine(c, orgId, scope, i.appointmentRef);
    if (r.state === "CONFIRMED" || r.state === "ATTACHED") return snapshot(c, orgId, r);
    const s = await state(c, orgId); if (!s.profile || !s.flags.has(BOOKING_FLAG)) throw notOffered();
    if (r.state !== "HELD" || (r.hold_expires_at as Date).toISOString() <= d.now()) throw new DomainError("INVALID_TRANSITION", "the hold has ended");
    const start = (r.starts_at as Date).toISOString(), end = (r.ends_at as Date).toISOString();
    await assertFree(c, orgId, s, { id: r.id, dentistId: r.dentist_id, chairId: r.chair_id, start, end });
    await d.calendarReserve?.({ orgId, id: r.id, dentistId: r.dentist_id, start, end });
    await c.query("insert into chair_bookings(org_id,id,chair_id,starts_at,ends_at,turnover_minutes,during) values($1,$2,$3,$4,$5,$6,tstzrange($4::timestamptz,$7::timestamptz,'[)'))", [orgId, r.id, r.chair_id, start, end, s.cfg.chairTurnoverMinutes, new Date(Date.parse(end) + s.cfg.chairTurnoverMinutes * 60_000).toISOString()]);
    const n = (await c.query("update provider_site_reservations set state='CONFIRMED', updated_at=now() where org_id=$1 and id=$2 returning *", [orgId, r.id])).rows[0];
    await trace(c, orgId, "SITE_CONFIRM", r.id);
    return snapshot(c, orgId, n);
  }

  /** Releases the slot. Also used by the front desk; an attached appointment is cancelled through the domain's own transition. */
  async function release(c: Tx, orgId: string, r: Rec, actor: string) {
    if (r.state === "CANCELLED") return r;
    if (r.state === "ATTACHED") {
      const a = (await c.query("select appointment from appointments where org_id=$1 and id=$2 for update", [orgId, r.appointment_id])).rows[0]?.appointment as Appointment | undefined;
      if (a && a.state.state !== "CANCELLED") {
        const next = appointmentEvent(a, "cancel", { key: `site-cancel:${r.id}`, actor, at: d.now() });
        await c.query("update appointments set appointment=$3, state=$4, rv=rv+1 where org_id=$1 and id=$2", [orgId, r.appointment_id, JSON.stringify(next), next.state.state]);
        await c.query("update chair_bookings set active=false where org_id=$1 and id=$2", [orgId, r.appointment_id]);
        await c.query("update reminders set state='SKIPPED', reason='APPOINTMENT_CLOSED' where org_id=$1 and appointment_id=$2 and state='PENDING'", [orgId, r.appointment_id]);
      }
    } else await c.query("update chair_bookings set active=false where org_id=$1 and id=$2", [orgId, r.id]);
    return (await c.query("update provider_site_reservations set state='CANCELLED', contact=null, updated_at=now() where org_id=$1 and id=$2 returning *", [orgId, r.id])).rows[0] as Rec;
  }

  async function urgent(c: Tx, orgId: string, scope: ReadonlySet<string>, i: Rec) {
    const s = await state(c, orgId); if (!s.profile) throw notOffered();
    const requestKey = str(i.requestKey, "requestKey", 200); const branchId = ident(i.branchId, "branchId"); const serviceRef = ident(i.serviceRef, "serviceRef");
    const owner = ownerOf(i.ownerRef); const contact = contactOf(i.contact, true)!;
    const hash = sha(JSON.stringify([branchId, serviceRef, owner]));
    const prior = await replay(c, orgId, requestKey, hash); if (prior) return { triageRef: prior.id as string };
    const svc = s.profile.services.find((v) => v.serviceRef === serviceRef);
    if (serviceRef !== "dental_emergency" || !scope.has(branchId) || !svc || svc.paused || !svc.branchIds.includes(branchId)) throw notOffered();
    await capOwner(c, orgId, owner);
    const id = `triage-${randomBytes(12).toString("base64url")}`;
    await c.query("insert into provider_site_reservations(org_id,id,request_key,request_hash,kind,branch_id,service_ref,state,owner_ref,contact) values($1,$2,$3,$4,'URGENT',$5,$6,'WAITING',$7,$8)", [orgId, id, requestKey, hash, branchId, serviceRef, owner, JSON.stringify(contact)]);
    await trace(c, orgId, "SITE_URGENT", id);
    return { triageRef: id };
  }

  /** The signed door. One answer (401) for every authentication failure, 404 when the credential is not configured. */
  async function siteServiceRequest(r: SiteRequest): Promise<unknown> {
    if (!d.providerSite) throw notFound("route");
    if (r.method !== "POST" || !authenticate(r)) throw new DomainError("UNAUTHENTICATED", "signature rejected");
    const action = r.path.slice(SITE_SERVICE_PATH.length) as SiteAction; if (!ACTIONS.includes(action)) throw notFound("route");
    let body: Rec; try { body = obj(JSON.parse(r.rawBody), "body"); } catch { throw bad("body must be a JSON object"); }
    const orgId = ident(body.orgRef, "orgRef"); const scope = new Set(idents(body.branchIds, "branchIds")); if (!scope.size) throw bad("branchIds is required");
    return d.db.tenant(orgId, async (c) => {
      if (!(await c.query("select 1 from organizations where id=$1", [orgId])).rowCount) throw notOffered();
      if (action === "facility") return facility(c, orgId, scope);
      if (action === "resources") return resources(c, orgId, scope, body);
      if (action === "hold") return hold(c, orgId, scope, body);
      if (action === "confirm") return confirm(c, orgId, scope, body);
      if (action === "urgent") return urgent(c, orgId, scope, body);
      const row = await mine(c, orgId, scope, body.appointmentRef);
      if (action === "cancel") { const n = await release(c, orgId, row, "kiorly-provider-site"); await trace(c, orgId, "SITE_CANCEL", row.id); return snapshot(c, orgId, n); }
      return snapshot(c, orgId, row);
    });
  }

  // ───────────── practice staff ─────────────
  const profileGet = op({ name: "provider-site-profile-get", perm: ["dental.admin"] }, async (x) => ({
    profile: (await x.c.query("select data from provider_site_profiles where org_id=$1", [x.orgId])).rows[0]?.data ?? null,
    listings: (await x.c.query("select staff_ref, public_ref, data, consented_at, withdrawn_at from provider_site_listings where org_id=$1 order by staff_ref", [x.orgId])).rows.map((r) => ({ staffRef: r.staff_ref, publicRef: r.public_ref, ...r.data, withdrawn: !!r.withdrawn_at })),
    live: x.flags.has(PORTAL_FLAG),
  }));
  const profileSave = op({ name: "provider-site-profile-save", perm: ["dental.admin"], write: true, flag: PORTAL_FLAG, entity: "provider-site" }, async (x, i: Rec) => {
    const branches = new Set((await x.c.query("select distinct branch_id from chairs where org_id=$1", [x.orgId])).rows.map((r) => r.branch_id as string));
    const data = validateProfile(i, branches);
    await x.c.query("insert into provider_site_profiles(org_id,data,updated_by) values($1,$2,$3) on conflict (org_id) do update set data=$2, updated_by=$3, updated_at=now()", [x.orgId, JSON.stringify(data), x.p.userId]);
    return { id: x.orgId, profile: data };
  });
  /** Consent to be listed is given by the practitioner for themself only; nobody can give it for someone else. */
  const myListing = op({ name: "provider-site-my-listing", perm: ["dental.treat", "dental.sign", "dental.plan"], write: true, entity: "provider-site-listing" }, async (x, i: Rec) => {
    if (x.p.role !== "STAFF") throw new DomainError("FORBIDDEN", "only the practitioner gives this consent");
    if (i.listed !== true) { await x.c.query("update provider_site_listings set withdrawn_at=$3 where org_id=$1 and staff_ref=$2 and withdrawn_at is null", [x.orgId, x.p.userId, x.now]); return { id: x.p.userId, listed: false }; }
    if (!x.flags.has(PORTAL_FLAG)) throw new DomainError("FEATURE_DISABLED", `${PORTAL_FLAG} is off for this practice`);
    const data = { name: i18n(i.name, "name", 120), role: str(i.role ?? "DENTIST", "role", 60), specialties: list(i.specialties ?? [], "specialties", 20).map((v) => str(v, "specialties", 60)), languages: list(i.languages ?? [], "languages", 10).map((v) => str(v, "languages", 10)), branchIds: idents(i.branchIds, "branchIds") };
    await x.c.query("insert into provider_site_listings(org_id,staff_ref,public_ref,data,consented_at) values($1,$2,$3,$4,$5) on conflict (org_id,staff_ref) do update set data=$4, consented_at=$5, withdrawn_at=null", [x.orgId, x.p.userId, `pr-${randomBytes(9).toString("base64url")}`, JSON.stringify(data), x.now]);
    return { id: x.p.userId, listed: true };
  });
  const listingWithdraw = op({ name: "provider-site-listing-withdraw", perm: ["dental.admin"], write: true, entity: "provider-site-listing" }, async (x, i: Rec) => {
    const staffRef = ident(i.staffRef, "staffRef");
    await x.c.query("update provider_site_listings set withdrawn_at=$3 where org_id=$1 and staff_ref=$2 and withdrawn_at is null", [x.orgId, staffRef, x.now]);
    return { id: staffRef, listed: false };
  });
  const reservations = op({ name: "provider-site-reservations", perm: ["dental.front_desk", "dental.admin"], audit: true, entity: "provider-site-reservation" }, async (x) => ({
    items: (await x.c.query("select id, kind, branch_id, service_ref, dentist_id, chair_id, starts_at, ends_at, state, hold_expires_at, contact, appointment_id, created_at from provider_site_reservations where org_id=$1 and (state in ('CONFIRMED','WAITING') or (state='HELD' and hold_expires_at > $2)) order by created_at limit 200", [x.orgId, x.now])).rows,
  }));
  const reservationClose = op({ name: "provider-site-reservation-close", perm: ["dental.front_desk", "dental.admin"], write: true, entity: "provider-site-reservation" }, async (x, i: Rec) => {
    const r = (await x.c.query("select * from provider_site_reservations where org_id=$1 and id=$2 for update", [x.orgId, ident(i.reservationId, "reservationId")])).rows[0]; if (!r) throw notFound("reservation");
    if (r.kind === "URGENT") { await x.c.query("update provider_site_reservations set state='HANDLED', contact=null, updated_at=now() where org_id=$1 and id=$2", [x.orgId, r.id]); return { id: r.id, state: "HANDLED" }; }
    return { id: r.id, state: (await release(x.c, x.orgId, r, x.p.userId)).state };
  });
  return { siteServiceRequest, siteProfileGet: profileGet, siteProfileSave: profileSave, siteMyListing: myListing, siteListingWithdraw: listingWithdraw, siteReservations: reservations, siteReservationClose: reservationClose };
}
