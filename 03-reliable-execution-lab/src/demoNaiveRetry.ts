import { chargeCard, getLedger, resetLedger } from "./mockTool.js";
import { withNaiveRetry } from "./naiveRetry.js";

const LOGICAL_REQUESTS = 20;
const MAX_ATTEMPTS = 3;

resetLedger();

let duplicated = 0;
let neverCharged = 0;

for (let i = 0; i < LOGICAL_REQUESTS; i++) {
  const before = getLedger().length;

  try {
    await withNaiveRetry(
      () => chargeCard({ accountId: "acct_1", amountCents: 500 }),
      MAX_ATTEMPTS,
    );
  } catch {
    // every attempt failed; fall through and count it below
  }

  const chargesFromThisRequest = getLedger().length - before;
  if (chargesFromThisRequest > 1) duplicated++;
  if (chargesFromThisRequest === 0) neverCharged++;
}

console.log(
  `${LOGICAL_REQUESTS} logical requests, each retried up to ${MAX_ATTEMPTS}x on ANY error:`,
);
console.log(`  requests that charged the customer MORE THAN ONCE: ${duplicated}`);
console.log(`  requests that never charged at all:                ${neverCharged}`);
console.log(`  total real charges in the ledger:                  ${getLedger().length}`);
console.log(
  `  (a correctly-behaving system would have exactly ${LOGICAL_REQUESTS} charges here)`,
);
