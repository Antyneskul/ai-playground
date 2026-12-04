const PATTERN = /^(?:(0|[1-9]\d*)h)?(?:(0|[1-9]\d*)m)?(?:(0|[1-9]\d*)s)?$/;

export function parseDuration(input: string): number {
  const match = PATTERN.exec(input);
  if (input === "" || !match) throw new Error(`invalid duration: ${input}`);

  const [, h, m, s] = match;
  const minutesOverflow = h !== undefined && Number(m ?? 0) >= 60;
  const secondsOverflow = (h !== undefined || m !== undefined) && Number(s ?? 0) >= 60;
  if (minutesOverflow || secondsOverflow) throw new Error(`invalid duration: ${input}`);

  const total = Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
  if (!Number.isSafeInteger(total)) throw new Error(`duration too large: ${input}`);
  return total;
}
