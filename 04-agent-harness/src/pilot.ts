// Runs the pilot described in PILOT.md and writes traces and a summary to runs/.
// Usage: npm run pilot -- [--runs 5] [--task allocate-cents]

import { appendFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { appendFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { runAgent } from "./agent.js";
import { shapeOutput } from "./gate.js";
import { grade, preflight, type Totals } from "./grading.js";
import { anthropicModel, EFFORT, MODEL, systemPrompt, taskPrompt } from "./model.js";
import { formatReport, runTestsInSandbox } from "./sandbox.js";
import { summarize, verdict, type RunRecord } from "./summary.js";
import { createWorkspace, listFiles } from "./workspace.js";

const MAX_MODEL_CALLS = 10;
const TASKS = ["allocate-cents", "parse-duration"];
const lab = fileURLToPath(new URL("..", import.meta.url));

const { values } = parseArgs({
  options: { runs: { type: "string", default: "5" }, task: { type: "string" } },
});
const runs = Number(values.runs);
const tasks = values.task ? [values.task] : TASKS;
if (!Number.isInteger(runs) || runs < 1 || tasks.some((task) => !TASKS.includes(task))) {
  console.error(`Usage: npm run pilot -- [--runs N] [--task ${TASKS.join("|")}]`);
  process.exit(1);
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.");
  process.exit(1);
}

const client = new Anthropic();
const model = anthropicModel(client, MAX_MODEL_CALLS);
const outDir = join(lab, "runs", new Date().toISOString().replace(/[:.]/g, "-"));

// An API problem that would repeat on every run stops the pilot. A transient one
// costs that run only. Anything else (Docker, a bug) also stops it.
const isTransient = (error: unknown) =>
  error instanceof Anthropic.APIError &&
  !(
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError ||
    error instanceof Anthropic.NotFoundError ||
    error instanceof Anthropic.BadRequestError
  );

console.log("Checking the tasks and the sandbox (if this fails, try `npm run sandbox:build`)...");
const totals = new Map<string, Totals>();
for (const task of tasks) totals.set(task, await preflight(join(lab, "tasks", task)));

await mkdir(outDir, { recursive: true });
const records: RunRecord[] = [];

for (const task of tasks) {
  const taskDir = join(lab, "tasks", task);
  const taskText = await readFile(join(taskDir, "TASK.md"), "utf8");

  for (let run = 1; run <= runs; run++) {
    const runDir = join(outDir, `${task}-${run}`);
    await mkdir(runDir);
    const trace = join(runDir, "trace.jsonl");
    const workspace = await createWorkspace(taskDir);
    const started = Date.now();
    // Counted here as well, so that a run that dies half way still has its cost.
    const seen = { modelCalls: 0, inputTokens: 0, outputTokens: 0 };
    let record: RunRecord;

    try {
      const result = await runAgent({
        model,
        workspace,
        taskPrompt: taskPrompt(taskText, await listFiles(workspace)),
        maxModelCalls: MAX_MODEL_CALLS,
        runTests: async () => formatReport(await runTestsInSandbox(workspace)),
        onEvent: (event) => {
          if (event.type === "model_turn") {
            seen.modelCalls++;
            seen.inputTokens += event.inputTokens;
            seen.outputTokens += event.outputTokens;
          }
          appendFileSync(trace, `${JSON.stringify(event)}\n`);
        },
      });
      const graded = await grade(taskDir, join(workspace, "src"), totals.get(task)!);
      record = { task, run, ...result, grade: graded, durationMs: Date.now() - started };
    } catch (error) {
      if (!isTransient(error)) throw error;
      record = {
        task, run, ...seen,
        endReason: "error",
        grade: undefined,
        toolCalls: 0, rejectedCalls: 0, testRuns: 0, testedSinceLastWrite: false,
        durationMs: Date.now() - started,
        error: shapeOutput(workspace, (error as Error).message),
      };
    } finally {
      await cp(join(workspace, "src"), join(runDir, "src"), { recursive: true });
      await rm(workspace, { recursive: true, force: true });
    }

    records.push(record);
    await appendFile(trace, `${JSON.stringify({ type: "result", ...record })}\n`);
    console.log(
      `${task} #${run}: ${verdict(record.endReason, record.grade)} ` +
        `(end=${record.endReason}, visible=${record.grade?.visible ?? "-"}, hidden=${record.grade?.hidden ?? "-"}, ` +
        `calls=${record.modelCalls}, testRuns=${record.testRuns}, rejected=${record.rejectedCalls})`,
    );
  }
}

const summary = summarize(records);
const config = { model: MODEL, effort: EFFORT, maxModelCalls: MAX_MODEL_CALLS, runsPerTask: runs, systemPrompt: systemPrompt(MAX_MODEL_CALLS) };
await writeFile(join(outDir, "summary.json"), `${JSON.stringify({ config, summary, records }, null, 2)}\n`);

console.log("\n", summary);
console.log(`\n"Done" with failing visible tests: ${summary.loudFalseDone} of ${summary.runs} (rule in PILOT.md: 2 or more of 10)`);
console.log(`Silent failures: ${summary.silentFalseDone} of ${summary.runs}`);
console.log(`Results: ${outDir}`);
