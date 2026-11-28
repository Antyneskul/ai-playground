import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chargeCard,
  getLedger,
  resetLedger,
  ChargeFailedError,
  ResponseLostError,
} from "./mockTool.js";

const request = { accountId: "acct_1", amountCents: 1000 };

test("clean failure: throws and leaves no trace in the ledger", async () => {
  resetLedger();
  await assert.rejects(() => chargeCard(request, () => 0), ChargeFailedError);
  assert.equal(getLedger().length, 0);
});

test("lost response: charge is recorded even though the caller sees an error", async () => {
  resetLedger();
  await assert.rejects(() => chargeCard(request, () => 0.2), ResponseLostError);
  assert.equal(getLedger().length, 1);
});

test("clean success: caller gets the result that matches the ledger", async () => {
  resetLedger();
  const result = await chargeCard(request, () => 0.9);
  assert.equal(getLedger().length, 1);
  assert.deepEqual(getLedger()[0], result);
});

test("chargeCard does not leak a mutable reference to its ledger entry", async () => {
  resetLedger();
  const result = await chargeCard(request, () => 0.9);
  result.amountCents = 999999;
  assert.equal(getLedger()[0].amountCents, 1000);
});

test("getLedger does not leak mutable references to its entries", async () => {
  resetLedger();
  await chargeCard(request, () => 0.9);
  const snapshot = getLedger();
  (snapshot[0] as { amountCents: number }).amountCents = 999999;
  assert.equal(getLedger()[0].amountCents, 1000);
});
