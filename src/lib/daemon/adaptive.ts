export interface AdaptivePollInput {
  minIntervalSec: number;
  maxIntervalSec: number;
  currentIntervalSec: number;
  changed: boolean;
  highUsage: boolean;
  rateLimitedRetryAfterSec?: number;
}

export function computeNextPollIntervalSec(input: AdaptivePollInput): number {
  const min = Math.max(15, input.minIntervalSec);
  const max = Math.max(min, input.maxIntervalSec);

  if (
    input.rateLimitedRetryAfterSec !== undefined &&
    input.rateLimitedRetryAfterSec > 0
  ) {
    return Math.min(max, Math.max(min, Math.round(input.rateLimitedRetryAfterSec)));
  }

  if (input.changed || input.highUsage) {
    return min;
  }

  const doubled = Math.round(Math.max(min, input.currentIntervalSec) * 1.5);
  return Math.min(max, doubled);
}
