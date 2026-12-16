import {
  ArrowUpRight,
  Bot,
  CircleCheck,
  FileText,
  ListChecks,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { TraceConversation } from "./api.js";
import type { TraceSpanView } from "./model.js";
import { formatCost, formatDuration } from "./TracePrimitives.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { TooltipHint } from "@/components/ui/tooltip";
import {
  MessageFooter,
  MessageHeader,
} from "@/components/ui/message";
import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { CodeBlock } from "@/components/ai-elements/code-block";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

interface ConversationSourceItem {
  id: string;
  title: string;
  source: string;
  score: number | null;
  summary: string;
}

interface ConversationSubagentItem {
  id: string;
  name: string;
  role: string;
  inputSummary: string;
  reasoning: TraceConversation["reasoning"];
  tools: TraceSpanView[];
  sources: ConversationSourceItem[];
}

export function TraceConversationView({
  conversation,
  index,
  activeSection,
  onSelectSection,
  onOpenTrace,
}: {
  conversation: TraceConversation;
  index: number;
  activeSection: string | null;
  onSelectSection: (sectionId: string) => void;
  onOpenTrace?: () => void;
}) {
  const { locale, t } = useI18n();
  const trace = conversation.trace;
  const [workOpen, setWorkOpen] = useState(false);
  const {
    systemMessage,
    userMessage,
    reasoning,
    sources,
    subagents,
    finalSpan,
    tools,
  } = getConversationParts(conversation);
  const systemId = conversationSectionId(trace.id, "system");
  const userId = conversationSectionId(trace.id, "user");
  const reasoningId = conversationSectionId(trace.id, "reasoning");
  const sourcesId = conversationSectionId(trace.id, "sources");
  const assistantId = conversationSectionId(trace.id, "assistant");

  useEffect(() => {
    if (
      activeSection?.startsWith(`session-${trace.id}-`) &&
      activeSection !== userId &&
      activeSection !== systemId
    ) {
      setWorkOpen(true);
    }
  }, [activeSection, systemId, trace.id, userId]);

  return (
    <div className="session-run-detail">
      <header className="session-run-detail-header">
        <span className="session-run-nav-sequence">{index + 1}</span>
        <strong>{trace.runName}</strong>
        <span className={`session-run-status ${trace.status}`}>
          {t(`traceStatus.${trace.status}` as TranslationKey)}
        </span>
        {trace.userId === "" ? null : (
          <TooltipHint content={trace.userId}>
            <span className="session-run-user">
              {t("traces.user")}: {trace.userId}
            </span>
          </TooltipHint>
        )}
      </header>
      <SystemPromptMessage
        id={systemId}
        active={activeSection === systemId}
        onSelect={() => onSelectSection(systemId)}
        content={
          systemMessage?.content ??
          t("session.systemPromptNotCaptured")
        }
      />
      {userMessage === undefined ? null : (
        <Message
          id={userId}
          data-session-active={activeSection === userId}
          from="user"
          onClick={() => onSelectSection(userId)}
        >
          <MessageContent>
            <MessageResponse>{userMessage.content}</MessageResponse>
          </MessageContent>
        </Message>
      )}
      {finalSpan === undefined ? null : (
        <Message
          id={assistantId}
          data-session-active={activeSection === assistantId}
          from="assistant"
          onClick={() => onSelectSection(assistantId)}
        >
          <MessageContent>
            <MessageHeader>
              <span>{trace.runName}</span>
              <span className="ml-auto">
                {index + 1} ·{" "}
                {t(`traceStatus.${trace.status}` as TranslationKey)}
              </span>
            </MessageHeader>
            {reasoning.length > 0 ||
            sources.length > 0 ||
            subagents.length > 0 ||
            tools.length > 0 ? (
              <TraceCollapsible
                open={workOpen}
                onOpenChange={setWorkOpen}
              >
                <TraceCollapsibleTrigger>
                  <TraceLine>
                    <TraceIcon>
                      <ListChecks size={16} />
                    </TraceIcon>
                    <TraceTitle>{t("session.agentWork")}</TraceTitle>
                    <TraceDescription>
                      {t("session.workSummary", {
                        reasoning: reasoning.length,
                        tools: tools.length,
                      })}
                    </TraceDescription>
                  </TraceLine>
                </TraceCollapsibleTrigger>
                <TraceCollapsibleContent>
                  <Trace>
                    {reasoning.length > 0 ? (
                      <div
                        id={reasoningId}
                        data-session-active={
                          activeSection === reasoningId
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectSection(reasoningId);
                        }}
                      >
                        <Trace>
                          {reasoning.map((step) => (
                            <ConversationReasoning
                              step={step}
                              key={step.id}
                            />
                          ))}
                        </Trace>
                      </div>
                    ) : null}
                    {subagents.map((subagent, subagentIndex) => {
                      const id = conversationSectionId(
                        trace.id,
                        "subagent",
                        subagentIndex,
                      );
                      return (
                        <ConversationSubagent
                          item={subagent}
                          key={subagent.id}
                          id={id}
                          active={activeSection === id}
                          onSelect={() => onSelectSection(id)}
                        />
                      );
                    })}
                    {tools.map((span, toolIndex) => {
                      const id = conversationSectionId(
                        trace.id,
                        "tool",
                        toolIndex,
                      );
                      return (
                        <ConversationTool
                          span={span}
                          key={span.id}
                          id={id}
                          active={activeSection === id}
                          onSelect={() => onSelectSection(id)}
                        />
                      );
                    })}
                    {sources.length > 0 ? (
                      <ConversationSources
                        id={sourcesId}
                        active={activeSection === sourcesId}
                        onSelect={() => onSelectSection(sourcesId)}
                        sources={sources}
                      />
                    ) : null}
                  </Trace>
                </TraceCollapsibleContent>
              </TraceCollapsible>
            ) : null}
            <MessageResponse>{finalSpan.output}</MessageResponse>
            <MessageFooter className="gap-2">
              <span>
                {formatDateTime(trace.startedAt, locale)} ·{" "}
                {formatDuration(trace.latencyMs)} ·{" "}
                {(trace.costKnown === false ? "—" : formatCost(trace.costMicros))} ·{" "}
                {(trace.usageKnown === false ? "—" : (trace.inputTokens + trace.outputTokens).toLocaleString())}{" "}
                {t("session.tokens")}
              </span>
              {onOpenTrace === undefined ? null : (
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  onClick={onOpenTrace}
                >
                  Open trace
                  <ArrowUpRight />
                </Button>
              )}
            </MessageFooter>
          </MessageContent>
        </Message>
      )}
    </div>
  );
}

