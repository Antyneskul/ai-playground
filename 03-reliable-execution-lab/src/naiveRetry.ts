/**
 * Retries `fn` up to `attempts` times, with no awareness of *why* it
 * failed. This is deliberately dumb: it treats a clean failure and a
 * lost-response the same way, which is exactly the bug we want to see.
 */
export async function withNaiveRetry<T>(fn: () => Promise<T>, attempts: number): Promise<T> {
  let lastError: unknown;

  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError;
}
