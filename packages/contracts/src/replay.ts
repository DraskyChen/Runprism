export type ReplayMessageRole = "system" | "user" | "assistant";

export interface ReplayMessage {
  role: ReplayMessageRole;
  content: string;
}

export interface ReplayTargetSummary {
  id: string;
  projectId: string;
  name: string;
  provider: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyPreview: string | null;
  allowedModels: string[];
  defaultModel: string;
  dailyRequestLimit: number;
  dailyBudgetMicros: number | null;
  todayRequestCount: number;
  todayCostMicros: number;
  trafficTag: string;
  enabled: boolean;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReplayTargetCreateRequest {
  name: string;
  provider: string;
  baseUrl: string;
  apiKey?: string | null;
  allowedModels?: string[];
  defaultModel: string;
  dailyRequestLimit?: number;
  dailyBudgetMicros?: number | null;
  trafficTag?: string;
  enabled?: boolean;
}

export interface ReplayTargetUpdateRequest {
  name?: string;
  provider?: string;
  baseUrl?: string;
  apiKey?: string | null;
  clearApiKey?: boolean;
  allowedModels?: string[];
  defaultModel?: string;
  dailyRequestLimit?: number;
  dailyBudgetMicros?: number | null;
  trafficTag?: string;
  enabled?: boolean;
}

export interface ReplayExecuteRequest {
  targetId: string;
  model: string;
  messages: ReplayMessage[];
  temperature?: number | null;
  maxTokens?: number | null;
  topP?: number | null;
  sourceTraceId?: string | null;
  sourceSpanId?: string | null;
}

export type ReplayRunStatus = "completed" | "failed";

export interface ReplayRequestSummary {
  messageCount: number;
  temperature: number | null;
  maxTokens: number | null;
  topP: number | null;
  toolExecutionDisabled: true;
}

export interface ReplayRunRecord {
  id: string;
  projectId: string;
  targetId: string | null;
  targetName: string;
  sourceTraceId: string | null;
  sourceSpanId: string | null;
  actorSubject: string;
  actorName: string;
  trafficTag: string;
  provider: string;
  baseUrl: string;
  model: string;
  requestSummary: ReplayRequestSummary;
  status: ReplayRunStatus;
  errorMessage: string | null;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  costMicros: number | null;
  currency: string;
  finishReason: string | null;
  createdAt: string;
}

export interface ReplayExecuteResponse {
  run: ReplayRunRecord;
  outputText: string;
  modelUsed: string;
  finishReason: string | null;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    cachedInputTokens: number | null;
  };
  costMicros: number | null;
  currency: string;
  latencyMs: number;
  trafficTag: string;
  toolExecutionDisabled: true;
}

export interface ReplayConfigResponse {
  targets: ReplayTargetSummary[];
  recentRuns: ReplayRunRecord[];
  canReplay: boolean;
  canManageTargets: boolean;
}

export interface ParsedHistoricalLlmInput {
  systemPrompt: string;
  messages: ReplayMessage[];
  temperature: number | null;
  maxTokens: number | null;
  topP: number | null;
  strippedTools: boolean;
  parsedFromStructured: boolean;
  missingInput: boolean;
}

const MISSING_INPUT_MARKERS = [
  "content viewing requires reviewer permission.",
  "content expired under the configured retention policy.",
  "no input captured.",
];

