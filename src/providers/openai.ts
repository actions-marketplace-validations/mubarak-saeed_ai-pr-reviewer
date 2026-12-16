import type { AiProvider, ReviewRequest } from "./types";
import { fetchWithRetry } from "./types";
import type { ReviewResult } from "../types";
import { parseReviewResponse } from "../review/schema";

export class OpenAiProvider implements AiProvider {
  readonly name = "openai";
  constructor(private readonly apiKey: string) {}

  async review(request: ReviewRequest): Promise<ReviewResult> {
    const res = await fetchWithRetry(
      "https://api.openai.com/v1/chat/completions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: request.model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: request.systemPrompt },
            { role: "user", content: request.userPrompt },
          ],
        }),
      },
      request.timeoutMs
    );
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content ?? "";
    if (!text) throw new Error("OpenAI returned an empty response");
    const result = parseReviewResponse(text);
    result.usage = {
      inputTokens: data.usage?.prompt_tokens,
      outputTokens: data.usage?.completion_tokens,
      totalTokens: data.usage?.total_tokens,
    };
    return result;
  }
}
