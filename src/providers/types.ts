import type { ReviewResult } from "../types";

export interface ReviewRequest {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
}

export interface AiProvider {
  readonly name: string;
  review(request: ReviewRequest): Promise<ReviewResult>;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  retries = 2
): Promise<Response> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (res.ok) return res;
      const body = await res.text().catch(() => "");
      const retryable = res.status === 429 || res.status >= 500;
      lastError = new Error(`AI provider request failed (${res.status}): ${body.slice(0, 300)}`);
      if (!retryable) {
        (lastError as Error & { nonRetryable?: boolean }).nonRetryable = true;
        throw lastError;
      }
      if (attempt === retries) throw lastError;
      const retryAfter = Number(res.headers.get("retry-after"));
      const backoff = 1000 * 2 ** attempt + Math.random() * 500;
      await sleep(
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 60_000)
          : backoff
      );
    } catch (err) {
      if ((err as { nonRetryable?: boolean })?.nonRetryable) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        lastError = new Error(`AI provider request timed out after ${timeoutMs}ms`);
      } else {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
      // Non-retryable HTTP errors were already thrown above; network/timeout retry here.
      if (attempt === retries) throw lastError;
      await sleep(1000 * 2 ** attempt + Math.random() * 500);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error("AI provider request failed");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One repair retry when the model returns unparseable output (PRD FR-05):
 * re-ask once with an explicit instruction to return only valid JSON.
 */
export async function reviewWithRepair(
  provider: AiProvider,
  request: ReviewRequest
): Promise<ReviewResult> {
  try {
    return await provider.review(request);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/JSON|not an object|empty response/i.test(message)) throw err;
    return provider.review({
      ...request,
      userPrompt:
        request.userPrompt +
        "\n\nIMPORTANT: Your previous reply was not valid JSON. Reply with ONLY the JSON object described in the system prompt, no markdown fences, no extra text.",
    });
  }
}
