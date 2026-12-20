import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { attendanceStaffInput, STAFF_NO_RE } from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { getTypedQr, sendCsv } from "../services/toolkit.js";
import { eatDayStart } from "../services/publicKit.js";
import {
  addManualEvent, allEventsCsv, attendanceToday, createStaff, eatDate, kioskLink, listEvents, listStaff, timesheet, timesheetCsv, updateStaff,
} from "../services/attendance.js";

const T = ["attendance", "an attendance code"] as const;
const staffParams = z.object({ id: z.uuid(), staffId: z.uuid() });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
/** Default range: the current month so far (EAT). */
const range = (q: { from?: string; to?: string }) => {
  const to = q.to ?? eatDate(new Date());
  return { from: q.from ?? `${to.slice(0, 8)}01`, to };
};

/** The manager's side of attendance: staff list, today's board, timesheets, corrections and the entrance screen. */
export async function attendanceRoutes(app: FastifyInstance) {
  app.get("/qr/:id/attendance/staff", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => ({ items: await listStaff(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id) }));
  });

  app.post("/qr/:id/attendance/staff", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const input = parse(attendanceStaffInput, req.body);
    const r = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const out = await createStaff(db, qr, input as any);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "attendance.staff_added", targetType: "attendance_staff", targetId: out.staff.id, meta: { name: input.name }, ip: ctx.ip });
      return out;
    });
    return reply.code(201).send(r);
  });

  app.patch("/qr/:id/attendance/staff/:staffId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, staffId } = parse(staffParams, req.params);
    const b = parse(z.object({
      name: z.string().trim().min(1).max(80).optional(), staffNo: z.string().trim().regex(STAFF_NO_RE).optional(), phone: z.string().trim().max(20).optional(),
      role: z.string().trim().max(60).optional(), active: z.boolean().optional(), newPin: z.boolean().optional(), unlinkPhone: z.boolean().optional(),
    }), req.body);
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const r = await updateStaff(db, qr, staffId, b);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "attendance.staff_updated", targetType: "attendance_staff", targetId: staffId, meta: { fields: Object.keys(b) }, ip: ctx.ip });
      return r;
    });
  });

  app.get("/qr/:id/attendance/today", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => attendanceToday(db, await getTypedQr(db, ctx.orgId, id, ...T)));
  });

  app.get("/qr/:id/attendance/timesheet", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ from: date.optional(), to: date.optional(), staffId: z.uuid().optional() }), req.query);
    const { from, to } = range(q);
    return ctx.tx(async (db) => ({ from, to, items: await timesheet(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, from, to, q.staffId) }));
  });

  app.get("/qr/:id/attendance/timesheet.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ from: date.optional(), to: date.optional(), detail: z.enum(["0", "1"]).default("0") }), req.query);
    const { from, to } = range(q);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting timesheets");
      return { csv: q.detail === "1" ? await allEventsCsv(db, qr.id, from, to) : await timesheetCsv(db, qr.id, from, to), name: qr.name };
    });
    return sendCsv(reply, name, q.detail === "1" ? `clock-events-${from}-${to}` : `timesheet-${from}-${to}`, csv);
  });

  app.get("/qr/:id/attendance/events", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ staffId: z.uuid().optional(), from: date.optional(), to: date.optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    return ctx.tx(async (db) => listEvents(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  /** Manager correction: a forgotten clock-out or a phone left at home. Needs a note; audited. */
  app.post("/qr/:id/attendance/events", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ staffId: z.uuid(), kind: z.enum(["in", "out"]), at: z.iso.datetime({ offset: true }), note: z.string().trim().min(3, "Say why (at least 3 characters)").max(300) }), req.body);
    const eventId = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const eid = await addManualEvent(db, qr, b, ctx.userId!);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "attendance.manual_entry", targetType: "attendance_staff", targetId: b.staffId, meta: { kind: b.kind, at: b.at, note: b.note }, ip: ctx.ip });
      return eid;
    });
    return reply.code(201).send({ id: eventId });
  });

  /** The rotating link for the entrance screen. The screen polls this; each link works for about 2 minutes. */
  app.get("/qr/:id/attendance/kiosk", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const qr = await ctx.tx((db) => getTypedQr(db, ctx.orgId, id, ...T));
    return { ...kioskLink(qr), dayStart: eatDayStart().toISOString() };
  });
}
