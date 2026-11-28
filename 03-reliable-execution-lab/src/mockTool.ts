import { setTimeout as sleep } from "node:timers/promises";

export type ChargeRequest = {
  accountId: string;
  amountCents: number;
};

export type ChargeOptions = {
  /** How long the response takes to come back once the charge has happened. */
  responseDelayMs?: number;
};

export type ChargeResult = {
  chargeId: string;
  accountId: string;
  amountCents: number;
};

export class ChargeFailedError extends Error {
  constructor() {
    super("charge failed: card declined");
    this.name = "ChargeFailedError";
  }
}

export class ResponseLostError extends Error {
  constructor() {
    super("charge may have gone through, but the response was lost");
    this.name = "ResponseLostError";
  }
}

// The two cut points on the [0, 1) line that `random()` lands on.
// Below FAIL_CUTOFF: clean failure, nothing happens.
// Between FAIL_CUTOFF and LOST_CUTOFF: charge happens, response is lost.
// Above LOST_CUTOFF: clean success.
const FAIL_CUTOFF = 0.15;
const LOST_CUTOFF = FAIL_CUTOFF + 0.2;

let nextChargeId = 1;

// Represents the side effect inside the remote service: it happens (or
// doesn't) independently of whatever the caller ends up observing.
const ledger: ChargeResult[] = [];

// Returns copies, never the stored entries — callers must not be able to
// corrupt the "real world" side effect just by mutating what they get back.
export function getLedger(): readonly ChargeResult[] {
  return ledger.map((entry) => ({ ...entry }));
}

export function resetLedger(): void {
  ledger.length = 0;
  nextChargeId = 1;
}

export type ChargeOutcome =
  | { kind: "success"; result: ChargeResult }
  | { kind: "lostResponse"; result: ChargeResult };

/**
 * The server-side view of a charge attempt. Unlike `chargeCard` below, this
 * never hides the result on a "lost response" — it returns the outcome kind
 * alongside the actual result, because inside the service boundary the
 * charge and its result are known; only the trip back to the caller is
 * unreliable. This is what an idempotency layer sits on top of: it has
 * access to the true outcome even when the client never will.
 *
 * `random` is injectable so outcomes are deterministic in tests.
 */
export async function chargeCardRaw(
  request: ChargeRequest,
  random: () => number = Math.random,
  options: ChargeOptions = {},
): Promise<ChargeOutcome> {
  const roll = random();

  if (roll < FAIL_CUTOFF) {
    throw new ChargeFailedError();
  }

  const result: ChargeResult = {
    chargeId: `ch_${nextChargeId++}`,
    accountId: request.accountId,
    amountCents: request.amountCents,
  };
  ledger.push(result);

  // Deliberately after the side effect: a caller that gives up during this
  // wait has already been charged.
  if (options.responseDelayMs) {
    await sleep(options.responseDelayMs);
  }

  if (roll < LOST_CUTOFF) {
    return { kind: "lostResponse", result };
  }

  return { kind: "success", result };
}

/**
 * A mock external "charge card" tool with three possible outcomes:
 *  - clean success: the charge happens, caller gets the result
 *  - clean failure: the charge never happens, caller gets an error
 *  - lost response: the charge happens, but the caller only sees an error
 *
 * The third case is the dangerous one: from the caller's side it is
 * indistinguishable from a clean failure, but retrying blindly means the
 * charge happens again. This is the plain, non-idempotent client view —
 * see `chargeCardRaw` for the server-side view that an idempotency layer
 * needs.
 */
export async function chargeCard(
  request: ChargeRequest,
  random: () => number = Math.random,
): Promise<ChargeResult> {
  const outcome = await chargeCardRaw(request, random);

  if (outcome.kind === "lostResponse") {
    throw new ResponseLostError();
  }

  // A copy, not `outcome.result` itself — that object is the one sitting
  // in the ledger, and handing it out directly would let a caller mutate
  // the ledger just by mutating its own return value.
  return { ...outcome.result };
}
