import { vi } from "vitest";
import { getApp } from "./helpers.js";
import { resetShopDarajaTokens } from "../src/services/shopPayments.js";

/** Stand-in for Safaricom's Daraja API: records every call and answers like the sandbox. Install in beforeEach. */
export interface DarajaCall { url: string; body: any }
export const daraja = {
  calls: [] as DarajaCall[],
  queryResult: { ResultCode: "0", ResultDesc: "The service request is processed successfully." } as Record<string, string>,
  pushFails: false,
  /** Non-Daraja requests (e.g. SMS providers) can be answered by a test. */
  other: null as null | ((url: string, init: any) => Promise<Response> | Response),
};
let seq = 0;

export function installDaraja() {
  daraja.calls = [];
  daraja.queryResult = { ResultCode: "0", ResultDesc: "The service request is processed successfully." };
  daraja.pushFails = false;
  daraja.other = null;
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const u = String(url);
    if (!u.includes("safaricom.co.ke")) return daraja.other ? daraja.other(u, init) : realFetch(url, init);
    daraja.calls.push({ url: u, body: init?.body ? JSON.parse(init.body) : null });
    const json = (o: object, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (u.includes("/oauth/")) return json({ access_token: `tok_${seq}`, expires_in: "3599" });
    if (u.includes("/stkpush/v1/processrequest")) {
      if (daraja.pushFails) return json({ errorMessage: "Bad Request - Invalid PhoneNumber" }, 400);
      return json({ MerchantRequestID: `m_${++seq}`, ResponseCode: "0", CheckoutRequestID: `ws_CO_${++seq}_${Date.now()}`, CustomerMessage: "Success. Request accepted for processing" });
    }
    if (u.includes("/stkpushquery/")) return json(daraja.queryResult);
    return new Response("{}", { status: 404 });
  });
}
export function uninstallDaraja() {
  vi.unstubAllGlobals();
  resetShopDarajaTokens();
}

export const TILL = { name: "Main till", environment: "sandbox", accountType: "till", businessShortCode: "174379", tillNumber: "600980", consumerKey: "shop-key-ABCD", consumerSecret: "shop-secret-1", passkey: "shop-passkey-xyz" };

/** Daraja's result callback for a shop STK push. */
export async function darajaCallback(token: string, checkoutId: string, resultCode: number, items: { Name: string; Value: unknown }[] = []) {
  const app = await getApp();
  return app.inject({
    method: "POST", url: `/api/v1/webhooks/shop-mpesa/${token}`,
    payload: { Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: checkoutId, ResultCode: resultCode, ResultDesc: resultCode === 0 ? "ok" : "Request cancelled by user", ...(items.length ? { CallbackMetadata: { Item: items } } : {}) } } },
  });
}

let ipN = 0;
export const freshIp = () => `10.${20 + Math.floor(++ipN / 62000)}.${Math.floor(ipN / 250) % 250}.${(ipN % 250) + 1}`;

/** POST a public urlencoded form as a phone browser would (repeat keys by passing arrays). */
export async function postForm(url: string, fields: Record<string, string | string[]>, opts: { ip?: string; cookie?: string } = {}) {
  const app = await getApp();
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  return app.inject({ method: "POST", url, headers: { "content-type": "application/x-www-form-urlencoded", ...(opts.cookie ? { cookie: opts.cookie } : {}) }, payload: p.toString(), remoteAddress: opts.ip ?? freshIp() });
}
export async function getPage(url: string, opts: { ip?: string; cookie?: string } = {}) {
  const app = await getApp();
  return app.inject({ method: "GET", url, headers: opts.cookie ? { cookie: opts.cookie } : {}, remoteAddress: opts.ip ?? freshIp() });
}
/** "name=value" for every Set-Cookie on a response, ready to send back. */
export const cookiesOf = (r: { headers: Record<string, unknown> }) => {
  const sc = r.headers["set-cookie"];
  return (Array.isArray(sc) ? sc : sc ? [String(sc)] : []).map((c) => c.split(";")[0]).join("; ");
};
