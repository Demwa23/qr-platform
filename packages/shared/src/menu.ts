import { z } from "zod";
import { MPESA_MAX_AMOUNT, formatKes } from "./pay.js";

/**
 * Restaurant menu codes. The menu lives in the code's payload (edited like any dynamic code). Guests scan it at the
 * table, pick dishes, send the order to the kitchen and can pay by M-Pesa through the workspace's own Till or Paybill.
 */

export const MENU_ORDERING_MODES = ["off", "table", "pickup"] as const;
export type MenuOrderingMode = (typeof MENU_ORDERING_MODES)[number];
export const MENU_ORDERING_LABELS: Record<MenuOrderingMode, string> = {
  off: "Menu only (no ordering)",
  table: "Table ordering",
  pickup: "Takeaway / pickup orders",
};

export const MENU_PAYMENT_MODES = ["none", "optional", "required"] as const;
export type MenuPaymentMode = (typeof MENU_PAYMENT_MODES)[number];
export const MENU_PAYMENT_LABELS: Record<MenuPaymentMode, string> = {
  none: "Pay at the counter",
  optional: "Guests may pay by M-Pesa when ordering",
  required: "Guests must pay by M-Pesa to order",
};

export const MENU_MAX_SECTIONS = 30;
export const MENU_MAX_ITEMS_PER_SECTION = 100;
/** Most of one dish a guest can order at once. */
export const MENU_MAX_QTY = 20;

const id = z.string().regex(/^[A-Za-z0-9]{3,16}$/, "Invalid id");

export const menuItem = z.object({
  id,
  name: z.string().trim().min(1, "Enter the dish name").max(80),
  description: z.string().trim().max(200).optional().default(""),
  price: z.number({ error: "Enter a price" }).int("Prices are whole shillings").min(0, "Price can't be negative").max(MPESA_MAX_AMOUNT),
  /** Untick when sold out: it stays on the menu but can't be ordered. */
  available: z.boolean().optional().default(true),
});
export type MenuItem = z.infer<typeof menuItem>;

export const menuSection = z.object({
  id,
  name: z.string().trim().min(1, "Enter the section name").max(60),
  items: z.array(menuItem).min(1, "Add at least one dish").max(MENU_MAX_ITEMS_PER_SECTION),
});
export type MenuSection = z.infer<typeof menuSection>;

export const menuPayload = z
  .object({
    /** Restaurant or menu name, shown at the top of the page. */
    title: z.string().trim().min(1, "Enter the restaurant or menu name").max(100),
    description: z.string().trim().max(300).optional().default(""),
    sections: z.array(menuSection).min(1, "Add at least one section").max(MENU_MAX_SECTIONS),
    ordering: z.enum(MENU_ORDERING_MODES).default("table"),
    /** Table names guests pick from. Empty = guests type their table number. Table cards pre-fill it. */
    tables: z.array(z.string().trim().min(1).max(20)).max(300).optional().default([]),
    payment: z.enum(MENU_PAYMENT_MODES).default("none"),
    /** M-Pesa account (Till or Paybill) that receives order payments. */
    accountId: z.uuid().nullable().optional().default(null),
    /** Pause orders (e.g. kitchen closed) without hiding the menu. */
    acceptingOrders: z.boolean().optional().default(true),
    /** Small print under the menu, e.g. "Prices include VAT". */
    footnote: z.string().trim().max(200).optional().default(""),
    thankYouMessage: z.string().trim().max(300).optional().default(""),
  })
  .superRefine((m, ctx) => {
    const ids = new Set<string>();
    m.sections.forEach((s, si) => s.items.forEach((it, ii) => {
      if (ids.has(it.id)) ctx.addIssue({ code: "custom", path: ["sections", si, "items", ii, "id"], message: "Duplicate dish id" });
      ids.add(it.id);
    }));
    if (m.ordering !== "off" && m.payment !== "none" && !m.accountId)
      ctx.addIssue({ code: "custom", path: ["accountId"], message: "Choose the M-Pesa account that receives order payments" });
    const seen = new Set<string>();
    for (const t of m.tables) {
      const k = t.toLowerCase();
      if (seen.has(k)) ctx.addIssue({ code: "custom", path: ["tables"], message: `Table "${t}" is listed twice` });
      seen.add(k);
    }
  });
