/** Rejects with `message` when the work takes longer than `ms`. The work itself is not cancelled. */
export function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => (timeout = setTimeout(() => reject(new Error(message)), ms))),
  ]).finally(() => clearTimeout(timeout));
}
