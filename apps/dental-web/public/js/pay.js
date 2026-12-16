/**
 * S04 pay-by-link page (public, no sign-in). The link's fragment (#org/link.secret) never reaches a server log or a Referer. It shows the practice, the invoice
 * number and the amount due, and starts a Kiorly Pay payment for that invoice only; the checkout is a redirect to an allowed Kiorly Pay host.
 */
import { selectable, setRollout, readDevice, choose, dirOf, intl, mountLanguageMenu, langLabel } from "./locale.js";
import { PAY_FR, PAY_ES, PAY_HELD } from "./pay-i18n.js";
const T = {
  ar: { title: "الدفع", invalid: "رابط الدفع غير صالح أو انتهت صلاحيته.", off: "الدفع الإلكتروني غير متاح لهذه العيادة.", due: "المبلغ المستحق", invoice: "فاتورة", practice: "العيادة", until: "صالح حتى", pay: "ادفع بالبطاقة", working: "جارٍ تجهيز الدفع…", fail: "تعذّر بدء الدفع. حاول مرة أخرى.", nothing: "لا يوجد مبلغ مستحق على هذه الفاتورة.", lang: "English" },
  en: { title: "Payment", invalid: "This payment link is not valid or has expired.", off: "Online payment is not available for this practice.", due: "Amount due", invoice: "Invoice", practice: "Practice", until: "Valid until", pay: "Pay by card", working: "Preparing the payment…", fail: "The payment could not start. Please try again.", nothing: "Nothing is due on this invoice.", lang: "العربية" },
};
let lang = "ar"; // chosen in start(): the saved choice when it is selectable, else Arabic as before
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k === "onclick") e.addEventListener("click", v); else e.setAttribute(k, v); e.append(...kids); return e; };
const [org = "", token = ""] = decodeURIComponent(location.hash.slice(1)).split("/");
const api = (path, body) => fetch(`/v1/public/pay-links/${encodeURIComponent(org)}/${encodeURIComponent(token)}${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) }));
/** French and Spanish wording is held (financial, not natively approved): the page then shows English and says so in its lang attribute. */
const shown = () => ((lang === "fr" || lang === "es") && PAY_HELD ? "en" : lang);
const words = () => (lang === "fr" && !PAY_HELD ? { ...T.en, ...PAY_FR } : lang === "es" && !PAY_HELD ? { ...T.en, ...PAY_ES } : T[shown()]);
const money = (minor, cur) => new Intl.NumberFormat(intl(shown(), lang === "ar" ? "ar-EG" : "en-GB"), { style: "currency", currency: cur }).format(minor / 100);
const attempt = (() => { try { const k = sessionStorage.getItem(`kd_pay_${token.slice(0, 12)}`); if (k) return k; const n = crypto.randomUUID(); sessionStorage.setItem(`kd_pay_${token.slice(0, 12)}`, n); return n; } catch { return crypto.randomUUID(); } })();

async function render() {
  const t = words(); document.documentElement.lang = shown(); document.documentElement.dir = dirOf(shown()); document.title = `Kiorly Dental · ${t.title}`; $("#pay-h").textContent = t.title;
  const box = $("#box"); box.replaceChildren(); box.hidden = true; const status = $("#status");
  const r = await api("");
  if (!r.ok) { status.textContent = r.status === 403 ? t.off : t.invalid; return; }
  status.textContent = ""; const d = r.body;
  const dl = el("dl", { class: "kv" }, el("dt", {}, t.practice), el("dd", {}, d.practice), el("dt", {}, t.invoice), el("dd", {}, d.invoiceNumber), el("dt", {}, t.due), el("dd", {}, el("strong", {}, money(d.balanceMinor, d.currency))), el("dt", {}, t.until), el("dd", {}, new Date(d.expiresAt).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB")));
  const btn = el("button", { class: "btn block", type: "button", onclick: async () => {
    btn.disabled = true; status.textContent = t.working;
    const s = await api("/start", { method: "card", channel: "web", attemptKey: attempt });
    const url = s.body?.nextAction?.type === "redirect" ? s.body.nextAction.url : null;
    if (s.ok && url && /^https:\/\//.test(url)) { location.assign(url); return; }
    status.textContent = s.body?.code === "NOTHING_DUE" ? t.nothing : t.fail; btn.disabled = false;
  } }, t.pay);
  box.append(dl, btn); box.hidden = false;
}
async function start() {
  try { const r = await fetch("/v1/auth/config", { signal: AbortSignal.timeout(2000) }); if (r.ok) setRollout((await r.json()).i18n); } catch { /* Arabic and English only */ }
  const dev = readDevice(); lang = dev && selectable().includes(dev) ? dev : "ar";
  const lb = el("button", { class: "btn ghost sm", type: "button" });
  document.querySelector(".login-card").append(lb);
  // the attempt key above is per link, not per language: switching language never starts a second payment
  mountLanguageMenu(lb, { current: () => lang, label: () => langLabel(lang), announce: true, onChoose: async (id) => { const c = choose(id); if (c) { lang = c; await render(); } } });
  await render();
}
start();
