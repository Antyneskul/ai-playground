export class ClientTimeoutError extends Error {
  constructor(ms: number) {
    super(`gave up waiting after ${ms}ms; the operation may still complete`);
    this.name = "ClientTimeoutError";
  }
}

/**
 * Stops *waiting* for `operation` after `ms`. It does not cancel anything:
 * the work carries on and may still succeed, which is why a timeout is an
 * unknown outcome rather than a failure.
 */
export async function withTimeout<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ClientTimeoutError(ms)), ms);
  });

  try {
    return await Promise.race([operation, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
