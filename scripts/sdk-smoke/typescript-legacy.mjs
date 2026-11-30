import assert from "node:assert/strict";

import * as legacy from "agent-ops-otel-sdk";
import * as current from "runprism-otel-sdk";

assert.equal(current.SDK_VERSION, "0.2.0");
assert.equal(legacy.SDK_VERSION, current.SDK_VERSION);
assert.equal(legacy.configureTracing, current.configureTracing);
assert.equal(legacy.withAgentRun, current.withAgentRun);

process.stdout.write(
  `TypeScript legacy SDK ${legacy.SDK_VERSION} compatibility smoke passed.\n`,
);
