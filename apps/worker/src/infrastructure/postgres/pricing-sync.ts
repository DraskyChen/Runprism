import { readFile } from "node:fs/promises";

import type { Pool } from "pg";
import { parse } from "yaml";

export interface PricingDefinition {
  provider: string;
  modelPattern: string;
  currency: string;
  pricingTier: "standard" | "peak" | "off_peak";
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
  cachedInputMicrosPerMillionTokens?: number;
  reasoningMicrosPerMillionTokens?: number;
  effectiveFrom: Date;
  effectiveTo?: Date;
  sourceUrl?: string;
  notes?: string;
}

export function parsePricingYaml(source: string): PricingDefinition[] {
  const document = parse(source) as unknown;
  if (!isRecord(document) || document.version !== 1) {
    throw new Error("pricing YAML must declare version: 1");
  }
  if (!Array.isArray(document.prices) || document.prices.length === 0) {
    throw new Error("pricing YAML must contain a non-empty prices list");
  }
  return document.prices.map((entry, index) =>
    normalizeEntry(entry, `prices[${index}]`),
  );
}

export async function syncPricingFile(
  pool: Pool,
  filePath: string,
): Promise<number> {
  const source = await readFile(filePath, "utf8");
  const prices = parsePricingYaml(source);
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const price of prices) {
      await client.query(
        `insert into price_versions (
          provider, model_pattern, currency, pricing_tier,
          input_micros_per_million_tokens,
          output_micros_per_million_tokens,
          cached_input_micros_per_million_tokens,
          reasoning_micros_per_million_tokens,
          effective_from, effective_to, source_url, notes
        ) values (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
        )
        on conflict (
          provider, model_pattern, pricing_tier, currency, effective_from
        ) do update set
          input_micros_per_million_tokens =
            excluded.input_micros_per_million_tokens,
          output_micros_per_million_tokens =
            excluded.output_micros_per_million_tokens,
          cached_input_micros_per_million_tokens =
            excluded.cached_input_micros_per_million_tokens,
          reasoning_micros_per_million_tokens =
            excluded.reasoning_micros_per_million_tokens,
          effective_to = excluded.effective_to,
          source_url = excluded.source_url,
          notes = excluded.notes`,
        [
          price.provider,
          price.modelPattern,
          price.currency,
          price.pricingTier,
          price.inputMicrosPerMillionTokens,
          price.outputMicrosPerMillionTokens,
          price.cachedInputMicrosPerMillionTokens ?? null,
          price.reasoningMicrosPerMillionTokens ?? null,
          price.effectiveFrom,
          price.effectiveTo ?? null,
          price.sourceUrl ?? null,
          price.notes ?? null,
        ],
      );
    }
    await client.query("commit");
    return prices.length;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

function normalizeEntry(value: unknown, path: string): PricingDefinition {
  if (!isRecord(value)) {
    throw new Error(`${path} must be an object`);
  }
  const pricingTier = requiredString(value, "pricingTier", path);
  if (
    pricingTier !== "standard" &&
    pricingTier !== "peak" &&
    pricingTier !== "off_peak"
  ) {
    throw new Error(`${path}.pricingTier is invalid`);
  }
  return {
    provider: requiredString(value, "provider", path),
    modelPattern: requiredString(value, "modelPattern", path),
    currency: requiredString(value, "currency", path).toUpperCase(),
    pricingTier,
    inputMicrosPerMillionTokens: requiredTokenPrice(
      value,
      "inputMicrosPerMillionTokens",
      path,
    ),
    outputMicrosPerMillionTokens: requiredTokenPrice(
      value,
      "outputMicrosPerMillionTokens",
      path,
    ),
    ...optionalNumber(
      "cachedInputMicrosPerMillionTokens",
      value.cachedInputMicrosPerMillionTokens,
      path,
    ),
    ...optionalNumber(
      "reasoningMicrosPerMillionTokens",
      value.reasoningMicrosPerMillionTokens,
      path,
    ),
    effectiveFrom: requiredDate(value, "effectiveFrom", path),
    ...optionalDate("effectiveTo", value.effectiveTo, path),
    ...optionalText("sourceUrl", value.sourceUrl, path),
    ...optionalText("notes", value.notes, path),
  };
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
  path: string,
): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${path}.${key} must be a non-empty string`);
  }
  return value.trim();
}

function requiredTokenPrice(
  record: Record<string, unknown>,
  key: string,
  path: string,
): number {
  const value = record[key];
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${path}.${key} must be a non-negative integer`);
  }
  return value as number;
}

function requiredDate(
  record: Record<string, unknown>,
  key: string,
  path: string,
): Date {
  const value = record[key];
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : new Date(Number.NaN);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${path}.${key} must be an ISO timestamp`);
  }
  return date;
}

function optionalNumber<K extends string>(
  key: K,
  value: unknown,
  path: string,
): Partial<Record<K, number>> {
  if (value === undefined || value === null) {
    return {};
  }
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${path}.${key} must be a non-negative integer`);
  }
  return { [key]: value as number } as Partial<Record<K, number>>;
}

function optionalDate<K extends string>(
  key: K,
  value: unknown,
  path: string,
): Partial<Record<K, Date>> {
  if (value === undefined || value === null) {
    return {};
  }
  return {
    [key]: requiredDate({ [key]: value }, key, path),
  } as Partial<Record<K, Date>>;
}

function optionalText<K extends string>(
  key: K,
  value: unknown,
  path: string,
): Partial<Record<K, string>> {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== "string") {
    throw new Error(`${path}.${key} must be a string`);
  }
  return { [key]: value } as Partial<Record<K, string>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
