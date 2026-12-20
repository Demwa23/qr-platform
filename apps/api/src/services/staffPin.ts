import { STAFF_PIN_RE } from "@qr/shared";
import { one, system, type Db } from "../db.js";
import { badRequest } from "../errors.js";
import { hashPassword, verifyPassword } from "../security.js";
import { ipHash, signForm, verifyForm } from "./publicKit.js";

/**
 * A code's staff PIN lets counter or gate staff act on a customer's phone (add a loyalty stamp, admit a ticket,
 * log a stock movement) without signing in. Stored as a scrypt hash; wrong guesses lock the PIN for 15 minutes.
 */

export async function setStaffPin(db: Db, qr: { id: string; org_id: string }, pin: string | null, userId: string | null): Promise<void> {
  if (pin === null) { await db.query(`DELETE FROM qr_staff_pins WHERE qr_id=$1`, [qr.id]); return; }
  if (!STAFF_PIN_RE.test(pin)) throw badRequest("The staff PIN must be 4 to 8 digits");
  if (/^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) throw badRequest("Choose a PIN that is harder to guess than repeated or consecutive digits");
  await db.query(
    `INSERT INTO qr_staff_pins (qr_id, org_id, pin_hash, updated_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (qr_id) DO UPDATE SET pin_hash=EXCLUDED.pin_hash, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [qr.id, qr.org_id, await hashPassword(pin), userId]);
}

export async function staffPinInfo(db: Db, qrId: string): Promise<{ set: boolean; updatedAt: string | null }> {
  const r = await one(db, `SELECT updated_at FROM qr_staff_pins WHERE qr_id=$1`, [qrId]);
  return { set: !!r, updatedAt: r ? new Date(r.updated_at).toISOString() : null };
}

/** Failed guesses per code in 15 minutes before the PIN locks (for everyone; staff can still use the dashboard). */
export const PIN_MAX_FAILS = 8;

export type PinCheck = "ok" | "wrong" | "locked" | "unset";

export async function checkStaffPin(qrId: string, pin: string, ip: string): Promise<PinCheck> {
  return system(async (db) => {
    const row = await one(db, `SELECT pin_hash FROM qr_staff_pins WHERE qr_id=$1`, [qrId]);
    if (!row) return "unset";
    const fails = (await one(db, `SELECT count(*)::int AS n FROM qr_pin_failures WHERE qr_id=$1 AND created_at > now() - interval '15 minutes'`, [qrId]))!.n;
    if (fails >= PIN_MAX_FAILS) return "locked";
    if (STAFF_PIN_RE.test(pin) && (await verifyPassword(pin, row.pin_hash))) return "ok";
    await db.query(`INSERT INTO qr_pin_failures (qr_id, ip_hash) VALUES ($1,$2)`, [qrId, ipHash("pin", ip)]);
    await db.query(`DELETE FROM qr_pin_failures WHERE created_at < now() - interval '1 day'`);
    return fails + 1 >= PIN_MAX_FAILS ? "locked" : "wrong";
  });
}

export const pinMessage = (r: PinCheck) =>
  r === "locked" ? "Too many wrong PINs. The staff PIN is locked for 15 minutes; use the dashboard instead."
    : r === "unset" ? "No staff PIN is set for this code yet. The owner can set one on the dashboard."
      : "That PIN isn't right.";

/**
 * After a correct PIN on a label page, staff get a short session (cookie) so they can make several updates without
 * typing the PIN each time. It is tied to the PIN's version: changing or removing the PIN ends every session.
 */
export const STAFF_SESSION_HOURS = 8;
async function pinVersion(qrId: string): Promise<string | null> {
  const r = await system((db) => one(db, `SELECT updated_at FROM qr_staff_pins WHERE qr_id=$1`, [qrId]));
  return r ? String(new Date(r.updated_at).getTime()) : null;
}
export async function staffSessionToken(qrId: string, code: string): Promise<string | null> {
  const v = await pinVersion(qrId);
  return v ? signForm(`staff|${v}`, code) : null;
}
export async function staffSessionValid(qrId: string, code: string, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const v = await pinVersion(qrId);
  return !!v && verifyForm(`staff|${v}`, code, token, { minMs: 0, maxMs: STAFF_SESSION_HOURS * 3600_000 }) === "ok";
}
