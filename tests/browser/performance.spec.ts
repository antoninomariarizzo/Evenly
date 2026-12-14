// UI smoke tests mock Firebase/Worker HTTP. D1 authorization is tested separately.
import { expect, test } from "@playwright/test";
const alice = "00000000-0000-4000-8000-000000000001",
  bob = "00000000-0000-4000-8000-000000000002";
const group = {
  id: "00000000-0000-4000-8000-000000000003",
  name: "Alpine weekend",
  currency: "CHF",
  owner_id: alice,
  revision: 1,
  created_at: "2026-11-18T12:00:00Z",
};
const expense = {
  id: "00000000-0000-4000-8000-000000000004",
  group_id: group.id,
  created_by: alice,
  payer_id: alice,
  description: "Dinner by the lake",
  amount: 3000,
  currency: "CHF",
  date: "2026-11-18",
  created_at: "2026-11-18T12:00:00Z",
  version: 1,
  shares: [
    { user_id: alice, amount: 1500 },
    { user_id: bob, amount: 1500 },
  ],
};
test.beforeEach(async ({ page }) => {
  const token =
    Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString(
      "base64url",
    ) +
    "." +
    Buffer.from(
      JSON.stringify({
        sub: alice,
        user_id: alice,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
        auth_time: Math.floor(Date.now() / 1000),
        email: "alice@example.com",
        email_verified: true,
      }),
    ).toString("base64url") +
    ".c2ln";
  await page.route(
    "https://identitytoolkit.googleapis.com/**",
    async (route) => {
      const lookup = route.request().url().includes("accounts:lookup");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          lookup
            ? {
                users: [
                  {
                    localId: alice,
                    email: "alice@example.com",
                    displayName: "Alice",
                    emailVerified: true,
                    createdAt: "1700000000000",
                  },
                ],
              }
            : {
                localId: alice,
                email: "alice@example.com",
                displayName: "Alice",
                idToken: token,
                refreshToken: "test-refresh",
                expiresIn: "3600",
                registered: true,
              },
        ),
      });
    },
  );
  await page.route("http://localhost:8081/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = {};
    if (path === "/api/me") body = { id: alice, display_name: "Alice" };
    else if (path === "/api/groups")
      body = [{ ...group, balances: [{ currency: "CHF", amount: "1500" }] }];
    else if (path.endsWith("/revision"))
      body = { revision: 1, instance_id: "test-database" };
    else if (path.startsWith("/api/groups/"))
      body = {
        group,
        members: [
          { id: alice, display_name: "Alice", active: true, role: "owner" },
          { id: bob, display_name: "Bob", active: true, role: "member" },
        ],
        expenses: [expense],
        conversions: [],
        self_id: alice,
        instance_id: "test-database",
        complete: true,
        counts: { members: 2, expenses: 1, shares: 2, conversions: 0 },
      };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
});

test("profile full ledger", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.addInitScript(() => {
    (window as any).__longTasks = [];
    new PerformanceObserver((list) =>
      (window as any).__longTasks.push(
        ...list
          .getEntries()
          .map((e) => ({ start: e.startTime, duration: e.duration })),
      ),
    ).observe({ type: "longtask", buffered: true });
  });
  const expenses = Array.from({ length: 1936 }, (_, i) => ({
    ...expense,
    id: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    description: `Expense ${i}`,
  }));
  await page.route(`http://localhost:8081/api/groups/${group.id}`, (route) =>
    route.fulfill({
      json: {
        group,
        members: [
          { id: alice, display_name: "Alice", active: true, role: "owner" },
          { id: bob, display_name: "Bob", active: true, role: "member" },
        ],
        expenses,
        conversions: [],
        self_id: alice,
        instance_id: "test-database",
        complete: true,
        counts: { members: 2, expenses: 1936, shares: 3872, conversions: 0 },
      },
    }),
  );
  const requests: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/"))
      requests.push(new URL(r.url()).pathname);
  });
  const start = Date.now();
  await page.goto("/");
  await page
    .getByLabel("Email address", { exact: true })
    .fill("alice@example.com");
  await page.getByLabel("Password", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Spaces", exact: true }),
  ).toBeVisible();
  const load = Date.now() - start;
  const navStart = Date.now();
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await expect(page.getByText("Expense 0", { exact: true })).toBeVisible();
  const nav = Date.now() - navStart;
  const entryStart = Date.now();
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page
    .getByLabel("What was it for?", { exact: true })
    .fill("Performance check");
  await page.getByLabel("Total (CHF)", { exact: true }).fill("100");
  const entry = Date.now() - entryStart;
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const syncStart = Date.now();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(2500);
  const metrics = await page.evaluate(() => ({
    nodes: document.querySelectorAll("*").length,
    longTasks: (window as any).__longTasks,
  }));
  const fs = await import("node:fs/promises");
  await fs.writeFile(
    `.artifacts/performance-${process.env.PERF_LABEL || "baseline"}.json`,
    JSON.stringify(
      {
        load,
        nav,
        entry,
        syncWindow: Date.now() - syncStart,
        requests,
        ...metrics,
      },
      null,
      2,
    ),
  );
});