export type MenuPayload = z.infer<typeof menuPayload>;

export const menuItemCount = (m: { sections?: { items?: unknown[] }[] } | null | undefined) =>
  (m?.sections ?? []).reduce((n, s) => n + (s.items?.length ?? 0), 0);

export function newMenuId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(6, "0");
}

export interface OrderLine { id: string; name: string; price: number; qty: number }

/**
 * Turn what the guest submitted (dish id → quantity) into priced order lines using the menu as it is now,
 * so prices can never come from the browser.
 */
export function priceOrder(menu: MenuPayload, qty: Record<string, number>): { lines: OrderLine[]; total: number; errors: string[] } {
  const errors: string[] = [];
  const lines: OrderLine[] = [];
  const byId = new Map(menu.sections.flatMap((s) => s.items.map((it) => [it.id, it] as const)));
  for (const [itemId, raw] of Object.entries(qty)) {
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n <= 0) continue;
    const it = byId.get(itemId);
    if (!it) { errors.push("A dish you picked is no longer on the menu"); continue; }
    if (!it.available) { errors.push(`${it.name} is sold out`); continue; }
    if (n > MENU_MAX_QTY) { errors.push(`You can order at most ${MENU_MAX_QTY} × ${it.name}`); continue; }
    lines.push({ id: it.id, name: it.name, price: it.price, qty: n });
  }
  if (!lines.length && !errors.length) errors.push("Choose at least one dish");
  const total = lines.reduce((t, l) => t + l.price * l.qty, 0);
  if (total > MPESA_MAX_AMOUNT) errors.push(`Orders over ${formatKes(MPESA_MAX_AMOUNT)} can't be paid in one M-Pesa payment. Split the order.`);
  return { lines, total, errors };
}

export const ORDER_STATUSES = ["new", "accepted", "preparing", "ready", "served", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  new: "New",
  accepted: "Accepted",
  preparing: "Preparing",
  ready: "Ready",
  served: "Served",
  cancelled: "Cancelled",
};
/** What the guest sees for each status. */
export const ORDER_STATUS_GUEST: Record<OrderStatus, string> = {
  new: "Sent to the kitchen",
  accepted: "The kitchen has your order",
  preparing: "Being prepared",
  ready: "Ready!",
  served: "Served. Enjoy your meal!",
  cancelled: "Cancelled",
};
/** Allowed kitchen moves. Served and cancelled are final. */
export const ORDER_NEXT: Record<OrderStatus, OrderStatus[]> = {
  new: ["accepted", "preparing", "cancelled"],
  accepted: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["served", "cancelled"],
  served: [],
  cancelled: [],
};

export const ORDER_PAYMENT_STATUSES = ["unpaid", "pending", "paid", "failed"] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];
export const ORDER_PAYMENT_LABELS: Record<OrderPaymentStatus, string> = { unpaid: "Not paid", pending: "Paying…", paid: "Paid", failed: "Payment failed" };

export interface MenuOrder {
  id: string;
  qrId: string;
  number: number;
  tableLabel: string | null;
  customerName: string | null;
  phone: string | null;
  notes: string | null;
  items: OrderLine[];
  total: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  paymentMethod: "mpesa" | "cash" | null;
  receipt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MenuOrderSummary {
  today: { orders: number; revenue: number; paid: number; open: number };
  byStatus: Record<OrderStatus, number>;
  ordersThisMonth: number;
  /** -1 = unlimited */
  ordersLimit: number;
}
