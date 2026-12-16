# Runprism SDK 0.3.0

The TypeScript SDK now supports browser and Worker agents through the same `runprism-otel-sdk` package. The Python SDK is released with the synchronized version and new telemetry attribute constants.

```bash
npm install runprism-otel-sdk@0.3.0
pip install runprism-otel-sdk==0.3.0
```

## Browser tracing

- Conditional root exports and explicit `/browser` and `/node` entries share their runtime singleton. `runDataset` remains Node-only.
- Explicit telemetry contexts, bound run helpers and callback-style Span handles keep concurrent async operations isolated. A structural `/adapters/pi` entry maps model attempts, tools, usage and SSE timing.
- Bounded OTLP protobuf/fetch export, retries, text capture/redaction, lifecycle flush and feedback reporting. The browser provider does not replace the host's global OTel provider.
- Public browser keys are restricted by project, exact Origin, application/environment, endpoint permission and atomic write/storage quotas. Client-provided state and feedback remain client claims.

## Compatibility and upgrade

- **Node.js minimum is now 22.15**, matching the locked OpenTelemetry dependencies. The npm package remains ESM-only. Python requires 3.11 or newer.
- **Upgrade the Runprism receiver and apply migration `031_browser_ingest.sql` before browser onboarding.** Create a browser key in project settings; Project API Tokens belong in server environments.
- Missing usage/cost remains unknown. Expected descendant counts help identify partially received browser traces.

## Validation and known limits

CI covers Chromium, Firefox and desktop WebKit; real cross-origin protobuf/content/feedback, native async/await, Worker propagation and navigation; tarball consumption through esbuild/Vite and browser declarations without Node types; Node 22.15, Python 3.11/3.12/3.13, PostgreSQL/MinIO and container builds.

iOS Safari and Android Chrome real-device background/resume/termination tests, mobile capacity tests and the INKAPP live pilot remain pending. Desktop WebKit does not substitute for iOS Safari validation. Export uses an in-memory queue; offline work, process termination and browser keepalive limits can lose telemetry. No receiver deployment or live database migration is performed by this SDK release.

See the [TypeScript guide](https://github.com/DraskyChen/Runprism/blob/sdk-v0.3.0/packages/sdk-typescript/README.md) and [implementation/acceptance record](https://github.com/DraskyChen/Runprism/blob/sdk-v0.3.0/docs/sdk-browser-runtime-implementation.zh-CN.md).
