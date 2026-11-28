import {
  chargeCardRaw,
  ResponseLostError,
  type ChargeOptions,
  type ChargeOutcome,
  type ChargeRequest,
  type ChargeResult,
} from "./mockTool.js";

type StoredRequest = Pick<ChargeRequest, "accountId" | "amountCents">;

type IdempotencyRecord =
  | { status: "pending"; request: StoredRequest; attempt: Promise<ChargeOutcome> }
  | { status: "completed"; request: StoredRequest; result: ChargeResult };

// In-memory only: a real service would need this durable and
// crash-recoverable, with keys expiring after some retention window. None
// of that is modeled here — see README.md for what this lab leaves out.
const store = new Map<string, IdempotencyRecord>();

export function resetIdempotencyStore(): void {
  store.clear();
}

export class IdempotencyConflictError extends Error {
  constructor(key: string) {
    super(`idempotency key "${key}" was reused with a different account or amount`);
    this.name = "IdempotencyConflictError";
  }
}

function sameRequest(a: StoredRequest, b: StoredRequest): boolean {
  return a.accountId === b.accountId && a.amountCents === b.amountCents;
}

// Defend the ledger's own objects from caller mutation: every value handed
// back to a caller is a copy, never the record `chargeCardRaw` stored.
function cloneResult(result: ChargeResult): ChargeResult {
  return { ...result };
}

function deliver(outcome: ChargeOutcome): ChargeResult {
  if (outcome.kind === "lostResponse") {
    // The charge went through and is already recorded under this key —
    // only *this* attempt's view of the response is lost. A retry with the
    // same key will hit the "completed" branch below and get it.
    throw new ResponseLostError();
  }
  return cloneResult(outcome.result);
}

/**
 * The idempotent front door to `chargeCardRaw`. Conceptually this lives on
 * the server side of the wire: it is what guarantees "at most one charge
 * per key", independent of whatever the network does to the response on
 * its way back to any particular caller.
 *
 * Contract:
 *  - Same key + same payload, called again: returns the original result,
 *    no new charge.
 *  - Same key + different payload: throws IdempotencyConflictError.
 *  - Concurrent callers with the same key: only one of them actually
 *    reaches `chargeCardRaw`; the rest ride along with that attempt.
 *  - A clean failure does not reserve the key — the next attempt gets a
 *    fresh roll.
 */
export async function chargeCardIdempotent(
  key: string,
  request: ChargeRequest,
  random: () => number = Math.random,
  options: ChargeOptions = {},
): Promise<ChargeResult> {
  const storedRequest: StoredRequest = {
    accountId: request.accountId,
    amountCents: request.amountCents,
  };

  const existing = store.get(key);

  if (existing) {
    if (!sameRequest(existing.request, storedRequest)) {
      throw new IdempotencyConflictError(key);
    }
    if (existing.status === "completed") {
      return cloneResult(existing.result);
    }
    // Already in flight for this exact key + payload: ride along instead
    // of starting a second real charge.
    return existing.attempt.then(deliver);
  }

  const attempt = chargeCardRaw(request, random, options);
  store.set(key, { status: "pending", request: storedRequest, attempt });

  // Registered before the `await` below, so this settles the record for
  // every rider (including this call) before any of them act on it.
  attempt.then(
    (outcome) => {
      store.set(key, { status: "completed", request: storedRequest, result: outcome.result });
    },
    () => {
      // Clean failure: nothing happened server-side, so don't leave a
      // stuck key behind — the next attempt should get a fresh roll.
      store.delete(key);
    },
  );

  const outcome = await attempt;
  return deliver(outcome);
}
