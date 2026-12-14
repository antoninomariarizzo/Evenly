import { describe, it, expect } from "vitest";
import { deploymentPlan } from "../scripts/deploy.mjs";
const config = {
  vars: { FIREBASE_PROJECT_ID: "dev-auth" },
  d1_databases: [
    {
      database_id: "11111111-1111-4111-8111-111111111111",
      database_name: "dev",
    },
  ],
  env: {
    production: {
      vars: { FIREBASE_PROJECT_ID: "prod-auth" },
      d1_databases: [
        {
          database_id: "22222222-2222-4222-8222-222222222222",
          database_name: "prod",
        },
      ],
    },
  },
};
const env = {
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: "prod-auth",
  EXPO_PUBLIC_FIREBASE_API_KEY: "public",
  EXPO_PUBLIC_API_URL: "https://app.example",
  EXPO_PUBLIC_WEB_URL: "https://app.example",
};
describe("safe deployment plan", () => {
  it("targets the explicit environment without resetting or seeding", () => {
    const p = deploymentPlan(config, "production", env);
    expect(p.migrate).toEqual([
      "wrangler",
      "d1",
      "migrations",
      "apply",
      "prod",
      "--remote",
      "--env",
      "production",
    ]);
    expect(JSON.stringify(p)).not.toMatch(/reset|seed|drop|delete/);
  });
  it("refuses shared databases, ambiguous environments and wrong auth projects", () => {
    expect(() => deploymentPlan(config, undefined, env)).toThrow();
    const same = structuredClone(config);
    same.env.production.d1_databases[0] = same.d1_databases[0];
    expect(() => deploymentPlan(same, "production", env)).toThrow(/distinct/);
    expect(() => deploymentPlan(config, "development", env)).toThrow(/match/);
  });
});
