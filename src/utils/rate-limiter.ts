export class RateLimiter {
  private timestamps: number[] = [];
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  async acquire(): Promise<void> {
    const now = Date.now();
    // Remove expired timestamps
    this.timestamps = this.timestamps.filter((t) => now - t < this.windowMs);

    if (this.timestamps.length >= this.maxRequests) {
      const oldestInWindow = this.timestamps[0];
      const waitMs = this.windowMs - (now - oldestInWindow) + 10;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return this.acquire();
    }

    this.timestamps.push(now);
  }
}

// Pre-configured rate limiters for known APIs
export const githubLimiter = new RateLimiter(
  28, // GitHub allows 30/min for authenticated, leave some margin
  60_000,
);

export const coingeckoLimiter = new RateLimiter(
  10, // CoinGecko free tier: ~10-30 calls/min
  60_000,
);

export const defillamaLimiter = new RateLimiter(
  20, // DeFiLlama is generous but let's be polite
  60_000,
);
