import OpenAI from "openai";
import { withLlmCall } from "runprism-otel-sdk";

import type { ReActStep } from "./react-loop.js";

type JsonObject = Record<string, unknown>;

export interface JsonModelRequest<TAction, TObservation> {
  name: string;
  systemPrompt: string;
  userInput: string;
  scratchpad: readonly ReActStep<TAction, TObservation>[];
  inputSummary: string;
  promptId?: string;
  promptVersion?: string;
}

export async function requestJsonDecision<TAction, TObservation>(
  request: JsonModelRequest<TAction, TObservation>,
): Promise<JsonObject> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (apiKey === undefined || apiKey === "") {
    throw new Error(
      "DEEPSEEK_API_KEY is required. Put it in the repository .env file or export it in your shell.",
    );
  }

  const model = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
  const baseURL =
    process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com";
  const client = new OpenAI({ apiKey, baseURL });
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: request.systemPrompt },
    {
      role: "user",
      content: JSON.stringify({
        request: request.userInput,
        scratchpad: request.scratchpad,
      }),
    },
  ];

  const completion = await withLlmCall(
    {
      name: request.name,
      provider: "deepseek",
      requestModel: model,
      inputSummary: request.inputSummary,
      inputContent: messages,
      ...(request.promptId === undefined
        ? {}
        : { promptId: request.promptId }),
      ...(request.promptVersion === undefined
        ? {}
        : { promptVersion: request.promptVersion }),
      extractOutputContent: (response) =>
        response.choices[0]?.message.content ?? undefined,
      streaming: false,
      temperature: 0,
      maxTokens: 2500,
      extractTelemetry: (response) => {
        const usage = response.usage as
          | (typeof response.usage & {
              prompt_cache_hit_tokens?: number;
            })
          | undefined;
        return {
          inputTokens: usage?.prompt_tokens,
          outputTokens: usage?.completion_tokens,
          cachedTokens: usage?.prompt_cache_hit_tokens,
          responseModel: response.model,
          outputSummary:
            response.choices[0]?.message.content ?? undefined,
          finishReasons: response.choices.map(
            (choice) => choice.finish_reason ?? "unknown",
          ),
          reasoningTokens:
            usage?.completion_tokens_details?.reasoning_tokens,
        };
      },
    },
    async () =>
      client.chat.completions.create({
        model,
        messages,
        temperature: 0,
        max_tokens: 2500,
        response_format: { type: "json_object" },
        stream: false,
      }),
  );

  const content = completion.choices[0]?.message.content;
  if (content === null || content === undefined || content.trim() === "") {
    throw new Error(`${request.name} returned no JSON content.`);
  }
  return parseJsonObject(content, request.name);
}

export function readString(
  value: JsonObject,
  key: string,
): string {
  const field = readField(value, key);
  if (typeof field !== "string" || field.trim() === "") {
    throw new Error(`Model response field "${key}" must be a string.`);
  }
  return field;
}

export function readObject(
  value: JsonObject,
  key: string,
): JsonObject {
  const field = readField(value, key);
  if (!isRecord(field)) {
    throw new Error(`Model response field "${key}" must be an object.`);
  }
  return field;
}

export function readArray(
  value: JsonObject,
  key: string,
): unknown[] {
  const field = readField(value, key);
  if (!Array.isArray(field)) {
    throw new Error(`Model response field "${key}" must be an array.`);
  }
  return field;
}

export function readBoolean(
  value: JsonObject,
  key: string,
): boolean {
  const field = readField(value, key);
  if (typeof field !== "boolean") {
    throw new Error(`Model response field "${key}" must be a boolean.`);
  }
  return field;
}

export function readDecisionType(
  value: JsonObject,
): "action" | "final" {
  const type = value.type;
  if (type === "action" || type === "final") {
    return type;
  }
  if (typeof value.result === "string") {
    return "final";
  }
  if (isRecord(value.action)) {
    return "action";
  }
  throw new Error('Model response must contain "action" or "result".');
}

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readField(value: JsonObject, key: string): unknown {
  const snakeCase = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const camelCase = key.replace(/_([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
  return value[key] ?? value[snakeCase] ?? value[camelCase];
}

function parseJsonObject(content: string, name: string): JsonObject {
  const start = content.indexOf("{");
  if (start < 0) {
    throw new Error(`${name} returned invalid JSON.`);
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let index = start; index < content.length; index += 1) {
    const character = content[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }
    if (character === '"') {
      inString = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        end = index;
        break;
      }
    }
  }
  if (end < 0) {
    throw new Error(`${name} returned incomplete JSON.`);
  }
  const parsed: unknown = JSON.parse(content.slice(start, end + 1));
  if (!isRecord(parsed)) {
    throw new Error(`${name} returned a non-object JSON value.`);
  }
  return parsed;
}
