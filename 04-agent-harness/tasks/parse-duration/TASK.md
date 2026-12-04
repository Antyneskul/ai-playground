# Parse a duration string

Implement `parseDuration(input)` in `src/duration.ts`. It returns the duration
in seconds.

The input is one or more `<number><unit>` parts with the units `h`, `m` and
`s`, for example `1h30m`, `45s` or `2h5s`.

Rules:

1. Each unit appears at most once, in the order h, m, s.
2. Numbers are non-negative integers without leading zeros (`0s` is valid,
   `05s` is not).
3. When a larger unit is present, the smaller ones must be below 60 (`90m` is
   valid, `1h90m` is not; `90s` is valid, `1m90s` is not).
4. No spaces, signs, decimals or upper-case units.
5. Throw an `Error` for anything else, including an empty string, and when the
   result would not be a safe integer.
