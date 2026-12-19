export type CleanupFn = () => void;

const cleanupQueue: CleanupFn[] = [];

/**
 * Register a cleanup callback that runs automatically in `afterEach` via `tests/setup/vue-cleanup.ts`.
 * Calling the returned disposer early removes it from the queue (idempotent).
 */
export function trackCleanup(cleanup: CleanupFn): CleanupFn {
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    const index = cleanupQueue.indexOf(dispose);
    if (index !== -1) cleanupQueue.splice(index, 1);
    cleanup();
  };
  cleanupQueue.push(dispose);
  return dispose;
}

/**
 * Drain all tracked apps, scopes, and cleanup callbacks (invoked by `tests/setup/vue-cleanup.ts`).
 */
export function cleanupTrackedVueResources(): void {
  const pending = cleanupQueue.splice(0).reverse();
  let firstError: unknown;
  for (const dispose of pending) {
    try {
      dispose();
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError !== undefined) {
    throw firstError;
  }
}

/** Returns the count of currently tracked active resources (useful for verifying zero leaks). */
export function getTrackedVueResourceCount(): number {
  return cleanupQueue.length;
}
