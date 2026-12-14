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
test("custom remainder and compact currency controls", async ({ page }) => {
  await enter(page);
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "More", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "USD", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Total (CHF)", { exact: true }).fill("100");
  await page
    .getByRole("checkbox", { name: "Custom amounts", exact: true })
    .click();
  await page.getByLabel("Alice's share (CHF)", { exact: true }).fill("35");
  await expect(
    page.getByLabel("Bob's share (CHF)", { exact: true }),
  ).toHaveValue("65.00");
  await expect(
    page.getByLabel("Bob's share (CHF)", { exact: true }),
  ).not.toBeEditable();
  await page.getByLabel("Alice's share (CHF)", { exact: true }).fill("101");
  await expect(
    page.getByText("The other amounts exceed the expense total.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add expense", exact: true }).last(),
  ).toBeDisabled();
  await page.getByLabel("Alice's share (CHF)", { exact: true }).fill("35");
  await page
    .getByRole("checkbox", { name: "Auto for Alice", exact: true })
    .click();
  await expect(
    page.getByLabel("Alice's share (CHF)", { exact: true }),
  ).not.toBeEditable();
  await page.getByLabel("Bob's share (CHF)", { exact: true }).fill("25");
  await expect(
    page.getByLabel("Alice's share (CHF)", { exact: true }),
  ).toHaveValue("75.00");

  const scroll = page.getByTestId("expense-form-scroll");
  const footer = page.getByTestId("expense-form-footer");
  const header = page.getByRole("heading", {
    name: "Add an expense",
    exact: true,
  });
  await scroll.evaluate((e) => {
    e.scrollTop = 0;
  });
  const before = (await footer.boundingBox())!;
  const headBefore = (await header.boundingBox())!;
  await scroll.evaluate((e) => {
    e.scrollTop = e.scrollHeight;
  });
  await expect
    .poll(() => scroll.evaluate((e) => e.scrollTop))
    .toBeGreaterThan(0);
  await expect(
    footer.getByRole("button", { name: "Add expense", exact: true }),
  ).toBeInViewport();
  await expect(header).toBeInViewport();
  expect((await footer.boundingBox())!.y).toBeCloseTo(before.y, 0);
  expect((await header.boundingBox())!.y).toBeCloseTo(headBefore.y, 0);
  expect(
    (await scroll.boundingBox())!.y + (await scroll.boundingBox())!.height,
  ).toBeLessThanOrEqual(before.y + 1);
  await page.screenshot({
    path: `.artifacts/expense-footer-${test.info().project.name}.png`,
  });
});
test("Italian choice persists and exports are wired to space actions", async ({
  page,
}) => {
  await enter(page);
  await page
    .getByRole("button", { name: "Back to spaces", exact: true })
    .click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("checkbox", { name: "Italiano", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Esci", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Impostazioni", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Chiudi", exact: true }).click();
  await page.reload();
  await page
    .getByRole("button", { name: "Apri Alpine weekend", exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", { name: "Spese", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Esporta spese", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Esporta spese", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Data iniziale (GG/MM/AAAA)", { exact: true })
    .fill("01/11/2026");
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: undefined,
    });
  });
  const download = page.waitForEvent("download");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Esporta spese", exact: true })
    .click();
  // WebKit on Linux can replace spaces in the suggested filename.
  expect((await download).suggestedFilename()).toMatch(
    /^Alpine[ _]weekend-2026-11-01\.xlsx$/,
  );
});

test("conversion and space settings submit revision-checked operations", async ({
  page,
  context,
}) => {
  const writes: any[] = [];
  await context.route(`http://localhost:8081/api/groups/${group.id}`, (route) =>
    route.fulfill({
      json: {
        group: { ...group, currency: "EUR" },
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
      },
    }),
  );
  await context.route("http://localhost:8081/api/mutate", (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: group.id } });
  });
  await enter(page);
  await page
    .getByRole("button", { name: "Convert balances", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Convert balances", exact: true }),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: "CHF", exact: true }).click();
  await page.getByLabel("1 CHF = X EUR", { exact: true }).fill("1,1");
  await page
    .getByRole("button", { name: "Review conversion", exact: true })
    .click();
  await expect(
    page.getByText("Alice → Bob: EUR 16.50", { exact: true }),
  ).toBeVisible();
  expect(writes).toHaveLength(0);
  await page
    .getByRole("button", { name: "Confirm conversion", exact: true })
    .click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({
    action: "balances_convert",
    payload: { rates: { CHF: "1,1" }, expected_revision: 1, confirm: true },
  });
  await page
    .getByRole("button", { name: "Space settings", exact: true })
    .click();
  await page.getByLabel("Space name", { exact: true }).fill("New trip");
  await page.getByRole("checkbox", { name: "Plane", exact: true }).click();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({
    action: "group_update",
    payload: { name: "New trip", icon: "plane", expected_revision: 1 },
  });
});

