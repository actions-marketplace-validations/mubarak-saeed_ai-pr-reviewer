import type { ProviderName } from "../types";
import type { AiProvider } from "./types";
import { GeminiProvider } from "./gemini";
import { OpenAiProvider } from "./openai";
import { AnthropicProvider } from "./anthropic";

export function createProvider(name: ProviderName, apiKey: string): AiProvider {
  switch (name) {
    case "gemini":
      return new GeminiProvider(apiKey);
    case "openai":
      return new OpenAiProvider(apiKey);
    case "anthropic":
      return new AnthropicProvider(apiKey);
  }
}
