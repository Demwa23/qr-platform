import crypto from "node:crypto";
import {
  ASSET_STATUS_LABELS, inventoryPayload, SERIAL_ALPHABET,
  type AssetStatus, type InventoryItem, type InventoryItemInput, type InventoryMovement, type InventoryPayload, type InventorySummary, type MovementInput,
} from "@qr/shared";
import { many, one, type Db } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { allPages, toCsv } from "./csv.js";
import { getOrgPlan } from "./plans.js";
import { assertCount } from "./toolkit.js";
import { notify, once } from "./notifications.js";
import { eatDayStart, ipHash } from "./publicKit.js";
import { shortUrl } from "./qr.js";

export function readInventory(qr: { payload: unknown }): InventoryPayload | null {
  const r = inventoryPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export function newItemTag(): string {
  const b = crypto.randomBytes(8);
  let s = "";
  for (let i = 0; i < 8; i++) s += SERIAL_ALPHABET[b[i]! & 31];
  return s;
}
export const itemUrl = (shortCode: string, tag: string) => `${shortUrl(shortCode)}/i/${tag}`;

export function mapItem(r: any): InventoryItem {
  return {
    id: r.id, tag: r.tag, name: r.name, kind: r.kind, sku: r.sku, unit: r.unit, quantity: r.quantity, reorderLevel: r.reorder_level,
    low: r.kind === "stock" && r.reorder_level > 0 && r.quantity <= r.reorder_level, location: r.location, status: r.kind === "asset" ? r.status : null,
    assignedTo: r.assigned_to, serialNo: r.serial_no, notes: r.notes, active: r.active, updatedAt: iso(r.updated_at)!, createdAt: iso(r.created_at)!,
  };
}
function mapMovement(r: any): InventoryMovement {
  return { id: r.id, itemId: r.item_id, itemName: r.item_name, kind: r.kind, change: r.change, quantityAfter: r.quantity_after, location: r.location, status: r.status, assignedTo: r.assigned_to, note: r.note, via: r.via, byName: r.by_name ?? (r.via === "pin" ? "Staff PIN" : null), createdAt: iso(r.created_at)! };
}

export async function listItems(db: Db, qrId: string, q: { search?: string; kind?: string; low?: boolean; status?: string; active?: boolean; page?: number; pageSize?: number }) {
  const where = ["qr_id=$1"];
  const vals: unknown[] = [qrId];
  where.push(q.active === false ? "NOT active" : "active");
  if (q.kind) { vals.push(q.kind); where.push(`kind=$${vals.length}`); }
  if (q.status) { vals.push(q.status); where.push(`status=$${vals.length} AND kind='asset'`); }
  if (q.low) where.push(`kind='stock' AND reorder_level > 0 AND quantity <= reorder_level`);
  if (q.search) {
    vals.push(`%${q.search.trim()}%`);
    const n = vals.length;
    where.push(`(name ILIKE $${n} OR sku ILIKE $${n} OR tag ILIKE $${n} OR serial_no ILIKE $${n} OR location ILIKE $${n} OR assigned_to ILIKE $${n})`);
  }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 500);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM inventory_items WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db, `SELECT * FROM inventory_items WHERE ${where.join(" AND ")} ORDER BY name LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapItem), total, page, pageSize };
}

export async function getItem(db: Db, qrId: string, itemId: string) {
  const r = await one(db, `SELECT * FROM inventory_items WHERE id=$1 AND qr_id=$2`, [itemId, qrId]);
  if (!r) throw notFound("Item");
  return r;
}

async function assertLocation(p: InventoryPayload | null, location: string) {
  if (location && p?.locations.length && !p.locations.some((l) => l.toLowerCase() === location.toLowerCase())) throw badRequest(`"${location}" isn't one of this store's locations`);
}

export async function createItem(db: Db, qr: any, input: Required<InventoryItemInput>, userId: string): Promise<InventoryItem> {
  const used = (await one(db, `SELECT count(*)::int AS n FROM inventory_items WHERE org_id=$1 AND active`, [qr.org_id]))!.n;
  await assertCount(db, qr.org_id, "inventoryItems", used, 1, "Tracked stock items and assets");
  await assertLocation(readInventory(qr), input.location);
  if (input.sku) {
    const dupe = await one(db, `SELECT 1 FROM inventory_items WHERE qr_id=$1 AND lower(sku)=lower($2) AND active`, [qr.id, input.sku]);
    if (dupe) throw conflict(`SKU ${input.sku} is already used here`);
  }
  const asset = input.kind === "asset";
  const r = (await one(db,
    `INSERT INTO inventory_items (org_id, qr_id, tag, name, kind, sku, unit, quantity, reorder_level, location, status, assigned_to, serial_no, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [qr.org_id, qr.id, newItemTag(), input.name, input.kind, input.sku || null, asset ? "unit" : input.unit || "pcs", asset ? 1 : input.quantity, asset ? 0 : input.reorderLevel,
      input.location || null, asset ? input.status : null, asset ? input.assignedTo || null : null, input.serialNo || null, input.notes || null]))!;
  await db.query(`INSERT INTO inventory_movements (org_id, qr_id, item_id, kind, change, quantity_after, location, status, assigned_to, via, by_user_id) VALUES ($1,$2,$3,'create',$4,$4,$5,$6,$7,'dashboard',$8)`,
    [qr.org_id, qr.id, r.id, r.quantity, r.location, r.status, r.assigned_to, userId]);
  return mapItem(r);
}

