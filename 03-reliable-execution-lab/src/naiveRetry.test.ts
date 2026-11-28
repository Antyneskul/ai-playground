import { test } from "node:test";
import assert from "node:assert/strict";
import { withNaiveRetry } from "./naiveRetry.js";

test("returns the first success without exhausting attempts", async () => {
  let calls = 0;
  const result = await withNaiveRetry(async () => {
    calls++;
    return "ok";
  }, 3);
  assert.equal(result, "ok");
  assert.equal(calls, 1);
});

test("retries on failure until it succeeds", async () => {
  let calls = 0;
  const result = await withNaiveRetry(async () => {
    calls++;
    if (calls < 3) throw new Error("not yet");
    return "ok";
  }, 5);
  assert.equal(result, "ok");
  assert.equal(calls, 3);
});

test("throws the last error once attempts are exhausted", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      withNaiveRetry(async () => {
        calls++;
        throw new Error(`fail ${calls}`);
      }, 3),
    /fail 3/,
  );
  assert.equal(calls, 3);
});
