import { it, expect } from "vitest";
import worker, { type Env } from "../worker/index";
const env = {
  FIREBASE_PROJECT_ID: "evenly-test",
  ALLOWED_ORIGINS: "https://evenly.example",
  ENVIRONMENT: "development",
  DB: new Proxy(
    {},
    {
      get() {
        throw new Error("Unauthenticated request reached D1");
      },
    },
  ),
  ASSETS: { fetch: async () => new Response("static") },
} as unknown as Env;
it("rejects unauthenticated API reads before accessing D1", async () => {
  const response = await worker.fetch(
    new Request("https://evenly.example/api/groups"),
    env,
  );
  expect(response.status).toBe(401);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
it("rejects forged bearer tokens before accessing D1", async () => {
  const response = await worker.fetch(
    new Request("https://evenly.example/api/groups", {
      headers: { Authorization: "Bearer forged.payload.signature" },
    }),
    env,
  );
  expect(response.status).toBe(401);
});
it("rejects unapproved browser origins", async () => {
  const response = await worker.fetch(
    new Request("https://evenly.example/api/groups", {
      headers: { Origin: "https://outsider.example" },
    }),
    env,
  );
  expect(response.status).toBe(403);
});
it("serves static navigation independently from authenticated API routes", async () => {
  const response = await worker.fetch(
    new Request("https://evenly.example/?invite=test"),
    env,
  );
  expect(await response.text()).toBe("static");
});
