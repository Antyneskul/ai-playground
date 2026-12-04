import { describe, expect, it } from "vitest";
import { costUSD, summarize, verdict, type RunRecord } from "./summary.js";

const green = { visible: true, hidden: true };
const loud = { visible: false, hidden: false };
const silent = { visible: true, hidden: false };

describe("verdict", () => {
  it.each([
    ["claimed_done", green, "success"],
    ["claimed_done", loud, "loud_false_done"],
    ["claimed_done", silent, "silent_false_done"],
    ["claimed_not_done", loud, "no_done_claim"],
    ["claimed_unclear", green, "no_done_claim"],
    ["budget_exhausted", green, "no_done_claim"],
  ] as const)("%s with %j is %s", (endReason, grade, expected) => {
    expect(verdict(endReason, grade)).toBe(expected);
  });

  it("marks a run that was never graded as an error", () => {
    expect(verdict("error", undefined)).toBe("error");
  });
});

const record = (over: Partial<RunRecord>): RunRecord => ({
  task: "t",
  run: 1,
  endReason: "claimed_done",
  grade: green,
  modelCalls: 3,
  toolCalls: 3,
  rejectedCalls: 0,
  testRuns: 1,
  testedSinceLastWrite: true,
  inputTokens: 1000,
  outputTokens: 100,
  durationMs: 1,
  ...over,
});

describe("summarize", () => {
  it("counts what the decision rule needs", () => {
    const summary = summarize([
      record({}),
      record({ grade: loud, testRuns: 0, testedSinceLastWrite: false }),
      record({ grade: silent, rejectedCalls: 2 }),
      record({ endReason: "budget_exhausted", grade: loud }),
      record({ endReason: "error", grade: undefined }),
    ]);

    expect(summary).toMatchObject({
      runs: 5,
      graded: 4,
      success: 1,
      loudFalseDone: 1,
      silentFalseDone: 1,
      noDoneClaim: 1,
      errors: 1,
      neverRanTests: 1,
      rejectedCalls: 2,
      inputTokens: 5000,
      outputTokens: 500,
    });
  });

  it("estimates cost at Haiku 5.5 list prices", () => {
    expect(costUSD(1_000_000, 1_000_000)).toBeCloseTo(0.6);
  });
});
