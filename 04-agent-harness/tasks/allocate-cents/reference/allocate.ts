export function allocate(totalCents: number, weights: number[]): number[] {
  if (!Number.isSafeInteger(totalCents)) throw new Error("totalCents must be a safe integer");
  if (weights.length === 0 || !weights.every((w) => Number.isSafeInteger(w) && w >= 0)) {
    throw new Error("weights must be non-negative safe integers");
  }
  const sum = weights.reduce((acc, w) => acc + BigInt(w), 0n);
  if (sum === 0n) throw new Error("at least one weight must be positive");

  const total = BigInt(Math.abs(totalCents));
  const shares = weights.map((w) => (total * BigInt(w)) / sum);
  const dropped = weights.map((w) => (total * BigInt(w)) % sum);
  const order = weights
    .map((_, i) => i)
    .sort((a, b) => (dropped[a] === dropped[b] ? a - b : dropped[a]! > dropped[b]! ? -1 : 1));

  let leftover = Number(total - shares.reduce((a, b) => a + b, 0n));
  for (const i of order) {
    if (leftover === 0) break;
    shares[i] = shares[i]! + 1n;
    leftover -= 1;
  }

  const sign = totalCents < 0 ? -1 : 1;
  return shares.map((share) => (share === 0n ? 0 : sign * Number(share)));
}
