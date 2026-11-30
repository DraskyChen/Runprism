import { describe, expect, it } from "vitest";

import {
  oidcCallbackUrl,
  resolveOidcRole,
} from "../src/infrastructure/auth/oidc-auth.js";

const groups = {
  adminGroups: ["runprism-admins", "agent-ops-admins"],
  reviewerGroups: ["runprism-reviewers", "agent-ops-reviewers"],
};

describe("OIDC role mapping", () => {
  it("uses the configured public redirect URI for token exchange", () => {
    const callbackUrl = oidcCallbackUrl(
      new URL(
        "http://127.0.0.1:4318/auth/callback?code=code&state=state",
      ),
      "http://localhost:3000/auth/callback",
    );

    expect(callbackUrl.href).toBe(
      "http://localhost:3000/auth/callback?code=code&state=state",
    );
  });

  it("maps configured groups in descending privilege order", () => {
    expect(resolveOidcRole(["runprism-reviewers"], groups)).toBe("reviewer");
    expect(resolveOidcRole(["agent-ops-reviewers"], groups)).toBe("reviewer");
    expect(
      resolveOidcRole(
        ["agent-ops-reviewers", "runprism-admins"],
        groups,
      ),
    ).toBe("admin");
  });

  it("falls back to metadata-only viewer access", () => {
    expect(resolveOidcRole("unknown-group", groups)).toBe("viewer");
    expect(resolveOidcRole(undefined, groups)).toBe("viewer");
  });
});
