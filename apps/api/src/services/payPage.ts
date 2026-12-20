import { formatKes, MPESA_MAX_AMOUNT, type PayPayload } from "@qr/shared";

/** HTML for the customer side of a Pay code. Works without JavaScript on any phone browser. */

const esc = (s: unknown) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

export const PAY_CSS = `
form{margin:0}label.f{display:block;font-weight:600;color:var(--a);margin:16px 0 6px}
input.in{width:100%;border:1.5px solid #d1d5db;border-radius:12px;padding:14px;font:inherit;font-size:1.1rem;background:#fff}
input.in:focus{outline:none;border-color:var(--c);box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 20%,transparent)}
.amt{display:flex;align-items:center;border:1.5px solid #d1d5db;border-radius:12px;background:#fff}.amt:focus-within{border-color:var(--c)}
.amt span{padding:0 4px 0 14px;font-weight:700;color:#6b7280}.amt input{border:0;flex:1;padding:14px 14px 14px 4px;font:inherit;font-size:1.4rem;font-weight:700;min-width:0;background:transparent}.amt input:focus{outline:none}
.big{font-size:2.2rem;font-weight:800;color:var(--a);margin:8px 0 2px;letter-spacing:-.5px}
.mp{display:inline-flex;align-items:center;gap:6px;background:#e8f5e9;color:#166534;border-radius:99px;padding:4px 12px;font-size:.8rem;font-weight:700}
.err{color:#b91c1c;font-size:.85rem;margin-top:6px}.bad{border-color:#f87171!important}
.alert{background:#fef2f2;color:#991b1b;border-radius:12px;padding:12px 14px;margin-bottom:14px;font-size:.9rem}
button.btn{display:block;width:100%;border:0;background:#16a34a;color:#fff;padding:16px;border-radius:12px;font:inherit;font-weight:700;font-size:1.05rem;cursor:pointer;margin-top:18px}
.small{color:#6b7280;font-size:.8rem;line-height:1.5;margin-top:12px}.hint{color:#6b7280;font-size:.8rem;margin-top:4px}
.manual{background:#f8fafc;border-radius:12px;padding:12px 14px;font-size:.85rem;color:#374151;margin-top:14px}.manual b{color:var(--a)}
.hp{position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden}
.state{text-align:center}.state .icon{font-size:2.6rem;line-height:1;margin-bottom:8px}.ok .icon{color:#16a34a}.no .icon{color:#dc2626}
.spin{width:44px;height:44px;border:4px solid #e5e7eb;border-top-color:#16a34a;border-radius:50%;margin:4px auto 14px;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}
.rcpt{background:#f0fdf4;border-radius:12px;padding:14px;margin-top:14px;text-align:left}.rcpt dt{margin-top:8px}.rcpt dt:first-child{margin-top:0}`;

export interface PayFormState {
  values?: { amount?: string; phone?: string; reference?: string };
  errors?: { amount?: string; phone?: string; reference?: string };
  alert?: string;
}

export interface PayAccountView { accountType: "till" | "paybill"; number: string; defaultReference: string }

function manualHelp(acct: PayAccountView, pay: PayPayload): string {
  const amount = pay.amountMode === "fixed" ? ` Amount <b>${formatKes(pay.amount)}</b>.` : "";
  if (acct.accountType === "till") return `<div class="manual">Prefer to pay yourself? M-Pesa → Lipa na M-Pesa → Buy Goods → Till <b>${esc(acct.number)}</b>.${amount}</div>`;
  return `<div class="manual">Prefer to pay yourself? M-Pesa → Lipa na M-Pesa → Pay Bill → Business no. <b>${esc(acct.number)}</b>${acct.defaultReference ? `, account <b>${esc(acct.defaultReference)}</b>` : ""}.${amount}</div>`;
}

