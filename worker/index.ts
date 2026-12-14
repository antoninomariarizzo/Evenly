import type { D1Database } from "@cloudflare/workers-types";
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  ApiError,
  getProfile,
  groupList,
  mutate,
  restorePreview,
  snapshot,
  groupRevision,
  type KnownGroups,
} from "./service";
import { isRecord, requireThat, ValidationError } from "../shared/validation";
import type { Write } from "../shared/model";
export interface Env {
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  FIREBASE_PROJECT_ID: string;
  ALLOWED_ORIGINS: string;
  ENVIRONMENT: string;
}
const keys = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
);
export async function readRequestJson(request: Request) {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let content = "";
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 1_500_000) {
          await reader.cancel().catch(() => {});
          throw new ApiError(
            413,
            "Backup/request exceeds the 1.5 MB MVP limit",
          );
        }
        content += decoder.decode(value, { stream: true });
      }
      content += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  let body: unknown;
  try {
    body = JSON.parse(content);
  } catch {
    throw new ApiError(400, "Invalid JSON");
  }
  requireThat(isRecord(body), "Invalid request");
  return body;
}
export async function identity(request: Request, env: Env) {
  const token = request.headers
    .get("Authorization")
    ?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new ApiError(401, "Sign in required");
  try {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ["RS256"],
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
    });
    if (
      !payload.sub ||
      payload.sub.length > 128 ||
      typeof payload.exp !== "number" ||
      payload.exp <= Date.now() / 1000 ||
      typeof payload.iat !== "number" ||
      typeof payload.auth_time !== "number" ||
      payload.iat > Date.now() / 1000 ||
      Number(payload.auth_time) > Date.now() / 1000 ||
      payload.email_verified !== true
    )
      throw new Error("Invalid or unverified identity");
    return {
      subject: payload.sub,
      name: typeof payload.name === "string" ? payload.name : "New member",
      email: typeof payload.email === "string" ? payload.email : undefined,
    };
  } catch {
    throw new ApiError(401, "Sign in with a verified email address");
  }
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const origin = request.headers.get("Origin");
    const allowed = (env.ALLOWED_ORIGINS || "").split(",");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Vary: "Origin",
    };
    if (origin) {
      if (!allowed.includes(origin) && origin !== url.origin)
        return new Response("Origin not allowed", { status: 403 });
      headers["Access-Control-Allow-Origin"] = origin;
    }
    headers["Access-Control-Allow-Headers"] =
      "Authorization, Content-Type, X-Evenly-Snapshot";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
    const currentFormat = request.headers.get("X-Evenly-Snapshot") === "3";
    try {
      const who = await identity(request, env);
      const profile = await getProfile(env.DB, who);
      let result: unknown;
      if (request.method === "GET" && url.pathname === "/api/me")
        result = profile;
      else if (request.method === "GET" && url.pathname === "/api/groups") {
        let known: KnownGroups = {};
        const supplied = url.searchParams.get("known");
        if (supplied && supplied.length <= 30000) {
          try {
            const value = JSON.parse(supplied);
            if (value && typeof value === "object" && !Array.isArray(value))
              known = value;
          } catch {}
        }
        result = await groupList(env.DB, profile, known);
      } else if (
        request.method === "GET" &&
        /^\/api\/groups\/[^/]+$/.test(url.pathname)
      ) {
        const gid = url.pathname.split("/")[3];
        const s = await snapshot(env.DB, gid, profile);
        const { conversions, counts, ...rest } = s;
        const { conversions: count, ...otherCounts } = counts;
        result = currentFormat
          ? s
          : {
              ...rest,
              repayments: conversions,
              counts: { ...otherCounts, repayments: count },
            };
      } else if (
        request.method === "GET" &&
        /^\/api\/groups\/[^/]+\/revision$/.test(url.pathname)
      ) {
        result = await groupRevision(
          env.DB,
          url.pathname.split("/")[3],
          profile,
        );
      } else if (
        request.method === "GET" &&
        /^\/api\/groups\/[^/]+\/invitations$/.test(url.pathname)
      ) {
        const s = await snapshot(env.DB, url.pathname.split("/")[3], profile, {
          kind: "none",
        });
        if (s.self_id !== s.group.owner_id)
          throw new ApiError(403, "Owner access required");
        result = (
          await env.DB.prepare(
            "SELECT id,token,expires_at,revoked FROM invitations WHERE group_id=?",
          )
            .bind(s.group.id)
            .all()
        ).results.map((r) => ({ ...r, revoked: !!r.revoked }));
      } else if (request.method === "POST") {
        const body = await readRequestJson(request);
        if (url.pathname === "/api/mutate")
          result = await mutate(env.DB, profile, body as Write);
        else if (url.pathname === "/api/restore/preview") {
          const preview = await restorePreview(env.DB, profile, body.backup);
          const { conversions, ...rest } = preview;
          result = currentFormat
            ? preview
            : { ...rest, repayments: conversions };
        } else throw new ApiError(404, "Endpoint not found");
      } else throw new ApiError(404, "Endpoint not found");
      return new Response(JSON.stringify(result), { headers });
    } catch (error) {
      const known = error instanceof ApiError;
      const invalid = error instanceof ValidationError;
      return new Response(
        JSON.stringify({
          error:
            known || invalid
              ? (error as Error).message
              : "The server could not complete the request. Retry safely.",
          code: known ? error.code : invalid ? "validation" : "server_error",
        }),
        { status: known ? error.status : invalid ? 400 : 503, headers },
      );
    }
  },
};
