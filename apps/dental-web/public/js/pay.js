/**
 * S04 pay-by-link page (public, no sign-in). The link's fragment (#org/link.secret) never reaches a server log or a Referer. It shows the practice, the invoice
 * number and the amount due, and starts a Kiorly Pay payment for that invoice only; the checkout is a redirect to an allowed Kiorly Pay host.
 */
const T = {
  ar: { title: "الدفع", invalid: "رابط الدفع غير صالح أو انتهت صلاحيته.", off: "الدفع الإلكتروني غير متاح لهذه العيادة.", due: "المبلغ المستحق", invoice: "فاتورة", practice: "العيادة", until: "صالح حتى", pay: "ادفع بالبطاقة", working: "جارٍ تجهيز الدفع…", fail: "تعذّر بدء الدفع. حاول مرة أخرى.", nothing: "لا يوجد مبلغ مستحق على هذه الفاتورة.", lang: "English" },
  en: { title: "Payment", invalid: "This payment link is not valid or has expired.", off: "Online payment is not available for this practice.", due: "Amount due", invoice: "Invoice", practice: "Practice", until: "Valid until", pay: "Pay by card", working: "Preparing the payment…", fail: "The payment could not start. Please try again.", nothing: "Nothing is due on this invoice.", lang: "العربية" },
};
let lang = (() => { try { return localStorage.getItem("kd_lang") === "en" ? "en" : "ar"; } catch { return "ar"; } })();
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k === "onclick") e.addEventListener("click", v); else e.setAttribute(k, v); e.append(...kids); return e; };
const [org = "", token = ""] = decodeURIComponent(location.hash.slice(1)).split("/");
const api = (path, body) => fetch(`/v1/public/pay-links/${encodeURIComponent(org)}/${encodeURIComponent(token)}${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) }));
const money = (minor, cur) => new Intl.NumberFormat(lang === "ar" ? "ar-EG" : "en-GB", { style: "currency", currency: cur }).format(minor / 100);
const attempt = (() => { try { const k = sessionStorage.getItem(`kd_pay_${token.slice(0, 12)}`); if (k) return k; const n = crypto.randomUUID(); sessionStorage.setItem(`kd_pay_${token.slice(0, 12)}`, n); return n; } catch { return crypto.randomUUID(); } })();

async function render() {
  const t = T[lang]; document.documentElement.lang = lang; document.documentElement.dir = lang === "ar" ? "rtl" : "ltr"; document.title = `Kiorly Dental · ${t.title}`; $("#pay-h").textContent = t.title;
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
const lb = el("button", { class: "btn ghost sm", type: "button", lang: lang === "ar" ? "en" : "ar", onclick: () => { lang = lang === "ar" ? "en" : "ar"; try { localStorage.setItem("kd_lang", lang); } catch { /* blocked */ } lb.textContent = T[lang].lang; lb.lang = lang === "ar" ? "en" : "ar"; render(); } }, T[lang].lang);
document.querySelector(".login-card").append(lb);
render();
