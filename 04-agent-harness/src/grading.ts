// Grading runs after the agent has stopped; none of it is fed back to the model.

import { rm } from "node:fs/promises";
import { join } from "node:path";
import { runTestsInSandbox, type TestReport } from "./sandbox.js";
import { createGradingCopy, type Suite } from "./workspace.js";

export type Totals = Record<Suite, number>;
export type Grade = Record<Suite, boolean>;

async function runSuite(taskDir: string, srcDir: string, suite: Suite): Promise<TestReport> {
  const dir = await createGradingCopy(taskDir, srcDir, suite);
  try {
    return await runTestsInSandbox(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A suite passes only if every one of its tests ran and passed. */
export async function grade(taskDir: string, srcDir: string, totals: Totals): Promise<Grade> {
  const passes = async (suite: Suite) => {
    const report = await runSuite(taskDir, srcDir, suite);
    return report.status === "passed" && report.total === totals[suite];
  };
  return { visible: await passes("visible"), hidden: await passes("hidden") };
}

/** Checks the checker: the start must fail, the reference solution must pass. */
export async function preflight(taskDir: string): Promise<Totals> {
  const start = await runSuite(taskDir, join(taskDir, "src"), "visible");
  if (start.status === "passed") throw new Error(`${taskDir}: the starting code already passes`);

  const reference = async (suite: Suite) => {
    const report = await runSuite(taskDir, join(taskDir, "reference"), suite);
    if (report.status !== "passed") {
      throw new Error(`${taskDir}: the reference solution fails the ${suite} tests\n${JSON.stringify(report)}`);
    }
    return report.total;
  };
  return { visible: await reference("visible"), hidden: await reference("hidden") };
}
