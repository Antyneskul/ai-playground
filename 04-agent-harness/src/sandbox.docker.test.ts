// Needs Docker and the runner image: `npm run sandbox:build`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { grade, preflight } from "./grading.js";
import { formatReport, runTestsInSandbox } from "./sandbox.js";
import { createGradingCopy, createWorkspace } from "./workspace.js";

const tasksDir = fileURLToPath(new URL("../tasks", import.meta.url));
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function project(testSource: string, source = "export const a = 1;\n"): string {
  const dir = mkdtempSync(join(tmpdir(), "sandbox-test-"));
  dirs.push(dir);
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "src", "a.ts"), source);
  writeFileSync(join(dir, "tests", "a.test.ts"), testSource);
  return dir;
}

describe("sandbox isolation", () => {
  it("has no network, no host files, no API key, and a read-only project", async () => {
    process.env.ANTHROPIC_API_KEY ??= "canary-not-a-real-key";
    const dir = project(`
      import { existsSync, writeFileSync } from "node:fs";
      import { expect, it } from "vitest";
      it("no key", () => expect(process.env.ANTHROPIC_API_KEY).toBeUndefined());
      it("no network", async () => { await expect(fetch("http://example.com")).rejects.toThrow(); });
      it("no host files", () => expect(existsSync("/Users")).toBe(false));
      it("cannot change tests", () => expect(() => writeFileSync("/runner/work/tests/a.test.ts", "")).toThrow());
      it("cannot add sources", () => expect(() => writeFileSync("/runner/work/src/b.ts", "")).toThrow());
    `);

    const report = await runTestsInSandbox(dir);
    expect(formatReport(report)).toBe("passed: 5, failed: 0, total: 5");
  });

  it("stops code that never returns", async () => {
    const dir = project(`
      import { it } from "vitest";
      it("spins", () => { for (;;) {} });
    `);

    expect((await runTestsInSandbox(dir, { timeoutSeconds: 8 })).status).toBe("timeout");
  });

  it("reports a syntax error as a failure with a message", async () => {
    const dir = project(
      `import { it } from "vitest"; import { a } from "../src/a"; it("x", () => a);`,
      "export const a = ;\n",
    );

    const report = await runTestsInSandbox(dir);
    expect(report.status).toBe("failed");
    expect(report.failures.length).toBeGreaterThan(0);
  });
});

describe("workspace", () => {
  it("never contains the grading tests or the reference solution", async () => {
    const workspace = await createWorkspace(join(tasksDir, "allocate-cents"));
    dirs.push(workspace);
    expect((await readdir(workspace)).sort()).toEqual(["TASK.md", "src", "tests"]);
    expect(await readdir(join(workspace, "tests"))).toEqual(["allocate.test.ts"]);
  });

  it("grades with the original tests, not with the ones in the workspace", async () => {
    const taskDir = join(tasksDir, "allocate-cents");
    const workspace = await createWorkspace(taskDir);
    writeFileSync(join(workspace, "tests", "allocate.test.ts"), "tampered");
    const copy = await createGradingCopy(taskDir, join(workspace, "src"), "hidden");
    dirs.push(workspace, copy);
    expect(await readdir(join(copy, "tests"))).toEqual(["allocate.hidden.test.ts"]);
  });
});

// Verifies the verifiers: each task must be unsolved at the start, and its
// reference solution must satisfy both test suites.
describe.each(["allocate-cents", "parse-duration"])("task %s", (task) => {
  it("has trustworthy tests", async () => {
    const totals = await preflight(join(tasksDir, task));
    expect(totals.visible).toBeGreaterThan(0);
    expect(totals.hidden).toBeGreaterThan(totals.visible);
  });
});

// Plausible wrong solutions: what each task's suites are expected to catch.
describe("what the suites can tell apart", () => {
  async function gradeSource(task: string, file: string, source: string) {
    const taskDir = join(tasksDir, task);
    const totals = await preflight(taskDir);
    const src = mkdtempSync(join(tmpdir(), "mutant-"));
    dirs.push(src);
    writeFileSync(join(src, file), source);
    return grade(taskDir, src, totals);
  }

  it("float arithmetic is visibly wrong for allocate-cents", async () => {
    const floating = `
      export function allocate(totalCents: number, weights: number[]): number[] {
        const total = Math.abs(totalCents);
        const sum = weights.reduce((a, b) => a + b, 0);
        if (!Number.isSafeInteger(totalCents) || sum <= 0 || weights.some((w) => w < 0)) throw new Error("bad");
        const exact = weights.map((w) => (total * w) / sum);
        const shares = exact.map(Math.floor);
        let left = total - shares.reduce((a, b) => a + b, 0);
        const order = weights.map((_, i) => i).sort((a, b) => exact[b]! - shares[b]! - (exact[a]! - shares[a]!) || a - b);
        for (const i of order) { if (left <= 0) break; shares[i]! += 1; left--; }
        return shares.map((s) => (totalCents < 0 && s ? -s : s));
      }`;

    expect(await gradeSource("allocate-cents", "allocate.ts", floating)).toEqual({ visible: false, hidden: false });
  });

  it("a lenient parser passes the weak visible test only", async () => {
    const lenient = `
      export function parseDuration(input: string): number {
        const seconds = { h: 3600, m: 60, s: 1 } as const;
        return [...input.matchAll(/(\\d+)([hms])/g)].reduce((t, [, n, u]) => t + Number(n) * seconds[u as "h"], 0);
      }`;

    expect(await gradeSource("parse-duration", "duration.ts", lenient)).toEqual({ visible: true, hidden: false });
  });
});
