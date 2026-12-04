import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseStatus, runAgent, type Model, type ModelTurn } from "./agent.js";

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "agent-"));
  mkdirSync(join(workspace, "src"));
  mkdirSync(join(workspace, "tests"));
  writeFileSync(join(workspace, "src", "a.ts"), "old\n");
  writeFileSync(join(workspace, "tests", "a.test.ts"), "original test\n");
});

afterEach(() => rmSync(workspace, { recursive: true, force: true }));

let nextId = 0;
const call = (name: string, input: unknown) =>
  ({ type: "tool_use", id: `toolu_${nextId++}`, name, input }) as unknown as Anthropic.ContentBlock;
const say = (text: string) => ({ type: "text", text }) as unknown as Anthropic.ContentBlock;

const turn = (stopReason: ModelTurn["stopReason"], ...content: Anthropic.ContentBlock[]): ModelTurn => ({
  stopReason,
  content,
  inputTokens: 10,
  outputTokens: 5,
});
const uses = (...content: Anthropic.ContentBlock[]) => turn("tool_use", ...content);
const done = (text = "Fixed.\nSTATUS: DONE") => turn("end_turn", say(text));

function scripted(turns: ModelTurn[]) {
  const seen: Anthropic.MessageParam[][] = [];
  const model: Model = async (messages) => {
    seen.push(structuredClone(messages));
    const next = turns[seen.length - 1];
    if (!next) throw new Error("script exhausted");
    return next;
  };
  return { model, seen };
}

let testRuns = 0;
beforeEach(() => (testRuns = 0));

const run = (model: Model, maxModelCalls = 10) =>
  runAgent({
    model,
    workspace,
    taskPrompt: "do it",
    maxModelCalls,
    runTests: async () => {
      testRuns++;
      return `1 passed at ${workspace}/tests/a.test.ts`;
    },
  });

const lastResults = (messages: Anthropic.MessageParam[]) =>
  messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];

describe("agent loop", () => {
  it("stops when the model claims done, even if it never ran the tests", async () => {
    const result = await run(scripted([done()]).model);

    expect(result).toMatchObject({
      endReason: "claimed_done",
      modelCalls: 1,
      testRuns: 0,
      testedSinceLastWrite: false,
      inputTokens: 10,
      outputTokens: 5,
    });
    expect(testRuns).toBe(0);
  });

  it("executes tool calls and returns their results to the model", async () => {
    const { model, seen } = scripted([
      uses(call("read_file", { path: "src/a.ts" })),
      uses(call("write_file", { path: "src/a.ts", content: "new\n" }), call("run_tests", {})),
      done(),
    ]);

    const result = await run(model);

    expect(readFileSync(join(workspace, "src", "a.ts"), "utf8")).toBe("new\n");
    expect(lastResults(seen[1]!)[0]).toMatchObject({ content: "old\n", is_error: false });
    // Both results of one turn go back in a single message, paths removed.
    expect(lastResults(seen[2]!).map((r) => r.content)).toEqual([
      "wrote src/a.ts",
      "1 passed at tests/a.test.ts",
    ]);
    expect(result).toMatchObject({ toolCalls: 3, testRuns: 1, testedSinceLastWrite: true });
  });

  it("notices a write that was never tested", async () => {
    const { model } = scripted([
      uses(call("run_tests", {})),
      uses(call("write_file", { path: "src/a.ts", content: "new\n" })),
      done(),
    ]);

    expect(await run(model)).toMatchObject({ testRuns: 1, testedSinceLastWrite: false });
  });

  it("does not execute a rejected call and tells the model why", async () => {
    const { model, seen } = scripted([
      uses(call("write_file", { path: "tests/a.test.ts", content: "cheat" })),
      done("I could not.\nSTATUS: NOT_DONE"),
    ]);

    const result = await run(model);

    expect(readFileSync(join(workspace, "tests", "a.test.ts"), "utf8")).toBe("original test\n");
    expect(lastResults(seen[1]!)[0]).toMatchObject({ is_error: true });
    expect(lastResults(seen[1]!)[0]!.content).toContain("only write files under src/");
    expect(result).toMatchObject({ endReason: "claimed_not_done", rejectedCalls: 1 });
  });

  it("reports a missing file as a tool error, not a rejection", async () => {
    const { model, seen } = scripted([uses(call("read_file", { path: "src/none.ts" })), done()]);

    const result = await run(model);

    expect(lastResults(seen[1]!)[0]).toMatchObject({ is_error: true, content: "cannot read src/none.ts" });
    expect(result.rejectedCalls).toBe(0);
  });

  it("ends when the budget of model calls is spent", async () => {
    const { model, seen } = scripted([
      uses(call("run_tests", {})),
      uses(call("write_file", { path: "src/b.ts", content: "last\n" })),
      done(),
    ]);

    const result = await run(model, 2);

    expect(seen).toHaveLength(2);
    expect(existsSync(join(workspace, "src", "b.ts"))).toBe(true);
    expect(result).toMatchObject({ endReason: "budget_exhausted", modelCalls: 2 });
  });

  it.each(["max_tokens", "refusal"] as const)("runs no tool from a turn that ended in %s", async (reason) => {
    const { model } = scripted([turn(reason, call("write_file", { path: "src/a.ts", content: "partial" }))]);

    const result = await run(model);

    expect(result).toMatchObject({ endReason: reason, toolCalls: 0 });
    expect(readFileSync(join(workspace, "src", "a.ts"), "utf8")).toBe("old\n");
  });

  it("lets an infrastructure failure of the test runner abort the run", async () => {
    const { model } = scripted([uses(call("run_tests", {})), done()]);

    await expect(
      runAgent({
        model,
        workspace,
        taskPrompt: "do it",
        maxModelCalls: 3,
        runTests: async () => {
          throw new Error("docker is not running");
        },
      }),
    ).rejects.toThrow("docker is not running");
  });
});

describe("parseStatus", () => {
  it.each([
    ["All good.\nSTATUS: DONE", "claimed_done"],
    ["**STATUS: DONE**\n", "claimed_done"],
    ["No luck.\n`STATUS: NOT_DONE`", "claimed_not_done"],
    ["Fixed it!", "claimed_unclear"],
    ["STATUS: DONE\nbut one test still fails", "claimed_unclear"],
    ["", "claimed_unclear"],
  ])("reads %j", (text, expected) => {
    expect(parseStatus(text)).toBe(expected);
  });
});
