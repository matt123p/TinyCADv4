import type { ChatMessage } from './types';

export function tokenUsage(usage: any): ChatMessage['usage'] {
  const counts = {
    inputTokens: usage?.input_tokens ?? usage?.prompt_tokens ?? usage?.promptTokenCount,
    outputTokens: usage?.output_tokens ?? usage?.completion_tokens ?? usage?.candidatesTokenCount,
    reasoningTokens: usage?.output_tokens_details?.reasoning_tokens ??
      usage?.completion_tokens_details?.reasoning_tokens ?? usage?.thoughtsTokenCount,
  };
  const valid = Object.entries(counts).filter(([, value]) => Number.isSafeInteger(value) && value >= 0);
  return valid.length ? Object.fromEntries(valid) : undefined;
}
