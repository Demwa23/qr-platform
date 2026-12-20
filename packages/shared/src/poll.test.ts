import { describe, it, expect } from "vitest";
import { checkPollAnswers, emptyQuestion, pollCsv, pollPayload, summarizePoll, validatePayload, DEFAULT_PAYLOADS, encodeContent, DYNAMIC_ONLY_TYPES } from "./index.js";

const poll = pollPayload.parse({
  title: "Sync",
  questions: [
    { id: "aaaa1111", kind: "single", label: "Day?", options: ["Mon", "Tue"] },
    { id: "bbbb2222", kind: "multiple", label: "Topics?", options: ["A", "B", "C"], required: false },
    { id: "cccc3333", kind: "rating", label: "Rate", ratingMax: 10 },
    { id: "dddd4444", kind: "text", label: "Notes", required: false, options: ["ignored"] },
  ],
});

describe("poll schema", () => {
  it("applies defaults and drops options on non-choice questions", () => {
    expect(poll.acceptingResponses).toBe(true);
    expect(poll.oneResponsePerDevice).toBe(true);
    expect(poll.showResultsToParticipants).toBe(false);
    expect(poll.questions[3].options).toEqual([]);
    expect(poll.questions[0].required).toBe(true);
  });
  it("reports nested errors for the builder", () => {
    const errs = validatePayload("poll", { title: "", questions: [{ id: "aaaa1111", kind: "single", label: "", options: ["x"] }] });
    expect(errs.title).toBeTruthy();
    expect(errs["questions.0.label"]).toBe("Enter the question");
    expect(errs["questions.0.options"]).toBe("Add at least two options");
    expect(validatePayload("poll", { title: "T", questions: [] }).questions).toBe("Add at least one question");
    const dup = validatePayload("poll", { title: "T", questions: [{ id: "aaaa1111", kind: "text", label: "a" }, { id: "aaaa1111", kind: "text", label: "b" }] });
    expect(dup["questions.1.id"]).toBe("Duplicate question id");
  });
  it("is a hosted, dynamic-only type with a valid default", () => {
    expect(DYNAMIC_ONLY_TYPES).toContain("poll");
    expect(() => encodeContent("poll", poll)).toThrow(/must be dynamic/);
    const a = DEFAULT_PAYLOADS.poll.questions as any[], b = DEFAULT_PAYLOADS.poll.questions as any[];
    expect(a[0].id).not.toBe(b[0].id); // each new poll gets fresh question ids
    expect((emptyQuestion("rating") as any).options).toEqual([]);
  });
});

describe("checkPollAnswers", () => {
  it("accepts form values and normalises them", () => {
    const r = checkPollAnswers(poll.questions, { aaaa1111: ["Tue"], bbbb2222: ["C", "A", "A"], cccc3333: ["10"], dddd4444: ["  hi  "] });
    expect(r.errors).toEqual({});
    expect(r.answers).toEqual({ aaaa1111: "Tue", bbbb2222: ["A", "C"], cccc3333: 10, dddd4444: "hi" });
  });
  it("flags missing, unknown and out-of-range answers", () => {
    const r = checkPollAnswers(poll.questions, { aaaa1111: ["Wed"], bbbb2222: ["Z"], cccc3333: "11", dddd4444: "x".repeat(1001) });
    expect(Object.keys(r.errors).sort()).toEqual(["aaaa1111", "bbbb2222", "cccc3333", "dddd4444"]);
    expect(checkPollAnswers(poll.questions, { aaaa1111: ["Mon", "Tue"], cccc3333: 1 }).errors.aaaa1111).toBeTruthy();
    expect(checkPollAnswers(poll.questions, {}).errors.cccc3333).toBe("This question needs an answer");
    const optional = pollPayload.parse({ title: "T", questions: [{ id: "eeee5555", kind: "text", label: "x", required: false }] });
    expect(checkPollAnswers(optional.questions, {}).errors._).toBe("Answer at least one question");
  });
});

describe("summarizePoll and pollCsv", () => {
  const responses = [
    { answers: { aaaa1111: "Mon", bbbb2222: ["A", "B"], cccc3333: 8, dddd4444: "first" }, createdAt: "2026-12-20T10:00:00Z" },
    { answers: { aaaa1111: "Tue", cccc3333: 6, dddd4444: "second" }, createdAt: "2026-12-20T10:05:00Z" },
    { answers: { aaaa1111: "Removed option", cccc3333: 99 }, createdAt: "2026-12-20T10:06:00Z" },
  ];
  it("counts current options, averages ratings and lists newest text first", () => {
    const s = summarizePoll(poll.questions, responses);
    expect(s.total).toBe(3);
    expect(s.lastResponseAt).toBe("2026-12-20T10:06:00.000Z");
    expect(s.questions[0].options).toEqual([{ label: "Mon", count: 1 }, { label: "Tue", count: 1 }]);
    expect(s.questions[0].answered).toBe(2);
    expect(s.questions[1].options.map((o) => o.count)).toEqual([1, 1, 0]);
    expect(s.questions[2].average).toBe(7);
    expect(s.questions[2].options).toHaveLength(10);
    expect(s.questions[3].texts.map((t) => t.text)).toEqual(["second", "first"]);
    expect(summarizePoll(poll.questions, responses, { includeText: false }).questions[3].texts).toEqual([]);
  });
  it("writes one row per response with escaped, formula-safe cells", () => {
    const csv = pollCsv(poll.questions, [...responses, { answers: { dddd4444: '@SUM(1,2) "x"' }, createdAt: "2026-12-20T11:00:00Z" }]);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe("Submitted at (UTC),Day?,Topics?,Rate,Notes");
    expect(lines[1]).toBe("2026-12-20T10:00:00.000Z,Mon,A; B,8,first");
    expect(lines[4]).toBe(`2026-12-20T11:00:00.000Z,,,,"'@SUM(1,2) ""x"""`);
  });
});
