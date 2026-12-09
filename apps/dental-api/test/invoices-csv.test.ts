// Invoice CSV export goes through the shared @kiorex/engines csvWriter (R12): formula injection, RFC 4180 escaping, UTF-8 + BOM, exact money.
import test from "node:test";
import assert from "node:assert/strict";
import { draftInvoice, issueInvoice } from "@kiorly/dental-domain";
import { invoicesCsv } from "../src/money.ts";

const inv = (patientRef: string) => issueInvoice(draftInvoice({ id: "i1", number: "INV-000001", patientRef, currency: "EGP", lines: [{ code: "KD-EXAM", label: "Exam", qty: 1, unitMinor: 150050, discountMinor: 0 } as never], at: "2027-02-01T00:00:00.000Z", by: "u" }), "2027-02-01T00:00:00.000Z");
const row = (patientRef: string, number = "INV-000001") => ({ number, created_at: new Date("2027-02-01T10:00:00Z"), patient_ref: patientRef, invoice: inv(patientRef) });

test("invoice CSV: UTF-8 BOM, CRLF, header and exact integer minor-unit money", () => {
  const csv = invoicesCsv([row("p1")]);
  assert.equal(csv.charCodeAt(0), 0xfeff, "BOM so Excel opens Arabic text");
  const lines = csv.slice(1).split("\r\n");
  assert.equal(lines[0], "number,date,patient_ref,status,currency,total_minor,paid_minor,balance_minor");
  assert.match(lines[1]!, /^INV-000001,2027-02-01,p1,UNPAID,EGP,150050,0,150050$/);
});

test("invoice CSV: formula-leading cells are neutralised (= + - @ tab CR) and never left executable", () => {
  for (const evil of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"]) {
    const cells = invoicesCsv([row(evil)]).slice(1).split("\r\n")[1]!;
    const field = cells.split(",")[2]!;
    assert.ok(!/^"?[=+\-@\t\r]/.test(field), `field not neutralised for ${JSON.stringify(evil)}: ${field}`);
  }
});

test("invoice CSV: quotes are doubled, commas and line breaks stay inside one quoted field, Arabic is preserved", () => {
  const csv = invoicesCsv([row('say "hi", مريض\nline2')]);
  assert.match(csv, /"say ""hi"", مريض\nline2"/);
  assert.equal(csv.slice(1).split("\r\n").filter(Boolean).length >= 2, true);
});

test("invoice CSV: no rows is a header-only document", () => {
  assert.equal(invoicesCsv([]), "﻿number,date,patient_ref,status,currency,total_minor,paid_minor,balance_minor\r\n");
});
