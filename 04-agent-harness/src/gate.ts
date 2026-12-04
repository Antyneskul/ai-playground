// The boundary between the model and the code. The model only proposes a tool
// call as data; nothing runs unless `checkCall` allows it, and nothing goes back
// to the model without passing through `shapeOutput`.
//
// This is validation (is the call allowed and well formed), not verification
// (is the code correct). It also says nothing about what model-written code does
// when executed: that is the sandbox's job.

import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

export const MAX_CONTENT_CHARS = 20_000;
export const MAX_OUTPUT_CHARS = 20_000;
export const CONTAINER_WORKDIR = "/runner/work";

const pathSchema = z.string().min(1).max(200).describe("Path relative to the project root");

const schemas = {
  read_file: z.strictObject({ path: pathSchema }),
  write_file: z.strictObject({
    path: pathSchema,
    content: z.string().max(MAX_CONTENT_CHARS).describe("The whole new content of the file"),
  }),
  run_tests: z.strictObject({}),
};

type ToolName = keyof typeof schemas;

const descriptions: Record<ToolName, string> = {
  read_file: "Read TASK.md or a file under src/ or tests/.",
  write_file: "Create or overwrite a .ts file under src/.",
  run_tests: "Run the project's tests and report the result.",
};

export const toolDefinitions: Anthropic.Tool[] = (Object.keys(schemas) as ToolName[]).map((name) => {
  const { $schema: _ignored, ...inputSchema } = z.toJSONSchema(schemas[name]);
  return {
    name,
    description: descriptions[name],
    input_schema: inputSchema as Anthropic.Tool.InputSchema,
  };
});

export type AllowedCall =
  | { tool: "read_file"; path: string; absolutePath: string }
  | { tool: "write_file"; path: string; absolutePath: string; content: string }
  | { tool: "run_tests" };

export type CheckedCall = { allowed: true; call: AllowedCall } | { allowed: false; reason: string };

const reject = (reason: string): CheckedCall => ({ allowed: false, reason });

function containsSymlink(root: string, segments: string[]): boolean {
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    try {
      if (lstatSync(current).isSymbolicLink()) return true;
    } catch {
      return false; // does not exist yet, so nothing below it can be a link
    }
  }
  return false;
}

/** Returns the reason the path is not allowed, or `undefined` if it is. */
function pathProblem(root: string, path: string, mode: "read" | "write"): string | undefined {
  if (path.includes("\0") || path.includes("\\")) return "path contains a forbidden character";
  if (path.startsWith("/")) return "path must be relative to the project root";

  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    return "path must not contain empty, '.' or '..' segments";
  }

  const [top] = segments;
  const nested = segments.length > 1;
  if (mode === "write") {
    if (top !== "src" || !nested) return "you may only write files under src/";
    if (!path.endsWith(".ts")) return "you may only write .ts files";
  } else if (path !== "TASK.md" && !(nested && (top === "src" || top === "tests"))) {
    return "you may only read TASK.md and files under src/ or tests/";
  }

  if (containsSymlink(root, segments)) return "symbolic links are not allowed";
  return undefined;
}

export function checkCall(root: string, name: string, input: unknown): CheckedCall {
  if (!Object.hasOwn(schemas, name)) return reject(`unknown tool "${name}"`);
  const tool = name as ToolName;

  const parsed = schemas[tool].safeParse(input);
  if (!parsed.success) {
    return reject(`invalid arguments: ${z.prettifyError(parsed.error)}`);
  }
  if (tool === "run_tests") return { allowed: true, call: { tool } };

  const { path, content } = parsed.data as { path: string; content?: string };
  const problem = pathProblem(root, path, tool === "write_file" ? "write" : "read");
  if (problem) return reject(problem);

  const absolutePath = join(root, path);
  return tool === "write_file"
    ? { allowed: true, call: { tool, path, absolutePath, content: content! } }
    : { allowed: true, call: { tool, path, absolutePath } };
}

export function shapeOutput(root: string, text: string): string {
  const roots = [`${CONTAINER_WORKDIR}/`, `${root}/`];
  try {
    // The resolved form first: on macOS it contains the unresolved one.
    roots.unshift(`${realpathSync(root)}/`);
  } catch {
    // the directory is gone; the literal path is all there is to remove
  }

  let shaped = roots.reduce((out, prefix) => out.replaceAll(prefix, ""), text);
  shaped = shaped.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[redacted]");

  if (shaped.length <= MAX_OUTPUT_CHARS) return shaped;
  const cut = shaped.length - MAX_OUTPUT_CHARS;
  return `${shaped.slice(0, MAX_OUTPUT_CHARS)}\n[truncated ${cut} characters]`;
}
