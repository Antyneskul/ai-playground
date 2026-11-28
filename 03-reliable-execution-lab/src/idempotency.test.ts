import { test } from "node:test";
import assert from "node:assert/strict";
import { getLedger, resetLedger, ChargeFailedError, ResponseLostError } from "./mockTool.js";
import { chargeCardIdempotent, resetIdempotencyStore, IdempotencyConflictError } from "./idempotency.js";
import { withTimeout, ClientTimeoutError } from "./timeout.js";

const request = { accountId: "acct_1", amountCents: 500 };

function reset() {
  resetLedger();
  resetIdempotencyStore();
}

const neverRoll = () => {
  throw new Error("random should not be called again for this key");
};

test("a repeated call with the same key and payload returns the original result without re-charging", async () => {
  reset();
  const first = await chargeCardIdempotent("key-1", request, () => 0.9); // success
  const second = await chargeCardIdempotent("key-1", request, neverRoll);
  assert.deepEqual(second, first);
  assert.equal(getLedger().length, 1);
});

test("core case: charge succeeds, response is lost, retry with the same key yields exactly one ledger entry", async () => {
  reset();
  // FAIL_CUTOFF=0.15, LOST_CUTOFF=0.35 in mockTool.ts — 0.2 lands in the
  // "charge happened, response lost" band.
  await assert.rejects(() => chargeCardIdempotent("key-1", request, () => 0.2), ResponseLostError);
  assert.equal(getLedger().length, 1);

  const result = await chargeCardIdempotent("key-1", request, neverRoll);
  assert.equal(getLedger().length, 1);
  assert.equal(result.chargeId, getLedger()[0].chargeId);
});

test("different keys for the same payload create separate charges", async () => {
  reset();
  await chargeCardIdempotent("key-1", request, () => 0.9);
  await chargeCardIdempotent("key-2", request, () => 0.9);
  assert.equal(getLedger().length, 2);
});

test("reusing a key with a different account or amount throws a conflict error", async () => {
  reset();
  await chargeCardIdempotent("key-1", request, () => 0.9);
  await assert.rejects(
    () => chargeCardIdempotent("key-1", { accountId: "acct_1", amountCents: 999 }, () => 0.9),
    IdempotencyConflictError,
  );
  assert.equal(getLedger().length, 1);
});

test("a clean failure does not reserve the key: the next attempt gets a fresh roll", async () => {
  reset();
  await assert.rejects(() => chargeCardIdempotent("key-1", request, () => 0), ChargeFailedError);
  assert.equal(getLedger().length, 0);

  const result = await chargeCardIdempotent("key-1", request, () => 0.9);
  assert.equal(getLedger().length, 1);
  assert.equal(result.accountId, "acct_1");
});

test("concurrent requests with the same key create at most one charge", async () => {
  reset();
  const [r1, r2, r3] = await Promise.all([
    chargeCardIdempotent("key-1", request, () => 0.9),
    chargeCardIdempotent("key-1", request, () => 0.9),
    chargeCardIdempotent("key-1", request, () => 0.9),
  ]);
  assert.equal(getLedger().length, 1);
  assert.deepEqual(r1, r2);
  assert.deepEqual(r2, r3);
});

test("concurrent callers all see the lost response, but a later retry with the same key still returns the stored result without recharging", async () => {
  reset();
  const lostResponseRoll = 0.2; // lands in the "charge happened, response lost" band

  const settled = await Promise.allSettled([
    chargeCardIdempotent("key-1", request, () => lostResponseRoll),
    chargeCardIdempotent("key-1", request, () => lostResponseRoll),
    chargeCardIdempotent("key-1", request, () => lostResponseRoll),
  ]);

  // Every concurrent caller rode the same underlying attempt, so every one
  // of them observes the same outcome — here, all of them see the response
  // as lost, even though the charge genuinely went through once.
  for (const outcome of settled) {
    assert.equal(outcome.status, "rejected");
    if (outcome.status === "rejected") {
      assert.ok(outcome.reason instanceof ResponseLostError);
    }
  }
  assert.equal(getLedger().length, 1);

  // Regardless of what those callers saw, the key is already resolved —
  // a subsequent retry gets the cached result and does not charge again.
  const retry = await chargeCardIdempotent("key-1", request, neverRoll);
  assert.equal(getLedger().length, 1);
  assert.equal(retry.chargeId, getLedger()[0].chargeId);
});

test("mutating a returned result does not affect the stored or ledgered record", async () => {
  reset();
  const first = await chargeCardIdempotent("key-1", request, () => 0.9);
  first.amountCents = 999999;

  const second = await chargeCardIdempotent("key-1", request, neverRoll);
  assert.equal(second.amountCents, 500);
  assert.equal(getLedger()[0].amountCents, 500);
});

test("timeout after success: a retry with the same key while the response is still on its way does not charge again", async () => {
  reset();
  await assert.rejects(
    () => withTimeout(chargeCardIdempotent("key-1", request, () => 0.9, { responseDelayMs: 50 }), 10),
    ClientTimeoutError,
  );
  // The client gave up, but the charge had already happened.
  assert.equal(getLedger().length, 1);

  const retry = await chargeCardIdempotent("key-1", request, neverRoll);
  assert.equal(retry.chargeId, getLedger()[0].chargeId);
  assert.equal(getLedger().length, 1);
});
