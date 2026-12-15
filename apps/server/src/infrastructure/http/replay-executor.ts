import type {
  ReplayModelCompletionInput,
  ReplayModelCompletionOutput,
  ReplayModelExecutor,
} from "../../application/replay.js";

export interface HttpReplayExecutorOptions {
  timeoutMs?: number;
}

export function createHttpReplayExecutor(
  options: HttpReplayExecutorOptions = {},
): ReplayModelExecutor {
  const timeoutMs = options.timeoutMs ?? 60_000;

  return {
    async complete(
      input: ReplayModelCompletionInput,
    ): Promise<ReplayModelCompletionOutput> {
      const endpoint = `${input.baseUrl.replace(/\/+$/, "")}/chat/completions`;
      const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json",
        "x-runprism-traffic": input.trafficTag,
      };
      if (input.apiKey !== null && input.apiKey.trim() !== "") {
        headers.authorization = `Bearer ${input.apiKey}`;
      }

      // Strictly single-turn chat completion: never pass tools, functions, or tool_choice.
      const payload: Record<string, unknown> = {
        model: input.model,
        messages: input.messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        stream: false,
      };
      if (input.temperature !== null) {
        payload.temperature = input.temperature;
      }
      if (input.maxTokens !== null) {
        payload.max_tokens = input.maxTokens;
      }
      if (input.topP !== null) {
        payload.top_p = input.topP;
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const detail = (await response.text()).slice(0, 400);
        throw new Error(
          `Model target returned HTTP ${response.status}${detail === "" ? "" : `: ${detail}`}`,
        );
      }

      const body = (await response.json()) as {
        model?: unknown;
        choices?: Array<{
          message?: { content?: unknown };
          finish_reason?: unknown;
        }>;
        usage?: {
          prompt_tokens?: unknown;
          completion_tokens?: unknown;
          prompt_tokens_details?: {
            cached_tokens?: unknown;
          };
          prompt_cache_hit_tokens?: unknown;
        };
      };

      const choice = body.choices?.[0];
      const outputText = extractOutputText(choice?.message?.content);
      if (outputText === null) {
        throw new Error("Model target returned no text content");
      }

      return {
        outputText,
        modelUsed:
          typeof body.model === "string" && body.model.trim() !== ""
            ? body.model.trim()
            : input.model,
        finishReason:
          typeof choice?.finish_reason === "string"
            ? choice.finish_reason
            : null,
        inputTokens: finiteIntOrNull(body.usage?.prompt_tokens),
        outputTokens: finiteIntOrNull(body.usage?.completion_tokens),
        cachedInputTokens: finiteIntOrNull(
          body.usage?.prompt_tokens_details?.cached_tokens ??
            body.usage?.prompt_cache_hit_tokens,
        ),
      };
    },
  };
}

function extractOutputText(content: unknown): string | null {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (typeof part === "object" && part !== null) {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .join("");
    return joined === "" ? null : joined;
  }
  return null;
}

function finiteIntOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : null;
}
