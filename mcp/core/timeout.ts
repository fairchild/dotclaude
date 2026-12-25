/** Rejects with `message` when the work takes longer than `ms`. The work itself is not cancelled. */
export async function withTimeout<T>(work: () => T | Promise<T>, ms: number, message: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([work(), late]);
  } finally {
    clearTimeout(timeout);
  }
}