export function payFormBody(code: string, pay: PayPayload, acct: PayAccountView, token: string, state: PayFormState = {}): string {
  const v = state.values ?? {};
  const e = state.errors ?? {};
  const fixed = pay.amountMode === "fixed";
  const amountBlock = fixed
    ? `<div class="meta">Amount to pay</div><div class="big">${formatKes(pay.amount)}</div>`
    : `<label class="f" for="amount">Amount</label>
       <div class="amt${e.amount ? " bad" : ""}"><span>KSh</span><input id="amount" name="amount" inputmode="numeric" pattern="[0-9,]*" autocomplete="off" required value="${esc(v.amount ?? "")}" placeholder="0" aria-describedby="amount-hint"></div>
       <div class="hint" id="amount-hint">${pay.minAmount > 1 || pay.maxAmount < MPESA_MAX_AMOUNT ? `Between ${formatKes(pay.minAmount)} and ${formatKes(pay.maxAmount)}` : "Whole shillings"}</div>
       ${e.amount ? `<div class="err" role="alert">${esc(e.amount)}</div>` : ""}`;
  return `
<section class="card">
  <span class="mp">M-PESA</span>
  <h1 style="margin-top:10px">${esc(pay.title)}</h1>
  ${pay.description ? `<p>${esc(pay.description)}</p>` : ""}
  ${state.alert ? `<div class="alert" role="alert">${esc(state.alert)}</div>` : ""}
  <form method="post" action="/r/${esc(code)}/pay" accept-charset="utf-8" novalidate>
    <input type="hidden" name="t" value="${esc(token)}">
    <div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
    ${amountBlock}
    <label class="f" for="phone">Your M-Pesa phone number</label>
    <input class="in${e.phone ? " bad" : ""}" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="0712 345 678" value="${esc(v.phone ?? "")}">
    ${e.phone ? `<div class="err" role="alert">${esc(e.phone)}</div>` : ""}
    ${pay.askReference ? `<label class="f" for="reference">${esc(pay.referenceLabel || "Reference")}${pay.referenceRequired ? "" : ` <span class="hint">(optional)</span>`}</label>
      <input class="in${e.reference ? " bad" : ""}" id="reference" name="reference" maxlength="20" autocomplete="off" value="${esc(v.reference ?? "")}"${pay.referenceRequired ? " required" : ""}>
      ${e.reference ? `<div class="err" role="alert">${esc(e.reference)}</div>` : ""}` : ""}
    <button class="btn" type="submit">${fixed ? `Pay ${formatKes(pay.amount)}` : "Pay with M-Pesa"}</button>
  </form>
  <p class="small">You'll get an M-Pesa prompt on your phone. Check the name and amount, then enter your PIN. Nobody here ever sees your PIN.</p>
  ${manualHelp(acct, pay)}
</section>`;
}

export interface PayStatusView { status: string; amount: number; receipt: string | null; reference: string | null; resultDesc: string | null; createdAt: Date; completedAt: Date | null }

const eat = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().replace("T", " ").slice(0, 16) + " EAT";

/** Pending pages reload themselves every few seconds (meta refresh), so no script is needed. */
export function payStatusBody(code: string, pay: PayPayload, p: PayStatusView): { body: string; refresh: number | null } {
  const again = `<a class="btn alt" href="/r/${esc(code)}">Try again</a>`;
  if (p.status === "succeeded") {
    return {
      refresh: null,
      body: `<section class="card state ok"><div class="icon" aria-hidden="true">✓</div><h1>Payment received</h1>
        <p>${esc(pay.thankYouMessage || `Thank you for paying ${pay.title}.`)}</p>
        <dl class="rcpt"><dt>Amount</dt><dd>${formatKes(p.amount)}</dd><dt>Paid to</dt><dd>${esc(pay.title)}</dd>
        ${p.receipt ? `<dt>M-Pesa receipt</dt><dd>${esc(p.receipt)}</dd>` : ""}${p.reference ? `<dt>${esc(pay.referenceLabel || "Reference")}</dt><dd>${esc(p.reference)}</dd>` : ""}
        <dt>Time</dt><dd>${esc(eat(p.completedAt ?? p.createdAt))}</dd></dl>
        <p class="small">Show this screen to the cashier if asked. Your M-Pesa SMS is your official receipt.</p></section>`,
    };
  }
  if (p.status === "pending") {
    const waited = Date.now() - p.createdAt.getTime();
    return {
      refresh: waited > 5 * 60_000 ? null : 4,
      body: `<section class="card state"><div class="spin" role="status" aria-label="Waiting for payment"></div><h1>Check your phone</h1>
        <p>Enter your M-Pesa PIN to pay <b>${formatKes(p.amount)}</b> to ${esc(pay.title)}. This page updates by itself.</p>
        ${waited > 75_000 ? `<p class="small">No prompt? Make sure your phone is on and unlocked, then try again.</p>${again}` : ""}</section>`,
    };
  }
  const cancelled = p.status === "cancelled";
  return {
    refresh: null,
    body: `<section class="card state no"><div class="icon" aria-hidden="true">✕</div><h1>${cancelled ? "Payment not completed" : "Payment failed"}</h1>
      <p>${esc(cancelled ? "The M-Pesa request was cancelled or timed out. No money was taken." : friendlyFailure(p.resultDesc))}</p>${again}</section>`,
  };
}

function friendlyFailure(desc: string | null): string {
  const d = (desc ?? "").toLowerCase();
  if (d.includes("insufficient") || d.includes("balance")) return "Your M-Pesa balance wasn't enough for this payment. No money was taken.";
  if (d.includes("pin") || d.includes("initiator")) return "The PIN was not accepted. No money was taken.";
  if (d.includes("mismatch")) return "The amount didn't match. Please ask the cashier before paying again.";
  return "M-Pesa couldn't complete the payment. No money was taken.";
}
