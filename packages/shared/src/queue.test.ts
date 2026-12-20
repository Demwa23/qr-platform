import { describe, expect, it } from "vitest";
import { estimateWait, queueLabel, queuePayload } from "./queue.js";

describe("queue tickets", () => {
  it("validates settings and formats numbers and waits", () => {
    expect(queuePayload.parse({ title: "Bank hall" })).toMatchObject({ prefix: "A", counters: [], askName: true, smsEnabled: false, notifyAhead: 2, maxWaiting: 0, acceptingTickets: true });
    expect(queuePayload.safeParse({ title: "x", prefix: "abc" }).success).toBe(false);
    expect(queuePayload.safeParse({ title: "x", prefix: "" }).success).toBe(true);
    expect(queuePayload.safeParse({ title: "" }).success).toBe(false);
    expect(queueLabel("A", 7)).toBe("A-007");
    expect(queueLabel("", 12)).toBe("012");
    expect(queueLabel("B", 1234)).toBe("B-1234");
    expect(estimateWait(3, null)).toBeNull();
    expect(estimateWait(3, 4.2)).toBe(13);
    expect(estimateWait(0, 0.1)).toBe(1);
  });
});
