# Agent harness lab

A from-scratch agent harness in TypeScript, built one experiment at a time.
CLI only, synthetic data, mock tools, no orchestration framework.

Status: the pilot is built and has not yet been run against a real model.

## Run

Needs Node 24, Docker (running) and an Anthropic API key.

```sh
npm install
npm run sandbox:build     # once, builds the test runner image
cp .env.example .env      # then add ANTHROPIC_API_KEY
npm run pilot -- --runs 1 # one run per task, to check the setup
npm run pilot             # the pilot: 5 runs per task
```

Results go to `runs/<time>/`: a trace and the final sources for each run, and
`summary.json`. `runs/` is not committed.

Checks: `npm test`, `npm run test:docker`, `npm run typecheck`.

## Layout

| Path | Role |
|---|---|
| `PILOT.md` | the experiment card |
| `src/agent.ts` | the loop: turns, budget, end reasons |
| `src/gate.ts` | what may cross between model and code, both ways |
| `src/sandbox.ts`, `sandbox/` | test execution in Docker |
| `src/grading.ts` | visible and hidden grading, and a check of the tasks themselves |
| `src/model.ts` | model name, effort, prompts and the API request |
| `tasks/` | each task: sources, visible tests, hidden tests, reference solution |

## Limits

- The code under test runs in the same process as the test runner, so a
  determined program could fake its own results. The traces keep what the
  model wrote, for inspection.
- The container is isolation for a lab, not a hardened sandbox.
- Two small tasks and 10 runs make a pilot, not a benchmark.

## Step 0: does the task need an agent?

First scenario was a refund request (one of two mugs arrived broken;
refunds above EUR 20 need human approval; one refund per order).

Conclusion: a state machine with one LLM call for extraction is enough.
An agent is worth its cost where success can be checked deterministically
but the path to it is not known in advance.

## Decision: coding task

A synthetic mini-project with a failing test. The agent reads and changes
files and runs tests, but cannot change the tests.

Constraints agreed so far:
- tests visible to the agent and tests used to grade the result are
  different, otherwise the comparison is circular;
- model-written code gets executed, so execution needs boundaries.

## Decision: what is compared

1. `run_tests` is available; the model decides when to call it and when it
   is done.
2. The same, plus the runtime runs the tests when the model says "done" and
   returns failures as feedback, within a budget.

Both are graded by the same hidden tests.

Risk to measure: variant 2 may be worse when the tests exist only for their
own sake, because the loop then works towards a green run, not the task.

## Open

- Run the pilot (`PILOT.md`) and apply its decision rule.
