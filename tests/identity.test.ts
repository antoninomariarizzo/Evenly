import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import worker, { identity, type Env } from "../worker/index";

const project = "evenly-test";
const keyUrl =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let signingKey: CryptoKey, otherKey: CryptoKey;
const databaseAccess = vi.fn(() => {
  throw new Error("Rejected identity reached D1");
});
const env = {
  FIREBASE_PROJECT_ID: project,
  ALLOWED_ORIGINS: "https://evenly.example",
  ENVIRONMENT: "development",
  DB: new Proxy({}, { get: databaseAccess }),
  ASSETS: { fetch: async () => new Response("static") },
} as unknown as Env;

beforeAll(async () => {
  const trusted = await generateKeyPair("RS256");
  signingKey = trusted.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;
  const publicKey = await exportJWK(trusted.publicKey);
  // Only the key transport is replaced: signatures and claims use real jose verification.
  vi.stubGlobal("fetch", async (url: string) => {
    expect(String(url)).toBe(keyUrl);
    return Response.json({
      keys: [{ ...publicKey, kid: "test-key", alg: "RS256", use: "sig" }],
    });
  });
});
afterAll(() => vi.unstubAllGlobals());

async function request(overrides: JWTPayload = {}, key = signingKey) {
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({
    iss: `https://securetoken.google.com/${project}`,
    aud: project,
    sub: "verified-account",
    iat: now - 60,
    auth_time: now - 120,
    exp: now + 3600,
    email_verified: true,
    name: "Alice",
    email: "alice@example.com",
    ...overrides,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .sign(key);
  return new Request("https://evenly.example/api/groups", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

it("accepts a correctly signed Firebase identity for the configured project", async () => {
  expect(await identity(await request(), env)).toEqual({
    subject: "verified-account",
    name: "Alice",
    email: "alice@example.com",
  });
});

it("rejects a token signed by another key before accessing D1", async () => {
  const response = await worker.fetch(await request({}, otherKey), env);
  expect(response.status).toBe(401);
  expect(databaseAccess).not.toHaveBeenCalled();
});

it.each<[string, () => JWTPayload]>([
  ["wrong issuer", () => ({ iss: "https://securetoken.google.com/other" })],
  ["wrong audience", () => ({ aud: "other-project" })],
  ["expired token", () => ({ exp: Math.floor(Date.now() / 1000) - 60 })],
  ["future issue time", () => ({ iat: Math.floor(Date.now() / 1000) + 3600 })],
  [
    "future auth time",
    () => ({ auth_time: Math.floor(Date.now() / 1000) + 3600 }),
  ],
  ["unverified email", () => ({ email_verified: false })],
  ["non-boolean verification", () => ({ email_verified: "true" })],
  ["missing issuer", () => ({ iss: undefined })],
  ["missing audience", () => ({ aud: undefined })],
  ["missing subject", () => ({ sub: undefined })],
  ["oversized subject", () => ({ sub: "a".repeat(129) })],
  ["missing expiry", () => ({ exp: undefined })],
  ["missing issue time", () => ({ iat: undefined })],
  ["missing auth time", () => ({ auth_time: undefined })],
  ["missing verification", () => ({ email_verified: undefined })],
])("rejects %s before accessing D1", async (_name, claims) => {
  const response = await worker.fetch(await request(claims()), env);
  expect(response.status).toBe(401);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(databaseAccess).not.toHaveBeenCalled();
});
