/** Runs `work` over `items`, at most `limit` at a time; the first failure stops new work and is thrown once running work ends. */
export async function eachLimit<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const lane = async () => {
    while (next < items.length && !failure) {
      try {
        await work(items[next++]!);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  if (failure) throw (failure as { error: unknown }).error;
}

/** Runs `work` again after each of `waits` (milliseconds) while `worthRetry` says so. An abort ends the wait at once. */
export async function retrying<T>(work: () => Promise<T>, worthRetry: (error: unknown) => boolean, signal?: AbortSignal, waits = [1000, 3000, 9000]): Promise<T> {
  for (const wait of waits) {
    try {
      return await work();
    } catch (error) {
      if (signal?.aborted || !worthRetry(error)) throw error;
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, wait);
      signal?.addEventListener("abort", done);
    });
    signal?.throwIfAborted();
  }
  return work();
}
