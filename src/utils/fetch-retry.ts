interface FetchRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

export async function fetchWithRetry(
  url: string,
  options: FetchRetryOptions = {},
): Promise<Response> {
  const { maxRetries = 3, baseDelayMs = 1000, timeoutMs = 30000, headers } = options;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      const response = await fetch(url, {
        signal: controller.signal,
        headers,
      });
      clearTimeout(timeout);

      if (response.status === 429) {
        const retryAfter = response.headers.get("retry-after");
        const delayMs = retryAfter
          ? parseInt(retryAfter, 10) * 1000
          : baseDelayMs * 2 ** attempt;
        console.warn(`[fetch-retry] 429 on ${url}, waiting ${delayMs}ms`);
        await sleep(delayMs);
        continue;
      }

      if (response.status >= 500 && attempt < maxRetries) {
        const delayMs = baseDelayMs * 2 ** attempt;
        console.warn(`[fetch-retry] ${response.status} on ${url}, retry in ${delayMs}ms`);
        await sleep(delayMs);
        continue;
      }

      return response;
    } catch (error) {
      if (attempt === maxRetries) throw error;
      const delayMs = baseDelayMs * 2 ** attempt;
      console.warn(`[fetch-retry] Error on ${url}, retry in ${delayMs}ms:`, (error as Error).message);
      await sleep(delayMs);
    }
  }

  throw new Error(`[fetch-retry] All ${maxRetries + 1} attempts failed for ${url}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
