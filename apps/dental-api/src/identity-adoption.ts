/**
 * Canonical identity adoption (Universal Identity Framework). Describes Dental records in the shared contract shape.
 * Read only: Dental ids stay authoritative and nothing is linked or written.
 * Report: node src/identity-adoption.ts [--org <id>] prints mapping keys and counts only (no names, no registration numbers).
 */
import { dryRunMapping, licences, type LocalIdentityRecord } from "@kiorly/contracts";
import { Db } from "./db.ts";
import { registryResolver } from "./identity-resolver.ts";
import { withKiorlyEnv } from "./env-alias.ts";

const rec = (r: Omit<LocalIdentityRecord, "contractVersion" | "product">): LocalIdentityRecord => ({ contractVersion: "1", product: "DENTAL", ...r });
const PROFESSIONAL = ["PROFESSIONAL_LICENCE", "SYNDICATE_REGISTRATION"];
const CLINICAL_ROLE = /dentist|hygien/i;

/** `issuer` is the Passport issuer; without it account subjects are left out. Each organisation is read under its own row level security. */
export async function dentalIdentityRecords(db: Db, issuer?: string, orgId?: string): Promise<LocalIdentityRecord[]> {
  const orgs = (await db.system((c) => c.query("select id, name, country from organizations where $1::text is null or id=$1 order by id", [orgId ?? null]))).rows;
  const out: LocalIdentityRecord[] = [];
  for (const o of orgs) await db.tenant(o.id, async (c) => {
    const market: string = o.country;
    out.push(rec({ kind: "ORGANIZATION", localOrgId: o.id, localId: o.id, market, nameEn: o.name, licences: [] }));
    const links = (await c.query("select id, role, display_name, passport_sub from staff_links where org_id=$1 and status<>'REVOKED' order by id", [o.id])).rows;
    // dates as text: a `date` column read as a JS Date shifts by the machine's time zone
    const creds = (await c.query("select data->>'staffRef' as staff_ref, data->>'issuer' as issuer, data->>'number' as number, data->>'expiresOn' as expires_on from vertical_records where org_id=$1 and kind='credential' and data->>'kind'=any($2) and data->>'status'<>'REVOKED' order by data->>'credentialId'", [o.id, PROFESSIONAL])).rows;
    // Dental records no branch registry (chairs carry a free branch id), so no branches are described; a credential's staff reference may be the link id or the Passport subject
    const refOf = (ref: string) => links.find((l) => l.id === ref || l.passport_sub === ref)?.id ?? ref;
    const staff = new Set<string>([...links.filter((l) => CLINICAL_ROLE.test(l.role)).map((l) => l.id), ...creds.map((x) => refOf(x.staff_ref))]);
    for (const id of [...staff].sort()) {
      const l = links.find((x) => x.id === id);
      out.push(rec({
        kind: "PRACTITIONER", localOrgId: o.id, localId: id, market, nameEn: l?.display_name ?? undefined, classification: l?.role,
        licences: creds.filter((x) => refOf(x.staff_ref) === id).flatMap((x) => licences(x.issuer, x.number, x.expires_on)),
        ...(issuer && l?.passport_sub ? { account: { issuer, subject: l.passport_sub } } : {}),
      }));
    }
  });
  return out;
}

if (process.argv[1] === import.meta.filename) {
  const i = process.argv.indexOf("--org");
  const db = new Db(process.env.KD_DATABASE_URL ?? process.env.DATABASE_URL!);
  try { console.log(JSON.stringify(await dryRunMapping(await dentalIdentityRecords(db, withKiorlyEnv(process.env).KIORLY_OIDC_ISSUER, i > 0 ? process.argv[i + 1] : undefined), registryResolver()))); }
  finally { await db.close(); }
}