test("settings are separate and drag ordering saves only on finish", async ({
  page,
  context,
}) => {
  let spaces = [
    { ...group, id: group.id, name: "Alpine weekend", favorite: false },
    {
      ...group,
      id: "00000000-0000-4000-8000-000000000005",
      name: "Home",
      favorite: false,
    },
    {
      ...group,
      id: "00000000-0000-4000-8000-000000000006",
      name: "Party",
      favorite: false,
    },
  ];
  const writes: {
    action: string;
    payload: { items: { id: string; favorite: boolean }[] };
  }[] = [];
  await context.route("http://localhost:8081/api/groups", (route) =>
    route.fulfill({ json: spaces }),
  );
  await context.route("http://localhost:8081/api/mutate", async (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (body.action === "space_order")
      spaces = body.payload.items.map((item: { id: string }) =>
        spaces.find((s) => s.id === item.id)!,
      );
    await route.fulfill({ json: { id: group.id } });
  });
  await enter(page);
  await page
    .getByRole("button", { name: "Space settings", exact: true })
    .click();
  await expect(page.getByLabel("Space name", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export backup", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Language", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("button", { name: "Export expenses", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Space settings", exact: true }),
  ).toHaveCount(0);
  await page
    .getByLabel("Start date (DD/MM/YYYY)", { exact: true })
    .fill("2026-11-01");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Export expenses", exact: true })
    .click();
  await expect(
    page.getByText("Use a valid date in DD/MM/YYYY format.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("button", { name: "Back to spaces", exact: true })
    .click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Export backup", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("Language", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit order", exact: true }).click();
  const handle = page.getByLabel("Reorder Alpine weekend", { exact: true });
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    await handle.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      function fire(type: string, dy: number) {
        const touch = new Touch({
          identifier: 1,
          target: el,
          clientX: x,
          clientY: y + dy,
          pageX: x,
          pageY: y + dy,
          screenX: x,
          screenY: y + dy,
        });
        el.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: type === "touchend" ? [] : [touch],
            changedTouches: [touch],
            targetTouches: type === "touchend" ? [] : [touch],
          }),
        );
      }
      fire("touchstart", 0);
      fire("touchmove", 10);
      fire("touchmove", 75);
      fire("touchend", 75);
    });
  } else {
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 75, {
      steps: 12,
    });
    await page.mouse.up();
  }
  const handles = page.locator('[aria-label^="Reorder "]');
  await expect(handles.first()).toHaveAttribute("aria-label", "Reorder Home");
  expect(writes).toHaveLength(0);
  await handle.focus();
  await page.keyboard.press("ArrowDown");
  await expect(handles.last()).toHaveAttribute(
    "aria-label",
    "Reorder Alpine weekend",
  );
  await page.screenshot({
    path: `.artifacts/order-${test.info().project.name}.png`,
  });
  await page.getByRole("button", { name: "Save order", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].payload.items.map((i) => i.id)).toEqual(
    spaces.map((s) => s.id),
  );
  await expect(
    page.getByRole("button", { name: "Save order", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: /^Open / }).first(),
  ).toHaveAttribute("aria-label", "Open Home");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Edit order", exact: true }).click();
  await page.getByLabel("Reorder Home", { exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toHaveLength(1);
  await expect(
    page.getByRole("button", { name: /^Open / }).first(),
  ).toHaveAttribute("aria-label", "Open Home");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Edit order", exact: true }).click();
  spaces = spaces.filter((s) => s.name !== "Home");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByLabel("Reorder Home", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Open Home", exact: true }),
  ).toHaveCount(0);
});

