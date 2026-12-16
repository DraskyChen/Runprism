import type { Environment } from "./generated.js";
export interface BrowserKeyInput {
  name: string;
  origins: string[];
  appName: string;
  environment: Environment;
  expiresAt: string;
  contentEnabled?: boolean;
  requestsPerMinute?: number;
  bytesPerDay?: number;
  contentBytesPerDay?: number;
}
export interface BrowserKeyRecord extends Required<BrowserKeyInput> {
  id: string;
  projectId: string;
  createdAt: string;
  revokedAt: string | null;
}
export interface BrowserKeyIssueResponse {
  key: string;
  record: BrowserKeyRecord;
}
export interface BrowserConfig {
  projectId: string;
  appName: string;
  environment: Environment;
  captureMode: "full" | "metadata_only";
  sampleRate: number;
  policyVersion: number;
  contentMaxBytes: number;
  maxSpans: number;
  maxBytes: number;
  expiresAt: string;
}
