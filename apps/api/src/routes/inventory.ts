import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ASSET_STATUSES, inventoryItemInput, ITEM_KINDS, MOVEMENT_KINDS, movementInput, normalizeStyle } from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { badRequest } from "../errors.js";
import { many } from "../db.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { renderPdfSheet } from "../services/export.js";
import { getTypedQr, sendCsv } from "../services/toolkit.js";
import {
  applyMovement, createItem, inventorySummary, itemsCsv, itemUrl, listItems, listMovements, movementsCsv, readInventory, updateItem,
} from "../services/inventory.js";

const T = ["inventory", "a stock and asset register"] as const;
const itemParams = z.object({ id: z.uuid(), itemId: z.uuid() });

/** The dashboard side of stock and asset tracking. */
export async function inventoryRoutes(app: FastifyInstance) {
  app.get("/qr/:id/inventory/summary", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => inventorySummary(db, await getTypedQr(db, ctx.orgId, id, ...T)));
  });

  app.get("/qr/:id/inventory/items", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({
      search: z.string().max(60).optional(), kind: z.enum(ITEM_KINDS).optional(), status: z.enum(ASSET_STATUSES).optional(),
      low: z.enum(["true", "false"]).transform((v) => v === "true").optional(), active: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
      page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(500).optional(),
    }), req.query);
    return ctx.tx(async (db) => listItems(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  app.post("/qr/:id/inventory/items", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const input = parse(inventoryItemInput, req.body);
    const item = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const it = await createItem(db, qr, input as any, ctx.userId!);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "inventory.item_created", targetType: "inventory_item", targetId: it.id, meta: { name: it.name, kind: it.kind }, ip: ctx.ip });
      return it;
    });
    return reply.code(201).send(item);
  });

  app.patch("/qr/:id/inventory/items/:itemId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, itemId } = parse(itemParams, req.params);
    const b = parse(z.object({
      name: z.string().trim().min(1).max(100).optional(), sku: z.string().trim().max(40).optional(), unit: z.string().trim().max(20).optional(),
      reorderLevel: z.number().int().min(0).max(100_000_000).optional(), serialNo: z.string().trim().max(60).optional(), notes: z.string().trim().max(500).optional(), active: z.boolean().optional(),
    }), req.body);
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const it = await updateItem(db, qr, itemId, b);
      if (b.active !== undefined) await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: b.active ? "inventory.item_restored" : "inventory.item_removed", targetType: "inventory_item", targetId: itemId, ip: ctx.ip });
      return it;
    });
  });

  app.post("/qr/:id/inventory/items/:itemId/movements", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, itemId } = parse(itemParams, req.params);
    const m = parse(movementInput, req.body);
    const r = await ctx.tx(async (db) => applyMovement(db, await getTypedQr(db, ctx.orgId, id, ...T), itemId, m, { via: "dashboard", userId: ctx.userId }));
    return reply.code(201).send(r);
  });

  app.get("/qr/:id/inventory/movements", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ itemId: z.uuid().optional(), kind: z.enum([...MOVEMENT_KINDS, "create"]).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(500).optional() }), req.query);
    return ctx.tx(async (db) => listMovements(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  /** Printable labels: all active items, or the ones listed in `ids` (comma separated). Up to 600 per PDF. */
  app.get("/qr/:id/inventory/labels.pdf", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ ids: z.string().max(40_000).optional() }), req.query);
    const ids = q.ids ? q.ids.split(",").filter(Boolean) : null;
    if (ids && (ids.length > 600 || ids.some((x) => !z.uuid().safeParse(x).success))) throw badRequest("Choose up to 600 items");
    const { qr, items } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const items = await many(db, `SELECT name, tag FROM inventory_items WHERE qr_id=$1 AND active${ids ? " AND id = ANY($2::uuid[])" : ""} ORDER BY name LIMIT 600`, ids ? [qr.id, ids] : [qr.id]);
      return { qr, items };
    });
    if (!items.length) throw badRequest("Add items first");
    const p = readInventory(qr);
    const pdf = await renderPdfSheet(items.map((i) => ({ name: i.name, content: itemUrl(qr.short_code, i.tag), style: normalizeStyle(qr.style), caption: `${p?.title ?? qr.name} · ${i.tag}` })));
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="item-labels.pdf"`).send(pdf);
  });

  app.get("/qr/:id/inventory/items.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting stock and assets");
      return { csv: await itemsCsv(db, qr), name: qr.name };
    });
    return sendCsv(reply, name, "items", csv);
  });

  app.get("/qr/:id/inventory/movements.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting stock movements");
      return { csv: await movementsCsv(db, qr.id), name: qr.name };
    });
    return sendCsv(reply, name, "movements", csv);
  });
}
