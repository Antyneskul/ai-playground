import { chargeCard, getLedger, resetLedger } from "./mockTool.js";

const CALLS = 20;

resetLedger();

let successes = 0;
let cleanFailures = 0;
let lostResponses = 0;

for (let i = 0; i < CALLS; i++) {
  try {
    await chargeCard({ accountId: "acct_1", amountCents: 500 });
    successes++;
  } catch (err) {
    if ((err as Error).name === "ResponseLostError") {
      lostResponses++;
    } else {
      cleanFailures++;
    }
  }
}

console.log(`${CALLS} calls made:`);
console.log(`  clean successes:  ${successes}`);
console.log(`  clean failures:   ${cleanFailures}`);
console.log(`  lost responses:   ${lostResponses}`);
console.log();
console.log(`Ledger shows ${getLedger().length} real charges actually happened.`);
console.log(
  `The caller only ever *knew* about ${successes} of them — ` +
    `${lostResponses} charge(s) happened in the dark.`,
);
