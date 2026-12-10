import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { dryRunMapping } from "@kiorex/contracts";
import { dentalIdentityRecords } from "../src/identity-adoption.ts";
import { createWorld } from "./helpers.ts";
import type { World } from "./helpers.ts";

let w: World;
before(async () => {
  w = await createWorld();
  await w.db.system(async (c) => {
    await c.query("insert into organizations(id,name,structure) values('org-a','Synthetic','INDEPENDENT_ORGANIZATION')");
    await c.query("insert into staff_links(org_id,id,role,display_name,passport_sub,status,invited_by) values('org-a','s1','dentist','A','sub-1','ACTIVE','x'),('org-a','s2','assistant','B',null,'ACTIVE','x')");
  });
  await w.db.tenant("org-a", (c) => c.query("insert into vertical_records(org_id,kind,id,data) values('org-a','credential','c1',$1)", [{ credentialId: "c1", staffRef: "s1", kind: "PROFESSIONAL_LICENCE", issuer: "ISSUER", number: "N-1", status: "VERIFIED", expiresOn: "2028-01-02" }]));
});
after(async () => { await w?.close(); });

test("records come from the practice's own rows, and the report stands alone", async () => {
  const r = await dentalIdentityRecords(w.db, "kx");
  assert.deepEqual(r.map((x) => [x.kind, x.localId]), [["ORGANIZATION", "org-a"], ["PRACTITIONER", "s1"]]);
  assert.deepEqual(r[1]!.licences, [{ authority: "ISSUER", number: "N-1", validTo: "2028-01-02" }]);
  assert.deepEqual(r[1]!.account, { issuer: "kx", subject: "sub-1" });
  assert.ok((await dryRunMapping(r)).proposals.every((p) => p.state === "UNMAPPED"));
});
