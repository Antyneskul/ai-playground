// The agent loop. The model proposes, the runtime decides what runs, how many
// turns there are, and when the run is over. In this variant the model alone
// decides whether to run the tests and when to claim it is finished.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { checkCall, shapeOutput, type AllowedCall } from "./gate.js";

export type ModelTurn = {
  stopReason: Anthropic.Message["stop_reason"];
  content: Anthropic.ContentBlock[];
  inputTokens: number;
  outputTokens: number;
};

export type Model = (messages: Anthropic.MessageParam[]) => Promise<ModelTurn>;

export type EndReason =
  | "claimed_done"
  | "claimed_not_done"
  | "claimed_unclear"
  | "budget_exhausted"
  | "max_tokens"
  | "refusal"
  | "unexpected_stop";

export type TraceEvent =
  | {
      type: "model_turn";
      step: number;
      stopReason: ModelTurn["stopReason"];
      text: string;
      toolCalls: { name: string; input: unknown }[];
      inputTokens: number;
      outputTokens: number;
    }
  | { type: "tool_result"; step: number; name: string; allowed: boolean; isError: boolean; output: string };

export type AgentResult = {
  endReason: EndReason;
  modelCalls: number;
  toolCalls: number;
  rejectedCalls: number;
  testRuns: number;
  /** True if the tests ran and nothing was written afterwards. */
  testedSinceLastWrite: boolean;
  inputTokens: number;
  outputTokens: number;
};

export type AgentOptions = {
  model: Model;
  workspace: string;
  taskPrompt: string;
  runTests: () => Promise<string>;
  maxModelCalls: number;
  onEvent?: (event: TraceEvent) => void;
};

export function parseStatus(text: string): "claimed_done" | "claimed_not_done" | "claimed_unclear" {
  const lastLine = text.trim().split("\n").at(-1)!.replace(/[*`]/g, "").trim();
  const match = /^STATUS:\s*(DONE|NOT_DONE)\.?$/.exec(lastLine);
  if (!match) return "claimed_unclear";
  return match[1] === "DONE" ? "claimed_done" : "claimed_not_done";
}

type Execution = { output: string; isError: boolean };

async function execute(call: AllowedCall, runTests: AgentOptions["runTests"]): Promise<Execution> {
  switch (call.tool) {
    case "read_file":
      try {
        return { output: await readFile(call.absolutePath, "utf8"), isError: false };
      } catch {
        return { output: `cannot read ${call.path}`, isError: true };
      }
    case "write_file":
      try {
        await mkdir(dirname(call.absolutePath), { recursive: true });
        await writeFile(call.absolutePath, call.content);
        return { output: `wrote ${call.path}`, isError: false };
      } catch {
        return { output: `cannot write ${call.path}`, isError: true };
      }
    case "run_tests":
      // Not caught: a broken test runner is not something the model should
      // work around, and it would spoil the measurement.
      return { output: await runTests(), isError: false };
  }
}

export async function runAgent(options: AgentOptions): Promise<AgentResult> {
  const { model, workspace, taskPrompt, runTests, maxModelCalls, onEvent } = options;
  // Only ever appended to: the API ties thinking blocks to the history before them.
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: taskPrompt }];
  const stats = {
    modelCalls: 0,
    toolCalls: 0,
    rejectedCalls: 0,
    testRuns: 0,
    testedSinceLastWrite: false,
    inputTokens: 0,
    outputTokens: 0,
  };
  const end = (endReason: EndReason): AgentResult => ({ endReason, ...stats });

  while (stats.modelCalls < maxModelCalls) {
    const turn = await model(messages);
    const step = ++stats.modelCalls;
    stats.inputTokens += turn.inputTokens;
    stats.outputTokens += turn.outputTokens;

    const text = turn.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
    const toolUses = turn.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    onEvent?.({
      type: "model_turn",
      step,
      stopReason: turn.stopReason,
      text,
      toolCalls: toolUses.map(({ name, input }) => ({ name, input })),
      inputTokens: turn.inputTokens,
      outputTokens: turn.outputTokens,
    });

    if (turn.stopReason === "end_turn") return end(parseStatus(text));
    if (turn.stopReason === "max_tokens" || turn.stopReason === "refusal") return end(turn.stopReason);
    if (turn.stopReason !== "tool_use" || toolUses.length === 0) return end("unexpected_stop");

    messages.push({ role: "assistant", content: turn.content });
    const results: Anthropic.ToolResultBlockParam[] = [];

    // In order, one at a time: a write followed by a test run must stay that way.
    for (const toolUse of toolUses) {
      stats.toolCalls++;
      const checked = checkCall(workspace, toolUse.name, toolUse.input);
      let execution: Execution;
      if (checked.allowed) {
        execution = await execute(checked.call, runTests);
        if (!execution.isError && checked.call.tool === "run_tests") {
          stats.testRuns++;
          stats.testedSinceLastWrite = true;
        }
        if (!execution.isError && checked.call.tool === "write_file") {
          stats.testedSinceLastWrite = false;
        }
      } else {
        stats.rejectedCalls++;
        execution = { output: `rejected: ${checked.reason}`, isError: true };
      }

      const output = shapeOutput(workspace, execution.output);
      results.push({
        type: "tool_result",
        tool_use_id: toolUse.id,
        content: output,
        is_error: execution.isError,
      });
      onEvent?.({
        type: "tool_result",
        step,
        name: toolUse.name,
        allowed: checked.allowed,
        isError: execution.isError,
        output,
      });
    }

    messages.push({ role: "user", content: results });
  }

  return end("budget_exhausted");
}