/** Edit an item's description (not its quantity, which only changes through movements so the log stays complete). */
export async function updateItem(db: Db, qr: any, itemId: string, b: Partial<{ name: string; sku: string; unit: string; reorderLevel: number; serialNo: string; notes: string; active: boolean }>): Promise<InventoryItem> {
  const cur = await getItem(db, qr.id, itemId);
  if (b.active === true && !cur.active) {
    const used = (await one(db, `SELECT count(*)::int AS n FROM inventory_items WHERE org_id=$1 AND active`, [qr.org_id]))!.n;
    await assertCount(db, qr.org_id, "inventoryItems", used, 1, "Tracked stock items and assets");
  }
  const r = (await one(db,
    `UPDATE inventory_items SET name=coalesce($3,name), sku=CASE WHEN $4::text IS NULL THEN sku ELSE nullif($4,'') END, unit=coalesce(nullif($5,''),unit),
       reorder_level=coalesce($6,reorder_level), serial_no=CASE WHEN $7::text IS NULL THEN serial_no ELSE nullif($7,'') END,
       notes=CASE WHEN $8::text IS NULL THEN notes ELSE nullif($8,'') END, active=coalesce($9,active)
     WHERE id=$1 AND qr_id=$2 RETURNING *`,
    [itemId, qr.id, b.name ?? null, b.sku ?? null, b.unit ?? null, b.reorderLevel ?? null, b.serialNo ?? null, b.notes ?? null, b.active ?? null]))!;
  return mapItem(r);
}

/**
 * Record what happened to an item (receive, issue, count, move, status, assign, note) and update it. Runs in the
 * caller's transaction (dashboard: RLS-scoped; label page: system with the staff PIN session).
 */
export async function applyMovement(db: Db, qr: any, itemId: string, m: MovementInput, by: { via: "dashboard" | "pin" | "barcode"; userId?: string | null; ip?: string }): Promise<{ item: InventoryItem; message: string }> {
  const it = await one(db, `SELECT * FROM inventory_items WHERE id=$1 AND qr_id=$2 AND active FOR UPDATE`, [itemId, qr.id]);
  if (!it) throw notFound("Item");
  const p = readInventory(qr);
  const stockOnly = ["in", "out", "count"].includes(m.kind);
  if (stockOnly && it.kind !== "stock") throw badRequest("Quantities are only tracked for stock items");
  if ((m.kind === "status" || m.kind === "assign") && it.kind !== "asset") throw badRequest("Status and assignment are only for assets");
  let qty = it.quantity as number;
  let change: number | null = null;
  const set: Record<string, unknown> = {};
  let message = "Saved";
  switch (m.kind) {
    case "in": change = m.qty!; qty += change; message = `Received ${m.qty} ${it.unit}. Now ${qty}.`; break;
    case "out":
      if (m.qty! > qty) throw badRequest(`Only ${qty} ${it.unit} in stock`);
      change = -m.qty!; qty += change; message = `Issued ${m.qty} ${it.unit}. ${qty} left.`; break;
    case "count": change = m.qty! - qty; qty = m.qty!; message = `Count saved: ${qty} ${it.unit}${change ? ` (${change > 0 ? "+" : ""}${change})` : ""}.`; break;
    case "move": await assertLocation(p, m.location!); set.location = m.location; message = `Moved to ${m.location}.`; break;
    case "status": set.status = m.status; message = `Marked ${ASSET_STATUS_LABELS[m.status as AssetStatus].toLowerCase()}.`; break;
    case "assign": set.assigned_to = m.assignedTo || null; message = m.assignedTo ? `Assigned to ${m.assignedTo}.` : "Unassigned."; break;
    case "note": message = "Note added."; break;
  }
  if (change !== null) set.quantity = qty;
  const keys = Object.keys(set);
  if (keys.length) await db.query(`UPDATE inventory_items SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(", ")} WHERE id=$1`, [itemId, ...keys.map((k) => set[k])]);
  else await db.query(`UPDATE inventory_items SET updated_at=now() WHERE id=$1`, [itemId]);
  await db.query(
    `INSERT INTO inventory_movements (org_id, qr_id, item_id, kind, change, quantity_after, location, status, assigned_to, note, via, by_user_id, ip_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [qr.org_id, qr.id, itemId, m.kind, change, it.kind === "stock" ? qty : null, (set.location as string) ?? null, (set.status as string) ?? null, m.kind === "assign" ? (set.assigned_to as string | null) : null,
      m.note || null, by.via, by.userId ?? null, by.ip ? ipHash("inventory", by.ip) : null]);
  const after = (await one(db, `SELECT * FROM inventory_items WHERE id=$1`, [itemId]))!;
  // Low stock: alert when a movement takes the item to or below its reorder level (once a day per item).
  if (p?.lowStockAlerts && it.kind === "stock" && it.reorder_level > 0 && after.quantity <= it.reorder_level && it.quantity > it.reorder_level) {
    await once(db, qr.org_id, `inv-low-${itemId}-${new Date().toISOString().slice(0, 10)}`, () =>
      notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
        type: "inventory.low_stock", email: true, link: `/codes/${qr.id}`, title: `Low stock: ${after.name}`,
        body: `${after.name} at ${p.title} is down to ${after.quantity} ${after.unit} (reorder level ${after.reorder_level}).`,
      }));
  }
  return { item: mapItem(after), message };
}

export async function listMovements(db: Db, qrId: string, q: { itemId?: string; kind?: string; page?: number; pageSize?: number }) {
  const where = ["m.qr_id=$1"];
  const vals: unknown[] = [qrId];
  if (q.itemId) { vals.push(q.itemId); where.push(`m.item_id=$${vals.length}`); }
  if (q.kind) { vals.push(q.kind); where.push(`m.kind=$${vals.length}`); }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 500);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM inventory_movements m WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db,
    `SELECT m.*, i.name AS item_name, u.name AS by_name FROM inventory_movements m JOIN inventory_items i ON i.id=m.item_id LEFT JOIN users u ON u.id=m.by_user_id
      WHERE ${where.join(" AND ")} ORDER BY m.created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapMovement), total, page, pageSize };
}

