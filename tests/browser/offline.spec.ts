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
test.beforeEach(async ({ page, context }) => {
  page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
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
  await context.route(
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
  await context.route("http://localhost:8081/api/**", async (route) => {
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

async function enter(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page
    .getByLabel("Email address", { exact: true })
    .fill("alice@example.com");
  await page.getByLabel("Password", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await expect(
    page.getByText("Dinner by the lake", { exact: true }),
  ).toBeVisible();
}
test.use({ serviceWorkers: "allow" });
test("offline creation survives reload, overlays balances, and synchronizes once", async ({
  page,
  context,
}) => {
  const key = crypto.randomUUID();
  await context.addCookies([
    { name: "fixture", value: key, url: "http://localhost:8081" },
  ]);
  const snapshot = {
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
  await context.request.post("/__test/" + key, {
    data: { snapshot, failOnce: true },
  });
  // Register after the mocked Firebase sign-in. Thereafter API requests use the real
  // local HTTP fixture server, including service-worker-controlled WebKit traffic.
  await page.addInitScript(() => {
    const original = navigator.serviceWorker.register.bind(
      navigator.serviceWorker,
    );
    navigator.serviceWorker.register = (...args) =>
      new Promise((resolve) => {
        (window as any).__startShell = () => original(...args).then(resolve);
      });
  });
  await enter(page);
  await context.unroute("http://localhost:8081/api/**");
  await page.evaluate(() => {
    (window as any).__startShell();
  });
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await context.setOffline(true);
  const offline = page
    .getByRole("alert")
    .filter({ hasText: "You’re offline!" });
  const pending = page.getByText("Pending expenses: 1", { exact: true });
  const review = page.getByRole("button", {
    name: "Review pending expenses",
    exact: true,
  });
  await expect(offline).toHaveText("You’re offline!");
  await expect(review).toHaveCount(0);
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page
    .getByLabel("What was it for?", { exact: true })
    .fill("Offline lunch");
  await page.getByLabel("Total (CHF)", { exact: true }).fill("10");
  await page
    .getByRole("button", { name: "Add expense", exact: true })
    .last()
    .click();
  await expect(page.getByText("Offline lunch", { exact: true })).toBeVisible();
  await expect(page.getByText("Pending sync", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Offline lunch, .*, Pending sync$/ }),
  ).toBeVisible();
  await expect(offline).toHaveText("You’re offline!");
  await expect(pending).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Retry synchronization", exact: true }),
  ).toHaveCount(0);
  await review.click();
  await expect(page.getByText(/Pending addition · CHF 10\.00/)).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await expect(page.getByText("Offline lunch", { exact: true })).toBeVisible();
  await expect(pending).toBeVisible();
  await page.getByRole("checkbox", { name: "Members", exact: true }).click();
  await expect(
    page.getByText("Is owed · CHF 20.00", { exact: true }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(async () => {
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(review).toHaveCount(0, { timeout: 2000 });
  }).toPass({ timeout: 15000 });
  const result = await (await context.request.get("/__test/" + key)).json();
  expect(result.requests.length).toBeGreaterThanOrEqual(2);
  expect(new Set(result.requests).size).toBe(1);
  expect(
    result.snapshot.expenses.filter(
      (e: any) => e.description === "Offline lunch",
    ),
  ).toHaveLength(1);
});

test("cached spaces support offline edits and deletes through reload and reconnect", async ({
  page,
  context,
}) => {
  const key = crypto.randomUUID();
  const snapshot = {
    group,
    members: [
      { id: alice, display_name: "Alice", active: true, role: "owner" },
      { id: bob, display_name: "Bob", active: true, role: "member" },
    ],
    expenses: [{ ...expense, split_method: "equal" }],
    conversions: [],
    self_id: alice,
    instance_id: "test-database",
    complete: true,
    counts: { members: 2, expenses: 1, shares: 2, conversions: 0 },
  };
  const second = {
    ...structuredClone(snapshot),
    group: { ...group, id: crypto.randomUUID(), name: "City home" },
  };
  second.expenses = [
    {
      ...expense,
      id: crypto.randomUUID(),
      group_id: second.group.id,
      description: "Home groceries",
      split_method: "equal",
    },
  ];
  await context.addCookies([
    { name: "fixture", value: key, url: "http://localhost:8081" },
  ]);
  await context.request.post("/__test/" + key, {
    data: { snapshots: [snapshot, second] },
  });
  await context.unroute("http://localhost:8081/api/**");
  await page.addInitScript(() => {
    const original = navigator.serviceWorker.register.bind(
      navigator.serviceWorker,
    );
    navigator.serviceWorker.register = (...args) =>
      new Promise((resolve) => {
        (window as any).__startShell = () => original(...args).then(resolve);
      });
  });
  await enter(page);
  await page
    .getByRole("button", { name: "Back to spaces", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open City home", exact: true })
    .click();
  await expect(page.getByText("Home groceries", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    (window as any).__startShell();
  });
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await context.setOffline(true);
  await page
    .getByRole("button", { name: /Home groceries, 18\/11\/2026/ })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Equally", exact: true }),
  ).toBeChecked();
  await page
    .getByLabel("What was it for?", { exact: true })
    .fill("Groceries edited offline");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText("Groceries edited offline", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Back to spaces", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await page
    .getByRole("button", { name: /Dinner by the lake, 18\/11\/2026/ })
    .click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("button", { name: "Delete permanently", exact: true })
    .click();
  await expect(
    page.getByText("Dinner by the lake", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Pending expenses: 2", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Add expense", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Dinner by the lake", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Back to spaces", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open City home", exact: true })
    .click();
  await expect(
    page.getByText("Groceries edited offline", { exact: true }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect
    .poll(async () => {
      const f = await (await context.request.get("/__test/" + key)).json();
      return f.requests.length;
    })
    .toBe(2);
  await expect(
    page.getByRole("button", { name: "Review pending expenses", exact: true }),
  ).toHaveCount(0);
  const f = await (await context.request.get("/__test/" + key)).json();
  expect(f.snapshots[0].expenses).toHaveLength(0);
  expect(f.snapshots[1].expenses[0].description).toBe(
    "Groceries edited offline",
  );
  expect(f.snapshots[1].expenses[0].split_method).toBe("equal");
  expect(new Set(f.requests).size).toBe(2);
  // Each space downloaded once initially and once after its queued write.
  for (const s of [snapshot, second])
    expect(
      f.paths.filter((p: string) => p === "/api/groups/" + s.group.id),
    ).toHaveLength(2);
});
