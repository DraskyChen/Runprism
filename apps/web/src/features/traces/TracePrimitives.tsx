import {
  Bot,
  Braces,
  CircleCheck,
  CircleX,
  Database,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import type { ReactNode } from "react";

import type { SpanType, TraceStatus } from "./model.js";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export function Metric({
  icon,
  label,
  value,
  detail,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <Card
      size="sm"
      className="metric min-w-0 rounded-none py-0 ring-0"
    >
      <span className="metric-icon">{icon}</span>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    </Card>
  );
}

export function StatusBadge({ status }: { status: TraceStatus }) {
  const Icon =
    status === "success"
      ? CircleCheck
      : status === "failed"
        ? CircleX
        : TriangleAlert;
  return (
    <Badge
      variant="outline"
      className={`status-badge ${status}`}
    >
      <Icon size={13} />
      {statusLabel(status)}
    </Badge>
  );
}

export function TypeTag({ children }: { children: ReactNode }) {
  return <span className="type-tag">{children}</span>;
}

export function SpanTypeIcon({ type }: { type: SpanType }) {
  switch (type) {
    case "agent":
      return <Bot size={15} />;
    case "llm":
      return <Braces size={15} />;
    case "tool":
      return <Wrench size={15} />;
    case "retrieval":
      return <Database size={15} />;
  }
}

export function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span>{label}</span>
      <code>{value}</code>
    </div>
  );
}

export function MetadataGrid({
  metadata,
}: {
  metadata: Record<string, string>;
}) {
  return (
    <dl className="metadata-grid">
      {Object.entries(metadata).map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function statusLabel(status: TraceStatus): string {
  const zh = isChinese();
  switch (status) {
    case "success":
      return zh ? "成功" : "Success";
    case "failed":
      return zh ? "失败" : "Failed";
    case "partial":
      return zh ? "部分完成" : "Partial";
    case "cancelled":
      return zh ? "已取消" : "Cancelled";
    case "timeout":
      return zh ? "超时" : "Timeout";
  }
}

export function spanTypeLabel(type: SpanType): string {
  const zh = isChinese();
  switch (type) {
    case "agent":
      return zh ? "Agent 运行" : "Agent run";
    case "llm":
      return zh ? "LLM 调用" : "LLM call";
    case "tool":
      return zh ? "工具调用" : "Tool";
    case "retrieval":
      return zh ? "检索" : "Retrieval";
  }
}

export function formatDuration(milliseconds: number): string {
  if (milliseconds < 1000) {
    return `${Math.round(milliseconds)}ms`;
  }
  return `${(milliseconds / 1000).toFixed(2)}s`;
}

export function formatCost(costMicros: number): string {
  const amount = costMicros / 1_000_000;
  return `$${amount.toFixed(amount > 0 && amount < 0.01 ? 6 : 4)}`;
}

export function formatTime(value: string): string {
  return new Intl.DateTimeFormat(isChinese() ? "zh-CN" : "en", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}

function isChinese(): boolean {
  return document.documentElement.lang === "zh-CN";
}
