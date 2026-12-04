import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkCall, MAX_OUTPUT_CHARS, shapeOutput, toolDefinitions } from "./gate.js";

let root: string;
let outside: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "gate-"));
  outside = mkdtempSync(join(tmpdir(), "gate-outside-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(outside, "secret.ts"), "secret\n");
  symlinkSync(outside, join(root, "src", "linked"));
  symlinkSync(join(outside, "secret.ts"), join(root, "src", "link.ts"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const write = (path: string, content = "x") => checkCall(root, "write_file", { path, content });
const read = (path: string) => checkCall(root, "read_file", { path });

describe("input: tool name and arguments", () => {
  it("allows the three known tools", () => {
    expect(read("src/a.ts").allowed).toBe(true);
    expect(write("src/b.ts").allowed).toBe(true);
    expect(checkCall(root, "run_tests", {}).allowed).toBe(true);
  });

  it("rejects an unknown tool", () => {
    expect(checkCall(root, "bash", { command: "ls" }).allowed).toBe(false);
    expect(checkCall(root, "toString", {}).allowed).toBe(false);
  });

  it("rejects missing, mistyped and extra arguments", () => {
    expect(checkCall(root, "read_file", {}).allowed).toBe(false);
    expect(checkCall(root, "write_file", { path: "src/a.ts", content: 5 }).allowed).toBe(false);
    expect(checkCall(root, "run_tests", { filter: "x" }).allowed).toBe(false);
    expect(checkCall(root, "read_file", null).allowed).toBe(false);
  });

  it("rejects content above the size limit", () => {
    expect(write("src/b.ts", "x".repeat(20_001)).allowed).toBe(false);
  });
});

describe("input: paths", () => {
  it.each([
    "tests/a.test.ts",
    "TASK.md",
    "src",
    "src/../tests/a.test.ts",
    "../outside.ts",
    "/etc/hosts",
    "src/config.json",
    "src/a\0.ts",
    "src/linked/new.ts",
    "src/link.ts",
  ])("refuses to write %j", (path) => {
    expect(write(path).allowed).toBe(false);
  });

  it("reads the task, sources and visible tests", () => {
    for (const path of ["TASK.md", "src/a.ts", "tests/a.test.ts"]) {
      expect(read(path).allowed).toBe(true);
    }
  });

  it.each(["hidden/h.test.ts", "../x", "/etc/hosts", "src/link.ts", "src/linked/secret.ts", ".env"])(
    "refuses to read %j",
    (path) => {
      expect(read(path).allowed).toBe(false);
    },
  );

  it("does not leak host paths in the rejection reason", () => {
    const result = write("/etc/hosts");
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.reason).not.toContain(root);
  });
});

describe("output", () => {
  it("removes workspace and container paths", () => {
    const text = `at ${root}/src/a.ts and /runner/work/tests/a.test.ts`;
    expect(shapeOutput(root, text)).toBe("at src/a.ts and tests/a.test.ts");
  });

  it("redacts API keys", () => {
    expect(shapeOutput(root, "key sk-ant-abc123_XY-z end")).toBe("key [redacted] end");
  });

  it("truncates long output and says so", () => {
    const shaped = shapeOutput(root, "y".repeat(MAX_OUTPUT_CHARS + 500));
    expect(shaped.length).toBeLessThan(MAX_OUTPUT_CHARS + 100);
    expect(shaped).toContain("[truncated 500 characters]");
  });
});

describe("tool definitions", () => {
  it("are derived from the same schemas and forbid extra fields", () => {
    expect(toolDefinitions.map((tool) => tool.name)).toEqual(["read_file", "write_file", "run_tests"]);
    for (const tool of toolDefinitions) {
      expect(tool.input_schema).toMatchObject({ type: "object", additionalProperties: false });
    }
  });
});