export function parseHistoricalLlmInput(
  rawInput: string | null | undefined,
): ParsedHistoricalLlmInput {
  if (typeof rawInput !== "string") {
    return emptyParsedInput(true);
  }
  const trimmed = rawInput.trim();
  if (
    trimmed === "" ||
    MISSING_INPUT_MARKERS.includes(trimmed.toLowerCase())
  ) {
    return emptyParsedInput(true);
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return extractFromMessagesArray(parsed, {
        temperature: null,
        maxTokens: null,
        topP: null,
        strippedTools: false,
      });
    }
    if (typeof parsed === "object" && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      const hasTools =
        (Array.isArray(record.tools) && record.tools.length > 0) ||
        (Array.isArray(record.functions) && record.functions.length > 0) ||
        record.tool_choice !== undefined;
      const temperature = finiteNumberOrNull(record.temperature);
      const maxTokens = finiteNumberOrNull(
        record.max_tokens ?? record.maxTokens ?? record.max_completion_tokens,
      );
      const topP = finiteNumberOrNull(record.top_p ?? record.topP);

      if (Array.isArray(record.messages)) {
        return extractFromMessagesArray(record.messages, {
          temperature,
          maxTokens,
          topP,
          strippedTools: hasTools,
        });
      }
      if (typeof record.prompt === "string" && record.prompt.trim() !== "") {
        return {
          systemPrompt:
            typeof record.system === "string" ? record.system : "",
          messages: [{ role: "user", content: record.prompt }],
          temperature,
          maxTokens,
          topP,
          strippedTools: hasTools,
          parsedFromStructured: true,
          missingInput: false,
        };
      }
      if (typeof record.input === "string" && record.input.trim() !== "") {
        return {
          systemPrompt:
            typeof record.instructions === "string" ? record.instructions : "",
          messages: [{ role: "user", content: record.input }],
          temperature,
          maxTokens,
          topP,
          strippedTools: hasTools,
          parsedFromStructured: true,
          missingInput: false,
        };
      }
    }
  } catch {
    // Plain text input fallback below.
  }

  return {
    systemPrompt: "",
    messages: [{ role: "user", content: trimmed }],
    temperature: null,
    maxTokens: null,
    topP: null,
    strippedTools: false,
    parsedFromStructured: false,
    missingInput: false,
  };
}

function emptyParsedInput(missingInput: boolean): ParsedHistoricalLlmInput {
  return {
    systemPrompt: "",
    messages: [{ role: "user", content: "" }],
    temperature: null,
    maxTokens: null,
    topP: null,
    strippedTools: false,
    parsedFromStructured: false,
    missingInput,
  };
}

function extractFromMessagesArray(
  rawMessages: unknown[],
  meta: {
    temperature: number | null;
    maxTokens: number | null;
    topP: number | null;
    strippedTools: boolean;
  },
): ParsedHistoricalLlmInput {
  const systemParts: string[] = [];
  const messages: ReplayMessage[] = [];
  let strippedTools = meta.strippedTools;

  for (const entry of rawMessages) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const item = entry as Record<string, unknown>;
    const rawRole = typeof item.role === "string" ? item.role.toLowerCase() : "";
    if (rawRole === "tool" || rawRole === "function") {
      strippedTools = true;
      continue;
    }
    if (Array.isArray(item.tool_calls) && item.tool_calls.length > 0) {
      strippedTools = true;
    }
    const text = extractMessageText(item.content);
    if (rawRole === "system" || rawRole === "developer") {
      if (text !== "") {
        systemParts.push(text);
      }
      continue;
    }
    if (rawRole === "user" || rawRole === "assistant") {
      if (text !== "") {
        messages.push({ role: rawRole, content: text });
      }
    }
  }

  if (messages.length === 0) {
    messages.push({ role: "user", content: "" });
  }

  return {
    systemPrompt: systemParts.join("\n\n"),
    messages,
    temperature: meta.temperature,
    maxTokens: meta.maxTokens,
    topP: meta.topP,
    strippedTools,
    parsedFromStructured: true,
    missingInput: messages.every((m) => m.content.trim() === "") && systemParts.length === 0,
  };
}

function extractMessageText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (typeof part === "object" && part !== null) {
          const record = part as Record<string, unknown>;
          if (typeof record.text === "string") {
            return record.text;
          }
          if (typeof record.content === "string") {
            return record.content;
          }
        }
        return "";
      })
      .filter((item) => item !== "")
      .join("\n");
  }
  return "";
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
