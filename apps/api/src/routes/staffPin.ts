import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { badRequest } from "../errors.js";
import { audit } from "../services/audit.js";
import { setStaffPin, staffPinInfo } from "../services/staffPin.js";
import { one } from "../db.js";
import { notFound } from "../errors.js";

const PIN_TYPES = ["loyalty", "ticket", "inventory"];

/** Set, change or remove the staff PIN of a code (owners and admins). The PIN itself is never returned. */
export async function staffPinRoutes(app: FastifyInstance) {
  async function load(db: any, orgId: string, id: string) {
    const qr = await one(db, `SELECT id, org_id, type FROM qr_codes WHERE id=$1 AND org_id=$2`, [id, orgId]);
    if (!qr) throw notFound("QR code");
    if (!PIN_TYPES.includes(qr.type)) throw badRequest("This type of code doesn't use a staff PIN");
    return qr;
  }
  app.get("/qr/:id/staff-pin", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => staffPinInfo(db, (await load(db, ctx.orgId, id)).id));
  });
  app.put("/qr/:id/staff-pin", async (req) => {
    const ctx = await requireOrg(req, "qr:delete");
    const { id } = parse(idParam, req.params);
    const { pin } = parse(z.object({ pin: z.string().trim().max(8).nullable() }), req.body);
    return ctx.tx(async (db) => {
      const qr = await load(db, ctx.orgId, id);
      await setStaffPin(db, qr, pin, ctx.userId);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: pin ? "staff_pin.set" : "staff_pin.removed", targetType: "qr", targetId: id, ip: ctx.ip });
      return staffPinInfo(db, qr.id);
    });
  });
}
