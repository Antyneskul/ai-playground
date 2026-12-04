// Executes a project's tests in a throwaway container. The tool-call gate cannot
// constrain what model-written code does once it runs; this does: no network,
// no host files apart from a read-only copy of the project, no host environment.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { CONTAINER_WORKDIR } from "./gate.js";

export const IMAGE = "agent-harness-runner";
const MAX_FAILURES = 10;
const MAX_MESSAGE_CHARS = 600;

export type TestReport = {
  status: "passed" | "failed" | "timeout" | "error";
  passed: number;
  failed: number;
  total: number;
  failures: { name: string; message: string }[];
  detail?: string;
};

type VitestJson = {
  success: boolean;
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  testResults: {
    name: string;
    status: string;
    message: string;
    assertionResults: { fullName: string; status: string; failureMessages: string[] }[];
  }[];
};

const empty = (status: TestReport["status"], detail?: string): TestReport => ({
  status,
  passed: 0,
  failed: 0,
  total: 0,
  failures: [],
  detail,
});

export function parseReport(exitCode: number, stdout: string): TestReport {
  if (exitCode === 124 || exitCode === 137) return empty("timeout");

  let json: VitestJson;
  try {
    json = JSON.parse(stdout);
    if (typeof json.numTotalTests !== "number") throw new Error("not a report");
  } catch {
    return empty("error", stdout.slice(-2000));
  }

  const failures = json.testResults.flatMap((file) => {
    const failed = file.assertionResults
      .filter((a) => a.status === "failed")
      .map((a) => ({ name: a.fullName.trim(), message: a.failureMessages.join("\n") }));
    if (failed.length > 0 || file.status !== "failed") return failed;
    return [{ name: file.name.replace(`${CONTAINER_WORKDIR}/`, ""), message: file.message }];
  });

  const clean = exitCode === 0 && json.success && json.numFailedTests === 0 && json.numTotalTests > 0;
  return {
    status: clean ? "passed" : "failed",
    passed: json.numPassedTests,
    failed: json.numFailedTests,
    total: json.numTotalTests,
    failures,
  };
}

export function formatReport(report: TestReport): string {
  if (report.status === "timeout") return "the test run timed out";
  if (report.status === "error") return `the test run produced no report\n${report.detail ?? ""}`;

  const lines = [`passed: ${report.passed}, failed: ${report.failed}, total: ${report.total}`];
  for (const { name, message } of report.failures.slice(0, MAX_FAILURES)) {
    const withoutStack = message
      .split("\n")
      .filter((line) => !/^\s+at /.test(line))
      .join("\n");
    lines.push(`FAIL ${name}`, withoutStack.slice(0, MAX_MESSAGE_CHARS));
  }
  const hidden = report.failures.length - MAX_FAILURES;
  if (hidden > 0) lines.push(`... and ${hidden} more failures`);
  return lines.join("\n");
}

type Exit = { code: number | undefined; killed: boolean; stdout: string; stderr: string };

function docker(args: string[], timeoutMs: number): Promise<Exit> {
  return new Promise((resolve) => {
    execFile("docker", args, { timeout: timeoutMs, maxBuffer: 5_000_000 }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : undefined) : 0;
      resolve({ code, killed: Boolean(error?.killed), stdout, stderr: stderr || error?.message || "" });
    });
  });
}

export async function runTestsInSandbox(
  projectDir: string,
  { timeoutSeconds = 30 }: { timeoutSeconds?: number } = {},
): Promise<TestReport> {
  const name = `harness-${randomUUID()}`;
  const result = await docker(
    [
      "run", "--rm", "--init", "--name", name, "--pull", "never",
      "--network", "none",
      "--memory", "512m", "--cpus", "1", "--pids-limit", "256",
      "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--env", `TEST_TIMEOUT_SECONDS=${timeoutSeconds}`,
      "--volume", `${await realpath(projectDir)}:${CONTAINER_WORKDIR}:ro`,
      IMAGE,
    ],
    // Backstop only: the script inside the container enforces the real limit.
    (timeoutSeconds + 30) * 1000,
  );

  if (result.killed) {
    await docker(["kill", name], 15_000);
    return empty("timeout");
  }
  // 125-127 come from Docker itself, not from the tests.
  if (result.code === undefined || (result.code >= 125 && result.code <= 127)) {
    throw new Error(`docker could not run the tests: ${result.stderr.trim()}`);
  }
  return parseReport(result.code, result.stdout);
}
