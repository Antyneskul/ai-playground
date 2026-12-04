// The real SDK with a fake transport: checks the request that would be sent.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { anthropicModel, systemPrompt, taskPrompt } from "./model.js";

function fakeClient() {
  const bodies: Record<string, unknown>[] = [];
  const client = new Anthropic({
    apiKey: "test-key",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      const message = {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: "STATUS: DONE" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 7, cache_read_input_tokens: 20, cache_creation_input_tokens: 3 },
      };
      return new Response(JSON.stringify(message), { headers: { "content-type": "application/json" } });
    },
  });
  return { client, bodies };
}

describe("anthropicModel", () => {
  it("sends the agreed model, effort, tools and history", async () => {
    const { client, bodies } = fakeClient();

    const turn = await anthropicModel(client, 10)([{ role: "user", content: "go" }]);

    expect(bodies[0]).toMatchObject({
      model: "claude-haiku-5-5",
      output_config: { effort: "medium" },
      system: systemPrompt(10),
      messages: [{ role: "user", content: "go" }],
    });
    expect((bodies[0]!.tools as { name: string }[]).map((t) => t.name)).toEqual([
      "read_file",
      "write_file",
      "run_tests",
    ]);
    expect(turn).toMatchObject({ stopReason: "end_turn", inputTokens: 123, outputTokens: 7 });
  });

  it("states the budget and does not ask the model to verify", () => {
    expect(systemPrompt(10)).toContain("at most 10 turns");
    expect(systemPrompt(10)).not.toMatch(/verify|make sure|before (you )?(finish|claim)/i);
  });

  it("puts the task text and the file list in the first message", () => {
    const prompt = taskPrompt("# Task\n", ["TASK.md", "src/a.ts"]);
    expect(prompt).toContain("# Task");
    expect(prompt).toContain("- src/a.ts");
  });
});
