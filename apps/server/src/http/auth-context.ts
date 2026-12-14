import type {
  ApiErrorResponse,
  HumanRole,
  MeResponse,
  ProjectTokenScope,
} from "@runprism/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import {
  canReview,
  canViewContent,
  roleAllows,
  type HumanAuth,
  type HumanPrincipal,
} from "../application/auth.js";
import type {
  ProjectPrincipal,
  ProjectService,
} from "../application/projects.js";

export const HUMAN_SESSION_COOKIE = "runprism_session";
export const OIDC_STATE_COOKIE = "runprism_oidc_state";

export async function requirePrincipal(
  auth: HumanAuth,
  request: FastifyRequest,
  reply: FastifyReply,
  requiredRole: HumanRole = "viewer",
): Promise<HumanPrincipal | null> {
  const principal = await auth.authenticate(
    request.cookies[HUMAN_SESSION_COOKIE],
  );
  if (principal === null) {
    await reply.code(401).send({
      code: "AUTHENTICATION_REQUIRED",
      message: "Authentication required",
    } satisfies ApiErrorResponse);
    return null;
  }
  if (!roleAllows(principal.role, requiredRole)) {
    await reply.code(403).send({
      code: "PERMISSION_DENIED",
      message: "Insufficient permission",
    } satisfies ApiErrorResponse);
    return null;
  }
  return principal;
}

export async function requireProjectPrincipal(
  projects: ProjectService,
  request: FastifyRequest,
  reply: FastifyReply,
  requiredScopes: ProjectTokenScope[],
): Promise<ProjectPrincipal | null> {
  const apiKey = request.headers["x-api-key"];
  const principal = await projects.authenticateRequest({
    authorization: request.headers.authorization,
    apiKey: typeof apiKey === "string" ? apiKey : apiKey?.[0],
  });
  if (principal === null) {
    await reply.code(401).send({
      code: "PROJECT_AUTHENTICATION_REQUIRED",
      message: "A valid Project API Token is required",
    } satisfies ApiErrorResponse);
    return null;
  }
  if (!requiredScopes.every((scope) => principal.scopes.includes(scope))) {
    await reply.code(403).send({
      code: "PROJECT_SCOPE_REQUIRED",
      message: `Project API Token is missing required scope: ${requiredScopes.join(", ")}`,
    } satisfies ApiErrorResponse);
    return null;
  }
  return principal;
}

export function meResponse(principal: HumanPrincipal): MeResponse {
  return {
    subject: principal.subject,
    displayName: principal.displayName,
    email: principal.email,
    avatarUrl: principal.avatarUrl ?? null,
    role: principal.role,
    canViewContent: canViewContent(principal.role),
    canReview: canReview(principal.role),
  };
}
