import type { AiProvider, ReviewRequest } from "./types";
import { fetchWithRetry } from "./types";
import type { ReviewResult } from "../types";
import { parseReviewResponse } from "../review/schema";

export class AnthropicProvider implements AiProvider {
  readonly name = "anthropic";
  constructor(private readonly apiKey: string) {}

  async review(request: ReviewRequest): Promise<ReviewResult> {
    const res = await fetchWithRetry(
      "https://api.anthropic.com/v1/messages",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: request.model,
          max_tokens: 8192,
          temperature: 0.2,
          system: request.systemPrompt,
          messages: [{ role: "user", content: request.userPrompt }],
        }),
      },
      request.timeoutMs
    );
    const data = (await res.json()) as {
      content?: { type: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    if (!text) throw new Error("Anthropic returned an empty response");
    const result = parseReviewResponse(text);
    result.usage = { inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens };
    return result;
  }
}
