import { describe, expect, it } from "vitest";
import { attendancePayload, attendanceStaffInput, fmtMinutes, workedMinutes } from "./attendance.js";

describe("attendance", () => {
  it("pairs ins and outs into worked minutes", () => {
    const t = (h: number, m = 0) => new Date(Date.UTC(2026, 0, 5, h, m)).toISOString();
    expect(workedMinutes([{ kind: "in", at: t(5) }, { kind: "out", at: t(9) }, { kind: "in", at: t(10) }, { kind: "out", at: t(14, 30) }])).toEqual({ minutes: 510, open: false });
    expect(workedMinutes([{ kind: "in", at: t(5) }, { kind: "in", at: t(6) }, { kind: "out", at: t(7) }])).toEqual({ minutes: 120, open: false });
    expect(workedMinutes([{ kind: "out", at: t(5) }])).toEqual({ minutes: 0, open: false });
    expect(workedMinutes([{ kind: "in", at: t(5) }], new Date(t(6, 15)))).toEqual({ minutes: 75, open: true });
    expect(fmtMinutes(510)).toBe("8h 30m");
  });
  it("validates settings and staff", () => {
    expect(attendancePayload.parse({ title: "Shop" })).toMatchObject({ workdayStart: "08:00", graceMinutes: 15, requireKiosk: false });
    expect(attendancePayload.safeParse({ title: "Shop", workdayStart: "8am" }).success).toBe(false);
    expect(attendanceStaffInput.safeParse({ name: "A", staffNo: "W 1" }).success).toBe(false);
    expect(attendanceStaffInput.safeParse({ name: "A", staffNo: "W-1", pin: "12" }).success).toBe(false);
  });
});
