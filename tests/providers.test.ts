import { test } from "node:test";
import assert from "node:assert/strict";
import { GeminiProvider } from "../src/providers/gemini";
import { OpenAiProvider } from "../src/providers/openai";
import { AnthropicProvider } from "../src/providers/anthropic";
import { reviewWithRepair, type AiProvider } from "../src/providers/types";

const reviewJson = JSON.stringify({
  summary: "ok",
  riskLevel: "low",
  findings: [],
});

function mockFetch(handler: (url: string, init: RequestInit) => Response) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => handler(String(url), init)) as any;
  return () => {
    globalThis.fetch = original;
  };
}

const req = { model: "m", systemPrompt: "s", userPrompt: "u", timeoutMs: 5000 };

test("gemini provider sends key in header and parses usage", async () => {
  let seenKey = "";
  const restore = mockFetch((_url, init) => {
    seenKey = (init.headers as Record<string, string>)["x-goog-api-key"];
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: reviewJson }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
      }),
      { status: 200 }
    );
  });
  try {
    const result = await new GeminiProvider("secret-key").review(req);
    assert.equal(seenKey, "secret-key");
    assert.equal(result.usage?.totalTokens, 15);
  } finally {
    restore();
  }
});

test("openai and anthropic providers parse responses", async () => {
  let restore = mockFetch(
    () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: reviewJson } }], usage: { total_tokens: 7 } }),
        { status: 200 }
      )
  );
  try {
    assert.equal((await new OpenAiProvider("k").review(req)).usage?.totalTokens, 7);
  } finally {
    restore();
  }
  restore = mockFetch(
    () =>
      new Response(
        JSON.stringify({ content: [{ type: "text", text: reviewJson }], usage: { input_tokens: 3, output_tokens: 4 } }),
        { status: 200 }
      )
  );
  try {
    const result = await new AnthropicProvider("k").review(req);
    assert.equal(result.usage?.inputTokens, 3);
  } finally {
    restore();
  }
});

test("non-retryable provider errors fail fast, 429 retries", async () => {
  let calls = 0;
  let restore = mockFetch(() => {
    calls++;
    return new Response("bad key", { status: 401 });
  });
  try {
    await assert.rejects(() => new GeminiProvider("k").review(req), /401/);
    assert.equal(calls, 1);
  } finally {
    restore();
  }
  calls = 0;
  restore = mockFetch(() => {
    calls++;
    if (calls === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: reviewJson }] } }] }),
      { status: 200 }
    );
  });
  try {
    await new GeminiProvider("k").review(req);
    assert.equal(calls, 2);
  } finally {
    restore();
  }
});

test("reviewWithRepair retries once on invalid JSON", async () => {
  let calls = 0;
  const flaky: AiProvider = {
    name: "mock",
    async review() {
      calls++;
      if (calls === 1) throw new Error("Model response contains no JSON object");
      return { summary: "fixed", riskLevel: "low", findings: [] };
    },
  };
  const result = await reviewWithRepair(flaky, req);
  assert.equal(result.summary, "fixed");
  assert.equal(calls, 2);
});