function ConversationSubagent({
  id,
  item,
  active,
  onSelect,
}: {
  id: string;
  item: ConversationSubagentItem;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <Trace
      id={id}
      data-session-active={active}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    >
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <Bot size={16} />
            </TraceIcon>
            <TraceTitle>{item.name}</TraceTitle>
            <TraceDescription>{item.role}</TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="flex flex-col gap-3">
          <p>{item.inputSummary}</p>
          <Trace>
            {item.reasoning.map((step) => (
              <ConversationReasoning step={step} key={step.id} />
            ))}
            {item.tools.map((span) => (
              <ConversationTool
                span={span}
                key={span.id}
                active={false}
                onSelect={() => undefined}
                id={`${item.id}-${span.id}`}
              />
            ))}
            {item.sources.length > 0 ? (
              <ConversationSources
                id={`${item.id}-sources`}
                active={false}
                onSelect={() => undefined}
                sources={item.sources}
              />
            ) : null}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

function ConversationSources({
  id,
  sources,
  active,
  onSelect,
}: {
  id: string;
  sources: ConversationSourceItem[];
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  return (
    <Trace
      id={id}
      data-session-active={active}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    >
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <FileText size={16} />
            </TraceIcon>
            <TraceTitle>
              {t("session.sources")} · {sources.length}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="flex flex-col gap-3">
          <Trace>
            {sources.map((source) => (
              <TraceLine key={source.id}>
                <TraceIcon>
                  <FileText size={16} />
                </TraceIcon>
                <TraceTitle>{source.title}</TraceTitle>
                <TraceDescription>
                  {source.source}
                  {source.score === null
                    ? ""
                    : ` · ${source.score.toFixed(2)}`}
                </TraceDescription>
              </TraceLine>
            ))}
          </Trace>
          {sources
            .filter((source) => source.summary !== "")
            .map((source) => (
              <p key={`${source.id}-summary`}>{source.summary}</p>
            ))}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

function ConversationReasoning({
  step,
}: {
  step: TraceConversation["reasoning"][number];
}) {
  const { t } = useI18n();
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine>
          <TraceIcon>
            <CircleCheck size={16} />
          </TraceIcon>
          <TraceTitle>{t("session.thought")}</TraceTitle>
          <TraceDescription>
            {formatDuration(step.latencyMs)}
          </TraceDescription>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="whitespace-pre-wrap">
        {step.text}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function SystemPromptMessage({
  id,
  content,
  active,
  onSelect,
}: {
  id: string;
  content: string;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  return (
    <Message
      id={id}
      data-session-active={active}
      from="system"
      className="w-full justify-start text-left"
      onClick={onSelect}
    >
      <MessageContent className="items-start text-left">
        <TraceCollapsible>
          <TraceCollapsibleTrigger className="session-system-prompt-trigger px-0 text-xs font-medium">
            {t("session.systemMessage")}
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <MessageResponse className="w-full text-left">
              {content}
            </MessageResponse>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </MessageContent>
    </Message>
  );
}

function ConversationTool({
  span,
  id,
  active,
  onSelect,
}: {
  span: TraceSpanView;
  id: string;
  active: boolean;
  onSelect: () => void;
}) {
  const failed = span.status === "error";
  const code = [
    `Input\n${formatToolContent(span.input)}`,
    `Output\n${formatToolContent(span.output)}`,
  ].join("\n\n");
  return (
    <Trace
      id={id}
      data-session-active={active}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    >
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status={failed ? "error" : undefined}>
            <TraceIcon>
              <Wrench size={16} />
            </TraceIcon>
            <TraceTitle>{span.name}</TraceTitle>
            <TraceDescription>
              {failed ? "Failed" : "Completed"}
            </TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <CodeBlock code={code} language="json" />
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

export function getConversationParts(conversation: TraceConversation) {
  const agentSpans = conversation.spans
    .filter((span) => span.type === "agent")
    .sort((left, right) => left.depth - right.depth);
  const subagentSpans = conversation.spans.filter(isSubagentSpan);
  const childSpanIds = new Set<string>();
  const subagents = subagentSpans.map((span) => {
    const children = conversation.spans.filter(
      (candidate) =>
        candidate.id !== span.id &&
        candidate.depth > span.depth &&
        isSpanWithin(candidate, span),
    );
    for (const child of children) {
      childSpanIds.add(child.id);
    }
    return {
      id: span.id,
      name: stringMetadata(span, "agent.sub_agent.name") ?? span.name,
      role:
        stringMetadata(span, "agent.sub_agent.role") ?? "subagent",
      inputSummary:
        stringMetadata(span, "agent.input.summary") ?? span.input,
      reasoning: conversation.reasoning.filter((step) =>
        children.some((child) => child.id === step.spanId),
      ),
      tools: children.filter((child) => child.type === "tool"),
      sources: sourceItemsForSpans(
        children.filter((child) => child.type === "retrieval"),
      ),
    } satisfies ConversationSubagentItem;
  });

  return {
    rootSpan: agentSpans[0] ?? conversation.spans[0],
    systemMessage: conversation.messages.find(
      (message) => message.role === "system",
    ),
    userMessage:
      conversation.messages.find((message) => message.role === "user") ??
      (agentSpans[0] === undefined
        ? undefined
        : {
            id: `${agentSpans[0].id}-user-fallback`,
            role: "user" as const,
            content: agentSpans[0].input,
          }),
    reasoning: conversation.reasoning.filter(
      (step) => !childSpanIds.has(step.spanId),
    ),
    finalSpan:
      agentSpans.find((span) => span.depth === 0) ??
      agentSpans[0] ??
      conversation.spans[conversation.spans.length - 1],
    tools: conversation.spans.filter(
      (span) => span.type === "tool" && !childSpanIds.has(span.id),
    ),
    sources: sourceItemsForSpans(
      conversation.spans.filter(
        (span) =>
          span.type === "retrieval" && !childSpanIds.has(span.id),
      ),
    ),
    subagents,
  };
}

export function conversationSectionId(
  traceId: string,
  section:
    | "run"
    | "system"
    | "user"
    | "reasoning"
    | "subagent"
    | "tool"
    | "sources"
    | "assistant",
  index?: number,
): string {
  return `session-${traceId}-${section}${
    index === undefined ? "" : `-${index}`
  }`;
}

function isSubagentSpan(span: TraceSpanView): boolean {
  return span.metadata["agent.span.type"] === "sub_agent";
}

function isSpanWithin(
  span: TraceSpanView,
  parent: TraceSpanView,
): boolean {
  const start = Date.parse(span.startTime);
  const end = Date.parse(span.endTime);
  const parentStart = Date.parse(parent.startTime);
  const parentEnd = Date.parse(parent.endTime);
  return (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= parentStart &&
    end <= parentEnd
  );
}

function stringMetadata(
  span: TraceSpanView,
  key: string,
): string | undefined {
  const value = span.metadata[key];
  return typeof value === "string" ? value : undefined;
}

function sourceItemsForSpans(
  spans: TraceSpanView[],
): ConversationSourceItem[] {
  return spans.flatMap((span) => {
    const source =
      stringMetadata(span, "agent.retrieval.source") ?? span.name;
    const documentIds = metadataList(
      span.metadata["agent.retrieval.doc_ids"],
    );
    const scores = metadataList(span.metadata["agent.retrieval.scores"]);
    const summary =
      span.output === "No output summary captured." ? "" : span.output;
    const titles =
      documentIds.length > 0 ? documentIds : [span.name];
    return titles.map((title, index) => ({
      id: `${span.id}-source-${index}`,
      title,
      source,
      score: numericValue(scores[index]),
      summary,
    }));
  });
}

function metadataList(value: string | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.map((item) => String(item))
      : [];
  } catch {
    return [];
  }
}

function numericValue(value: string | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatToolContent(value: unknown): string {
  return typeof value === "string"
    ? value
    : JSON.stringify(value, null, 2) ?? "";
}

function formatDateTime(
  value: string,
  locale: "en" | "zh-CN",
): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}
