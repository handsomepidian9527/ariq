/**
 * Helper to count actual outbound HTTP requests 1:1 with `fetch()`.
 * If a test double never calls `opts.onHttpRequest`, falls back to counting 1 logical request.
 */

import type { BudgetTracker, CallScope } from '../domain/budget.ts';
import type { RequestOptions } from './ports/repository-source.ts';

export class RequestBudgetError extends Error {
  override name = 'RequestBudgetError';
}

export async function runMetered<T>(
  budget: BudgetTracker,
  scope: CallScope,
  signal: AbortSignal,
  invoke: (opts: RequestOptions) => Promise<T>,
): Promise<T> {
  let observedHttpBoundary = false;
  const opts: RequestOptions = {
    signal,
    onHttpRequest: () => {
      observedHttpBoundary = true;
      // Acquire synchronously immediately before the actual send, including retries.
      if (!budget.canMakeRequest(1, scope)) throw new RequestBudgetError('HTTP send stopped by the session budget.');
      budget.consumeRequest(1);
    },
  };
  try {
    return await invoke(opts);
  } finally {
    if (!observedHttpBoundary && budget.canMakeRequest(1, scope)) {
      budget.consumeRequest(1);
    }
  }
}
