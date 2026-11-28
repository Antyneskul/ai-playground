# Reliable execution lab

A small, in-memory exploration of what it takes to call an unreliable
remote tool safely: retries, idempotency keys, and the ambiguous "did it
actually happen?" outcome.

## What's here

- `src/mockTool.ts` — a mock `chargeCard` with three outcomes (clean
  success, clean failure, charge-happened-but-response-lost), plus
  `chargeCardRaw`, the server-side view that an idempotency layer needs.
- `src/naiveRetry.ts` — a retry loop with no awareness of *why* a call
  failed. Retrying it on top of `chargeCard` produces duplicate charges.
- `src/idempotency.ts` — `chargeCardIdempotent`, which guarantees **at
  most one charge per idempotency key**, even across retries, failures,
  and concurrent callers.
- `src/timeout.ts` — `withTimeout`, a client that stops waiting without
  cancelling the work. With the mock's `responseDelayMs`, this gives a
  timeout after the charge has already happened.
- `src/demo.ts`, `src/demoNaiveRetry.ts`, `src/demoCompare.ts` — runnable
  demonstrations, in that order of complexity.

## Out of scope

This is a learning exercise, not a production pattern. It deliberately
leaves out:

- **Durable storage.** The idempotency store and the ledger are both
  plain in-memory `Map`/array instances. Restart the process and
  everything is gone.
- **Crash recovery.** A real service can crash mid-charge, after the
  side effect but before the idempotency record is written (or vice
  versa). This lab's single-process, single-await-chain model can't
  represent that failure window.
- **Key expiry / retention.** Real idempotency stores need a TTL so old
  keys don't accumulate forever. There's none here — `resetIdempotencyStore()`
  is the only way entries ever go away.
- **Cross-process concurrency.** `chargeCardIdempotent`'s dedup of
  concurrent callers (`src/idempotency.ts`) only works because it's a
  single `Map` in one process, and because a JS async function runs
  synchronously up to its first `await` — so a second call for the same
  key always finds the first call's "pending" record already written
  before either one yields. Across multiple processes or replicas, that
  ordering guarantee is gone: you'd need the idempotency record itself
  to live in shared storage with an atomic write (e.g. a unique
  constraint or compare-and-swap in a database) to get the same "only
  one charge" property.

The guarantee this lab does demonstrate is narrow and precise: **at most
one charge per logical request, provided every retry of that request
reuses its idempotency key.** It is not "the caller is guaranteed to find
out what happened," and it is not "retries will eventually succeed" —
bounded retries buy safety, not liveness. A caller that generates a new
key per retry gets no protection at all; the guarantee lives entirely in
the discipline of key reuse.
