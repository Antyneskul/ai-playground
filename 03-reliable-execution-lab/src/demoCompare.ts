import { chargeCard, getLedger, resetLedger } from "./mockTool.js";
import { chargeCardIdempotent, resetIdempotencyStore } from "./idempotency.js";
import { withNaiveRetry } from "./naiveRetry.js";

const LOGICAL_REQUESTS = 20;
const MAX_ATTEMPTS = 3;

// plan[i] holds the rolls for logical request i: one pre-generated value
// per possible attempt (index 0 = what attempt 1 would see, index 1 = what
// attempt 2 would see, ...). Both runs below read plan[i] with their own
// fresh cursor starting at 0, so request i's first *real* attempt in the
// naive run and request i's first *real* attempt in the idempotent run see
// the identical roll — that's what's held constant.
//
// What's deliberately NOT held constant: how many of those rolls get used.
// The naive run calls the real service on every attempt, so it advances
// its cursor once per attempt. The idempotent run skips the real service
// whenever it already has a cached result for that key, so it can resolve
// a logical request after consuming fewer rolls than the naive run did for
// the same request. That gap is the thing this demo exists to show, not a
// fairness bug: it's fewer real calls to the unreliable service, not a
// different roll of the dice for the calls that do happen.
function buildRollPlan(): number[][] {
  return Array.from({ length: LOGICAL_REQUESTS }, () =>
    Array.from({ length: MAX_ATTEMPTS }, () => Math.random()),
  );
}

type Stats = {
  resolved: number;
  unresolved: number;
  clientAttempts: number;
  realCharges: number;
  requestsChargedMoreThanOnce: number;
};

async function runNaive(plan: number[][]): Promise<Stats> {
  resetLedger();
  let resolved = 0;
  let clientAttempts = 0;
  let requestsChargedMoreThanOnce = 0;

  for (const rolls of plan) {
    let cursor = 0;
    const random = () => rolls[cursor++];
    const before = getLedger().length;

    try {
      await withNaiveRetry(() => {
        clientAttempts++;
        return chargeCard({ accountId: "acct_1", amountCents: 500 }, random);
      }, MAX_ATTEMPTS);
      resolved++;
    } catch {
      // exhausted all attempts without a result
    }

    if (getLedger().length - before > 1) requestsChargedMoreThanOnce++;
  }

  return {
    resolved,
    unresolved: plan.length - resolved,
    clientAttempts,
    realCharges: getLedger().length,
    requestsChargedMoreThanOnce,
  };
}

async function runIdempotent(plan: number[][]): Promise<Stats> {
  resetLedger();
  resetIdempotencyStore();
  let resolved = 0;
  let clientAttempts = 0;
  let requestsChargedMoreThanOnce = 0;

  for (let i = 0; i < plan.length; i++) {
    const rolls = plan[i];
    let cursor = 0;
    const random = () => rolls[cursor++];
    const key = `logical-request-${i}`;
    const before = getLedger().length;

    try {
      await withNaiveRetry(() => {
        clientAttempts++;
        return chargeCardIdempotent(key, { accountId: "acct_1", amountCents: 500 }, random);
      }, MAX_ATTEMPTS);
      resolved++;
    } catch {
      // exhausted all attempts without a result — the key may still hold
      // exactly one successful charge the caller never learned about.
    }

    if (getLedger().length - before > 1) requestsChargedMoreThanOnce++;
  }

  return {
    resolved,
    unresolved: plan.length - resolved,
    clientAttempts,
    realCharges: getLedger().length,
    requestsChargedMoreThanOnce,
  };
}

function printStats(label: string, stats: Stats) {
  console.log(label);
  console.log(`  logical requests:              ${LOGICAL_REQUESTS}`);
  console.log(`  resolved (caller got a result): ${stats.resolved}`);
  console.log(`  unresolved (gave up):           ${stats.unresolved}`);
  console.log(`  client-side attempts made:      ${stats.clientAttempts}`);
  console.log(`  real charges in the ledger:     ${stats.realCharges}`);
  console.log(`  requests charged MORE THAN ONCE: ${stats.requestsChargedMoreThanOnce}`);
  console.log();
}

const plan = buildRollPlan();
const naive = await runNaive(plan);
const idempotent = await runIdempotent(plan);

printStats("Naive retry — retries blindly, no idempotency key:", naive);
printStats("Idempotent retry — same key reused across attempts:", idempotent);

console.log(
  [
    "Same underlying outcome sequence fed to both runs. The idempotent run's",
    '"requests charged MORE THAN ONCE" is 0 by construction — that is the',
    'guarantee: "at most one charge per logical request," not "the caller',
    'always finds out." A request can still end up unresolved (e.g. a lost',
    "response followed by running out of attempts before anyone fetches the",
    "cached result) with its one real charge sitting in the ledger, unseen.",
    "Bounded retries buy safety here, not liveness.",
  ].join("\n"),
);
