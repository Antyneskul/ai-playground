import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { withTimeout, ClientTimeoutError } from "./timeout.js";

test("returns the result when it arrives before the deadline", async () => {
  assert.equal(await withTimeout(Promise.resolve("ok"), 50), "ok");
});

test("throws ClientTimeoutError when the deadline passes first", async () => {
  await assert.rejects(() => withTimeout(sleep(50), 10), ClientTimeoutError);
});
