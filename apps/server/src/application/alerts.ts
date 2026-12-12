import type {
  AlertNotificationConfig,
  AlertNotificationConfigUpdateRequest,
  AlertOverview,
  AlertRule,
  AlertRuleCreateRequest,
  AlertRuleUpdateRequest,
} from "@runprism/contracts";
import { encryptAlertConfig } from "@runprism/alerts";

import type { HumanPrincipal } from "./auth.js";

export interface AlertRepository {
  projectExists(projectId: string): Promise<boolean>;
  listRules(projectId: string): Promise<AlertRule[]>;
  getRule(projectId: string, ruleId: string): Promise<AlertRule | null>;
  createRule(
    projectId: string,
    principal: HumanPrincipal,
    input: NormalizedAlertRule,
    now: Date,
  ): Promise<AlertRule | null>;
  updateRule(
    projectId: string,
    ruleId: string,
    input: NormalizedAlertRule,
    now: Date,
  ): Promise<AlertRule | null>;
  deleteRule(projectId: string, ruleId: string): Promise<boolean>;
  getNotificationConfig(
    projectId: string,
  ): Promise<AlertNotificationConfig>;
  setNotificationConfig(
    projectId: string,
    principal: HumanPrincipal,
    encryptedConfig: string,
    webhookDomain: string,
    enabled: boolean,
    now: Date,
  ): Promise<AlertNotificationConfig>;
  listRecentEvents(projectId: string, limit: number): Promise<AlertOverview["events"]>;
}

export interface AlertService {
  overview(projectId: string): Promise<AlertOverview>;
  createRule(
    principal: HumanPrincipal,
    projectId: string,
    input: AlertRuleCreateRequest,
  ): Promise<AlertRule>;
  updateRule(
    principal: HumanPrincipal,
    projectId: string,
    ruleId: string,
    input: AlertRuleUpdateRequest,
  ): Promise<AlertRule>;
  deleteRule(principal: HumanPrincipal, projectId: string, ruleId: string): Promise<void>;
  updateNotificationConfig(
    principal: HumanPrincipal,
    projectId: string,
    input: AlertNotificationConfigUpdateRequest,
  ): Promise<AlertNotificationConfig>;
}

export interface NormalizedAlertRule {
  name: string;
  metric: AlertRule["metric"];
  comparison: AlertRule["comparison"];
  threshold: number;
  windowMinutes: number;
  appName: string | null;
  environment: AlertRule["environment"];
  taskType: string | null;
  enabled: boolean;
}

export class AlertValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AlertValidationError";
  }
}

export class AlertNotFoundError extends Error {
  constructor(message = "Alert resource not found") {
    super(message);
    this.name = "AlertNotFoundError";
  }
}

export class AlertConflictError extends Error {
  constructor(message = "An alert rule with this name already exists") {
    super(message);
    this.name = "AlertConflictError";
  }
}