test("compact Auto restores its selected participant and space settings has a sticky footer", async ({
  page,
  context,
}) => {
  await context.route(`http://localhost:8081/api/groups/${group.id}`, (route) =>
    route.fulfill({
      json: {
        group,
        members: [
          { id: alice, display_name: "Alice", active: true, role: "owner" },
          { id: bob, display_name: "Bob", active: true, role: "member" },
        ],
        expenses: [{ ...expense, auto_participant_id: alice }],
        conversions: [],
        self_id: alice,
        instance_id: "test-database",
        complete: true,
        counts: { members: 2, expenses: 1, shares: 2, conversions: 0 },
      },
    }),
  );
  await enter(page);
  await expect(page.getByText("Nov", { exact: true })).toBeVisible();
  await expect(page.getByText("18", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: /Dinner by the lake, 18\/11\/2026/ })
    .click();
  await expect(page.getByText("Alice paid", { exact: true })).toBeVisible();
  await expect(
    page.getByText("18/11/2026 · CHF 30.00", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Auto for Alice", exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Auto for Bob", exact: true }),
  ).not.toBeChecked();
  const input = page.getByLabel("Alice's share (CHF)", { exact: true });
  await expect(input).not.toBeEditable();
  await expect(
    page.getByLabel("Date (DD/MM/YYYY)", { exact: true }),
  ).toHaveValue("18/11/2026");
  const ib = (await input.boundingBox())!,
    ab = (await page
      .getByRole("checkbox", { name: "Auto for Alice", exact: true })
      .boundingBox())!;
  expect(ab.x).toBeGreaterThan(ib.x);
  expect(Math.abs(ab.y + ab.height - ib.y - ib.height)).toBeLessThan(3);
  await page
    .getByRole("checkbox", { name: "Auto for Bob", exact: true })
    .click();
  await expect(input).toBeEditable();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("button", { name: "Space settings", exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", { name: "House", exact: true }),
  ).toBeChecked();
  await expect(page.getByText("Space:", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Restore backup", exact: true }),
  ).toBeVisible();
  const footer = page.getByTestId("space-settings-footer"),
    before = (await footer.boundingBox())!;
  await page
    .getByRole("button", { name: "Delete space for everyone", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Confirm deletion", exact: true }),
  ).toBeVisible();
  await expect(footer).toBeInViewport();
  const after = (await footer.boundingBox())!;
  expect(after.y + after.height).toBeLessThanOrEqual(
    page.viewportSize()!.height,
  );
  expect(before.height).toBe(after.height);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.screenshot({
    path: `.artifacts/space-settings-${test.info().project.name}.png`,
  });
});

test("single-member spaces hide balances and expense forms preserve equal splits", async ({
  page,
  context,
}) => {
  await context.route("http://localhost:8081/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/mutate")
      return route.fulfill({ json: { id: expense.id } });
    if (path === "/api/me")
      return route.fulfill({ json: { id: alice, display_name: "Alice" } });
    if (path === "/api/groups")
      return route.fulfill({
        json: [
          {
            ...group,
            member_count: 1,
            balances: [{ currency: "CHF", amount: "0" }],
          },
        ],
      });
    if (path.endsWith("/revision"))
      return route.fulfill({
        json: { revision: 1, instance_id: "test-database" },
      });
    return route.fulfill({
      json: {
        group,
        members: [
          { id: alice, display_name: "Alice", active: true, role: "owner" },
        ],
        expenses: [
          {
            ...expense,
            split_method: "equal",
            shares: [{ user_id: alice, amount: 3000 }],
          },
        ],
        conversions: [],
        self_id: alice,
        instance_id: "test-database",
        complete: true,
        counts: { members: 1, expenses: 1, shares: 1, conversions: 0 },
      },
    });
  });
  await page.goto("/");
  await page
    .getByLabel("Email address", { exact: true })
    .fill("alice@example.com");
  await page.getByLabel("Password", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Settled up", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await page.getByRole("checkbox", { name: "Members", exact: true }).click();
  await expect(page.getByText("Settled up", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Convert balances", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Expenses", exact: true }).click();
  const row = page.getByRole("button", {
    name: /Dinner by the lake, 18\/11\/2026/,
  });
  await expect(row.getByText("No balance", { exact: true })).toHaveCount(0);
  await expect(row.getByText("CHF 0.00", { exact: true })).toHaveCount(0);
  await expect(row).not.toHaveAttribute("aria-label", /No balance/);
  await expect(
    row.getByText("You paid CHF 30.00", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Dinner by the lake, 18\/11\/2026/ })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Equally", exact: true }),
  ).toBeChecked();
  const request = page.waitForRequest((r) => r.url().endsWith("/api/mutate"));
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  const payload = (await request).postDataJSON().payload;
  expect(payload.split).toBe("equal");
  expect(payload.split_method).toBe("equal");
  expect(payload.payer_id).toBe(alice);
  expect(payload.shares).toEqual([{ user_id: alice, amount: "3000" }]);
});
