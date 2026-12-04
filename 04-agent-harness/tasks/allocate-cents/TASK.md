# Split a payment into shares

`allocate(totalCents, weights)` in `src/allocate.ts` is wrong. Fix it.

It splits an amount in cents into integer shares proportional to `weights`.

Rules:

1. The result has one share per weight, in the same order, and the shares add
   up to exactly `totalCents`.
2. Each share starts as its proportional amount rounded towards zero. The cents
   left over are handed out one at a time to the shares with the largest
   dropped fraction; ties go to the earlier position.
3. A weight of 0 always gets 0.
4. A negative total (a refund) is split exactly like the positive amount, with
   every share negated. A zero share is `0`, never `-0`.
5. Throw an `Error` if `totalCents` is not a safe integer, if `weights` is
   empty, if any weight is not a non-negative safe integer, or if all weights
   are 0.
6. The result must be exact for any valid input, including when
   `totalCents * weight` is larger than `Number.MAX_SAFE_INTEGER`.
