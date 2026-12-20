import { one, type Db } from "../db.js";

/**
 * Called inside the transaction that settles a shop payment (succeeded, failed or cancelled), so whatever the payment
 * was for (a menu order, event tickets) is updated atomically with it. Modules are imported lazily to avoid cycles.
 */
export async function afterPaymentSettled(db: Db, paymentId: string): Promise<void> {
  const p = await one(db, `SELECT id, purpose, purpose_id, status, receipt, amount FROM shop_payments WHERE id=$1`, [paymentId]);
  if (!p || p.purpose === "pay" || !p.purpose_id) return;
  if (p.purpose === "order") {
    const { onOrderPayment } = await import("./menu.js");
    await onOrderPayment(db, p);
  } else if (p.purpose === "tickets") {
    const { onTicketPayment } = await import("./tickets.js");
    await onTicketPayment(db, p);
  }
}
