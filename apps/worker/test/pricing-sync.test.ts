import { describe, expect, it } from "vitest";

import { parsePricingYaml } from "../src/infrastructure/postgres/pricing-sync.js";

describe("pricing YAML", () => {
  it("parses validated model price rows", () => {
    const prices = parsePricingYaml(`
version: 1
prices:
  - provider: example
    modelPattern: model-a
    currency: usd
    pricingTier: standard
    inputMicrosPerMillionTokens: 100
    outputMicrosPerMillionTokens: 200
    effectiveFrom: "2026-12-10T00:00:00Z"
`);

    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({
      provider: "example",
      modelPattern: "model-a",
      currency: "USD",
      pricingTier: "standard",
      inputMicrosPerMillionTokens: 100,
      outputMicrosPerMillionTokens: 200,
    });
    expect(prices[0]?.effectiveFrom.toISOString()).toBe(
      "2026-12-10T00:00:00.000Z",
    );
  });

  it("rejects unknown versions and invalid prices", () => {
    expect(() => parsePricingYaml("version: 2\nprices: []")).toThrow(
      /version: 1/,
    );
    expect(() =>
      parsePricingYaml(`
version: 1
prices:
  - provider: example
    modelPattern: model-a
    currency: USD
    pricingTier: standard
    inputMicrosPerMillionTokens: -1
    outputMicrosPerMillionTokens: 200
    effectiveFrom: "2026-12-10T00:00:00Z"
`),
    ).toThrow(/inputMicrosPerMillionTokens/);
  });
});
