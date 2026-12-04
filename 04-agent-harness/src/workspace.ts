// Throwaway copies of a task. The agent works in a workspace that holds only the
// task description, sources and visible tests; grading uses a fresh copy so that
// nothing but the agent's sources survives from the run.

import { cp, lstat, mkdtemp, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

export type Suite = "visible" | "hidden";

const copy = (from: string, to: string) =>
  cp(from, to, { recursive: true, filter: async (path) => !(await lstat(path)).isSymbolicLink() });

const tempDir = async (prefix: string) => mkdtemp(join(await realpath(tmpdir()), prefix));

export async function createWorkspace(taskDir: string): Promise<string> {
  const dir = await tempDir("harness-ws-");
  for (const entry of ["TASK.md", "src", "tests"]) await copy(join(taskDir, entry), join(dir, entry));
  return dir;
}

export async function createGradingCopy(taskDir: string, srcDir: string, suite: Suite): Promise<string> {
  const dir = await tempDir("harness-grade-");
  await copy(join(taskDir, "TASK.md"), join(dir, "TASK.md"));
  await copy(srcDir, join(dir, "src"));
  await copy(join(taskDir, suite === "visible" ? "tests" : "hidden"), join(dir, "tests"));
  return dir;
}

export async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}
