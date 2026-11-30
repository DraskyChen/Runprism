import type {
  ApiErrorResponse,
  HumanRole,
  MeResponse,
} from "@runprism/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import {
  canReview,
  canViewContent,
  roleAllows,
  type HumanAuth,
  type HumanPrincipal,
} from "../application/auth.js";

export const HUMAN_SESSION_COOKIE = "runprism_session";
export const LEGACY_HUMAN_SESSION_COOKIE = "agent_ops_session";
export const OIDC_STATE_COOKIE = "runprism_oidc_state";
export const LEGACY_OIDC_STATE_COOKIE = "agent_ops_oidc_state";

type CookieValues = Readonly<Record<string, string | undefined>>;

export function humanSessionTokens(cookies: CookieValues): string[] {
  return distinctCookieValues(cookies, [
    HUMAN_SESSION_COOKIE,
    LEGACY_HUMAN_SESSION_COOKIE,
  ]);
}

export function readOidcStateToken(cookies: CookieValues): string | undefined {
  return (
    cookies[OIDC_STATE_COOKIE] ?? cookies[LEGACY_OIDC_STATE_COOKIE]
  );
}

export async function requirePrincipal(
  auth: HumanAuth,
  request: FastifyRequest,
  reply: FastifyReply,
  requiredRole: HumanRole = "viewer",
): Promise<HumanPrincipal | null> {
  const principal = await auth.authenticate(
    humanSessionTokens(request.cookies)[0],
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

export function meResponse(principal: HumanPrincipal): MeResponse {
  return {
    subject: principal.subject,
    displayName: principal.displayName,
    email: principal.email,
    role: principal.role,
    canViewContent: canViewContent(principal.role),
    canReview: canReview(principal.role),
  };
}

function distinctCookieValues(
  cookies: CookieValues,
  names: string[],
): string[] {
  return [
    ...new Set(
      names
        .map((name) => cookies[name])
        .filter((value): value is string => value !== undefined && value !== ""),
    ),
  ];
}