export class AlertPermissionError extends Error {
  constructor() {
    super("Administrator access is required");
    this.name = "AlertPermissionError";
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createAlertService(
  repository: AlertRepository,
  options: { now?: () => Date; encryptionKey: string },
): AlertService {
  const now = options.now ?? (() => new Date());
  return {
    async overview(projectId) {
      validateProjectId(projectId);
      const [rules, notification, events] = await Promise.all([
        repository.listRules(projectId),
        repository.getNotificationConfig(projectId),
        repository.listRecentEvents(projectId, 20),
      ]);
      return { rules, notification, events };
    },

    async createRule(principal, projectId, input) {
      requireAdmin(principal);
      validateProjectId(projectId);
      if (!(await repository.projectExists(projectId))) {
        throw new AlertNotFoundError("Project not found");
      }
      const rule = await repository.createRule(
        projectId,
        principal,
        normalizeRule(input),
        now(),
      );
      if (rule === null) {
        throw new AlertConflictError();
      }
      return rule;
    },

    async updateRule(principal, projectId, ruleId, input) {
      requireAdmin(principal);
      validateProjectId(projectId);
      validateUuid(ruleId, "ruleId");
      const current = await repository.getRule(projectId, ruleId);
      if (current === null) {
        throw new AlertNotFoundError("Alert rule not found");
      }
      const merged = normalizeRule({
        name: input.name ?? current.name,
        metric: input.metric ?? current.metric,
        comparison: input.comparison ?? current.comparison,
        threshold: input.threshold ?? current.threshold,
        windowMinutes: input.windowMinutes ?? current.windowMinutes,
        appName: input.appName === undefined ? current.appName : input.appName,
        environment:
          input.environment === undefined
            ? current.environment
            : input.environment,
        taskType:
          input.taskType === undefined ? current.taskType : input.taskType,
        enabled: input.enabled ?? current.enabled,
      });
      const updated = await repository.updateRule(
        projectId,
        ruleId,
        merged,
        now(),
      );
      if (updated === null) {
        throw new AlertConflictError();
      }
      return updated;
    },

    async deleteRule(principal, projectId, ruleId) {
      requireAdmin(principal);
      validateProjectId(projectId);
      validateUuid(ruleId, "ruleId");
      if (!(await repository.deleteRule(projectId, ruleId))) {
        throw new AlertNotFoundError("Alert rule not found");
      }
    },

    async updateNotificationConfig(principal, projectId, input) {
      requireAdmin(principal);
      validateProjectId(projectId);
      if (!(await repository.projectExists(projectId))) {
        throw new AlertNotFoundError("Project not found");
      }
      const webhookUrl = requiredText(input.webhookUrl, "webhookUrl", 2048);
      let parsed: URL;
      try {
        parsed = new URL(webhookUrl);
      } catch {
        throw new AlertValidationError("webhookUrl must be a valid URL");
      }
      const localHttp =
        parsed.protocol === "http:" &&
        (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
      if (parsed.protocol !== "https:" && !localHttp) {
        throw new AlertValidationError(
          "webhookUrl must use HTTPS (HTTP is allowed only for localhost)",
        );
      }
      const signingSecret = requiredText(
        input.signingSecret,
        "signingSecret",
        512,
      );
      return repository.setNotificationConfig(
        projectId,
        principal,
        encryptAlertConfig(
          { webhookUrl, signingSecret },
          options.encryptionKey,
        ),
        parsed.host,
        input.enabled ?? true,
        now(),
      );
    },
  };
}

export function normalizeRule(
  input: AlertRuleCreateRequest,
): NormalizedAlertRule {
  const metric = input.metric;
  if (
    metric !== "failure_rate" &&
    metric !== "p95_latency_ms" &&
    metric !== "cost_micros_per_hour" &&
    metric !== "online_eval_pass_rate"
  ) {
    throw new AlertValidationError("Unsupported alert metric");
  }
  const comparison = input.comparison;
  if (
    comparison !== "gt" &&
    comparison !== "gte" &&
    comparison !== "lt" &&
    comparison !== "lte"
  ) {
    throw new AlertValidationError("Unsupported alert comparison");
  }
  if (
    typeof input.threshold !== "number" ||
    !Number.isFinite(input.threshold)
  ) {
    throw new AlertValidationError("threshold must be a finite number");
  }
  if (
    !Number.isInteger(input.windowMinutes) ||
    input.windowMinutes < 5 ||
    input.windowMinutes > 10_080
  ) {
    throw new AlertValidationError(
      "windowMinutes must be an integer from 5 to 10080",
    );
  }
  const environment = input.environment ?? null;
  if (
    environment !== null &&
    environment !== "prod" &&
    environment !== "staging" &&
    environment !== "dev" &&
    environment !== "test"
  ) {
    throw new AlertValidationError("Unsupported environment");
  }
  return {
    name: requiredText(input.name ?? "", "name", 160),
    metric,
    comparison,
    threshold: input.threshold,
    windowMinutes: input.windowMinutes,
    appName: optionalText(input.appName, 160),
    environment,
    taskType: optionalText(input.taskType, 160),
    enabled: input.enabled ?? true,
  };
}

function requireAdmin(principal: HumanPrincipal): void {
  if (principal.role !== "admin") {
    throw new AlertPermissionError();
  }
}

function validateProjectId(projectId: string): void {
  validateUuid(projectId, "projectId");
}

function validateUuid(value: string, name: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new AlertValidationError(`${name} must be a UUID`);
  }
}

function requiredText(value: string, name: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new AlertValidationError(`${name} must be non-empty`);
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new AlertValidationError(`${name} is too long`);
  }
  return normalized;
}

function optionalText(
  value: string | null | undefined,
  maxLength: number,
): string | null {
  if (value === null || value === undefined || value.trim() === "") {
    return null;
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new AlertValidationError("Filter value is too long");
  }
  return normalized;
}
