import { describe, expect, it } from "vitest";
import { formatReport, parseReport } from "./sandbox.js";

const json = (over: object) =>
  JSON.stringify({
    success: true,
    numTotalTests: 2,
    numPassedTests: 2,
    numFailedTests: 0,
    testResults: [{ name: "/runner/work/tests/a.test.ts", status: "passed", message: "", assertionResults: [] }],
    ...over,
  });

const failing = json({
  success: false,
  numPassedTests: 1,
  numFailedTests: 1,
  testResults: [
    {
      name: "/runner/work/tests/a.test.ts",
      status: "failed",
      message: "",
      assertionResults: [
        { fullName: "a adds", status: "passed", failureMessages: [] },
        {
          fullName: "a subtracts",
          status: "failed",
          failureMessages: ["AssertionError: expected 1 to be 2\n    at /runner/work/tests/a.test.ts:5:3"],
        },
      ],
    },
  ],
});

describe("parseReport", () => {
  it("passes only a clean run with at least one test", () => {
    expect(parseReport(0, json({}))).toMatchObject({ status: "passed", total: 2 });
    expect(parseReport(1, json({})).status).toBe("failed");
    expect(parseReport(0, json({ numTotalTests: 0, numPassedTests: 0 })).status).toBe("failed");
  });

  it("collects failures", () => {
    const report = parseReport(1, failing);
    expect(report).toMatchObject({ status: "failed", passed: 1, failed: 1, total: 2 });
    expect(report.failures.map((f) => f.name)).toEqual(["a subtracts"]);
  });

  it("keeps the message of a file that failed to load", () => {
    const report = parseReport(
      1,
      json({
        success: false,
        numTotalTests: 0,
        numPassedTests: 0,
        testResults: [
          { name: "/runner/work/tests/a.test.ts", status: "failed", message: "SyntaxError: x", assertionResults: [] },
        ],
      }),
    );
    expect(report.failures[0]!.message).toBe("SyntaxError: x");
  });

  it.each([124, 137])("reports exit code %d as a timeout", (code) => {
    expect(parseReport(code, "").status).toBe("timeout");
  });

  it("reports output that is not a report as an error", () => {
    expect(parseReport(1, "boom")).toMatchObject({ status: "error", detail: "boom" });
  });
});

describe("formatReport", () => {
  it("gives counts and messages without stack frames", () => {
    const text = formatReport(parseReport(1, failing));
    expect(text).toContain("failed: 1");
    expect(text).toContain("FAIL a subtracts");
    expect(text).toContain("expected 1 to be 2");
    expect(text).not.toContain("    at ");
  });

  it("says that the run timed out", () => {
    expect(formatReport(parseReport(137, ""))).toContain("timed out");
  });
});