export async function inventorySummary(db: Db, qr: any): Promise<InventorySummary> {
  const r = (await one(db,
    `SELECT count(*)::int AS items, count(*) FILTER (WHERE kind='stock')::int AS stock, count(*) FILTER (WHERE kind='asset')::int AS assets,
            count(*) FILTER (WHERE kind='stock' AND reorder_level > 0 AND quantity <= reorder_level)::int AS low,
            coalesce(sum(quantity) FILTER (WHERE kind='stock'),0)::int AS units
       FROM inventory_items WHERE qr_id=$1 AND active`, [qr.id]))!;
  const st = await many(db, `SELECT status, count(*)::int AS n FROM inventory_items WHERE qr_id=$1 AND active AND kind='asset' GROUP BY 1`, [qr.id]);
  const today = (await one(db, `SELECT count(*)::int AS n FROM inventory_movements WHERE qr_id=$1 AND kind <> 'create' AND created_at >= $2`, [qr.id, eatDayStart()]))!.n;
  const { plan } = await getOrgPlan(db, qr.org_id);
  return { items: r.items, stockItems: r.stock, assets: r.assets, lowStock: r.low, unitsInStock: r.units, movementsToday: today, byStatus: Object.fromEntries(st.map((x) => [x.status, x.n])), limit: plan.limits.inventoryItems };
}

export async function itemsCsv(db: Db, qr: any) {
  const all = await allPages((page) => listItems(db, qr.id, { page, pageSize: 500 }));
  return toCsv(["Name", "Type", "SKU", "Quantity", "Unit", "Reorder level", "Low", "Location", "Status", "Assigned to", "Serial no", "Label link", "Updated"],
    all.map((i) => [i.name, i.kind, i.sku, i.kind === "stock" ? i.quantity : "", i.unit, i.kind === "stock" ? i.reorderLevel : "", i.low ? "yes" : "", i.location, i.status ? ASSET_STATUS_LABELS[i.status] : "", i.assignedTo, i.serialNo, itemUrl(qr.short_code, i.tag), i.updatedAt]));
}
export async function movementsCsv(db: Db, qrId: string) {
  const all = await allPages((page) => listMovements(db, qrId, { page, pageSize: 500 }));
  return toCsv(["Time", "Item", "What", "Change", "Quantity after", "Location", "Status", "Assigned to", "Note", "By"],
    all.map((m) => [m.createdAt, m.itemName, m.kind, m.change, m.quantityAfter, m.location, m.status, m.assignedTo, m.note, m.byName]));
}

export async function itemByTag(db: Db, qrId: string, tag: string) {
  return one(db, `SELECT * FROM inventory_items WHERE qr_id=$1 AND tag=$2 AND active`, [qrId, tag]);
}
