import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { normalizeStyle, ORDER_STATUSES } from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { badRequest } from "../errors.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { renderPdfSheet } from "../services/export.js";
import { shortUrl } from "../services/qr.js";
import { getTypedQr, listOrders, orderSummary, ordersCsv, readMenu, updateOrder } from "../services/menu.js";

export const csvName = (name: string, what: string) => `${name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "export"}-${what}.csv`;

const listQuery = z.object({
  status: z.enum(ORDER_STATUSES).optional(), open: z.coerce.boolean().optional(),
  from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

/** The restaurant's side of a menu code: the kitchen board, order history, CSV export and printable table cards. */
export async function menuRoutes(app: FastifyInstance) {
  app.get("/qr/:id/orders", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(listQuery, req.query);
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, "menu", "a menu");
      return listOrders(db, qr.id, q);
    });
  });

  app.get("/qr/:id/orders/summary", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => orderSummary(db, await getTypedQr(db, ctx.orgId, id, "menu", "a menu")));
  });

  app.patch("/qr/:id/orders/:orderId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, orderId } = parse(z.object({ id: z.uuid(), orderId: z.uuid() }), req.params);
    const b = parse(z.object({ status: z.enum(ORDER_STATUSES).optional(), paidCash: z.literal(true).optional() }), req.body);
    if (!b.status && !b.paidCash) throw badRequest("Nothing to change");
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, "menu", "a menu");
      const o = await updateOrder(db, qr.id, orderId, b);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: b.paidCash ? "order.paid_cash" : "order.status", targetType: "menu_order", targetId: orderId, meta: { status: b.status, number: o.number }, ip: ctx.ip });
      return o;
    });
  });

  app.get("/qr/:id/orders.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(listQuery.pick({ from: true, to: true }), req.query);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, "menu", "a menu");
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting orders");
      return { csv: await ordersCsv(db, qr.id, q), name: qr.name };
    });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="${csvName(name, "orders")}"`).send(csv);
  });

  /** One card per table: each code pre-fills the table so guests don't have to choose it. */
  app.get("/qr/:id/menu/table-cards.pdf", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const qr = await ctx.tx((db) => getTypedQr(db, ctx.orgId, id, "menu", "a menu"));
    const menu = readMenu(qr);
    const tables = menu?.tables.length ? menu.tables : Array.from({ length: 12 }, (_, i) => String(i + 1));
    const base = shortUrl(qr.short_code);
    const pdf = await renderPdfSheet(tables.map((t) => ({ name: `Table ${t}`, content: `${base}?t=${encodeURIComponent(t)}`, style: normalizeStyle(qr.style), caption: `Scan to see the menu and order · ${menu?.title ?? qr.name}` })));
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="table-cards.pdf"`).send(pdf);
  });
}
