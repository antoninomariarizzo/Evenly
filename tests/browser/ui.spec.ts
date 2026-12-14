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
test("sign in, view group and balances, open expense form", async ({
  page,
}, info) => {
  await page.goto("/");
  await page
    .getByLabel("Email address", { exact: true })
    .fill("alice@example.com");
  await page.getByLabel("Password", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Spaces", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: `.artifacts/${info.project.name}-groups.png`,
    fullPage: true,
    animations: "disabled",
    scale: "css",
  });
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await expect(
    page.getByText("Dinner by the lake", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("You lent", { exact: true })).toBeVisible();
  await page.screenshot({
    path: `.artifacts/${info.project.name}-group.png`,
    fullPage: true,
    animations: "disabled",
    scale: "css",
  });
  await page
    .getByRole("button", { name: /Dinner by the lake, 18\/11\/2026/ })
    .click();
  await expect(
    page.getByText("Recorded by Alice", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("checkbox", { name: "Members", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Settle up ·/ })).toHaveCount(
    0,
  );
  await expect(
    page.getByText("Is owed · CHF 15.00", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Owes · CHF 15.00", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page
    .getByLabel("What was it for?", { exact: true })
    .fill("Train tickets");
  await page.getByLabel("Total (CHF)", { exact: true }).fill("10.01");
  await expect(
    page.getByText("Alice: CHF 5.01 · Bob: CHF 5.00", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByLabel("Search currencies", { exact: true }).fill("JPY");
  await page.getByRole("checkbox", { name: /JPY ·/ }).click();
  await expect(page.getByLabel("Total (JPY)", { exact: true })).toHaveValue("");
  await page.getByLabel("Total (JPY)", { exact: true }).fill("11");
  await expect(
    page.getByText("Alice: JPY 6 · Bob: JPY 5", { exact: true }),
  ).toBeVisible();
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/apple-touch-icon.png",
  );
  await page.screenshot({
    path: `.artifacts/${info.project.name}-expense.png`,
    fullPage: true,
    animations: "disabled",
    scale: "css",
  });
});
test("shows signup validation and retains invite before authentication", async ({
  page,
}) => {
  await page.goto("/?invite=00000000-0000-4000-8000-000000000005");
  await expect(page.getByText("Welcome to Evenly.")).toBeVisible();
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
});

test("lets an active non-owner open balance conversion", async ({ page }) => {
  await page.route(
    `http://localhost:8081/api/groups/${group.id}`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          group: { ...group, owner_id: bob },
          members: [
            { id: alice, display_name: "Alice", active: true, role: "member" },
            { id: bob, display_name: "Bob", active: true, role: "owner" },
          ],
          expenses: [
            expense,
            {
              ...expense,
              id: "usd-expense",
              currency: "USD",
              payer_id: bob,
              description: "Dollar dinner",
            },
          ],
          conversions: [],
          self_id: alice,
          instance_id: "test-database",
          complete: true,
          counts: { members: 2, expenses: 2, shares: 4, conversions: 0 },
        }),
      });
    },
  );
  await page.goto("/");
  await page
    .getByLabel("Email address", { exact: true })
    .fill("alice@example.com");
  await page.getByLabel("Password", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await expect(page.getByText("You owe", { exact: true })).toBeVisible();
  await expect(page.getByText("You lent", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Members", exact: true }).click();
  await expect(
    page.getByText("Is owed · CHF 15.00", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Owes · USD 15.00", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Convert balances", exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Record this payment", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Convert balances", exact: true })
    .click();
  await expect(page.getByText(/No money is transferred/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Review conversion", exact: true }),
  ).toBeVisible();
});

async function signIn(page: import("@playwright/test").Page) {
  await page
    .getByLabel("Email address", { exact: true })
    .fill("alice@example.com");
  await page.getByLabel("Password", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("keeps the group list minimal and separates app and space settings", async ({
  page,
}, info) => {
  await page.goto("/");
  await signIn(page);
  await expect(
    page.getByText("You are owed CHF 15.00", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create a space", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Previously synchronized on this device"),
  ).toHaveCount(0);
  await expect(page.getByText("GOOD TIMES. CLEAR BALANCES.")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "Create a space", exact: true }),
  ).toBeInViewport();
  await page.screenshot({
    path: `.artifacts/${info.project.name}-compact-groups.png`,
    fullPage: true,
  });
  if (info.project.name === "mobile") {
    await expect(
      page.getByRole("button", { name: "Refresh", exact: true }),
    ).toBeVisible();
    let requests = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/groups")) requests++;
    });
    await page.getByTestId("refresh-scroll").evaluate((el) => {
      const fire = (type: string, y: number) =>
        el.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches:
              type === "touchend"
                ? []
                : [
                    new Touch({
                      identifier: 1,
                      target: el,
                      clientX: 100,
                      clientY: y,
                    }),
                  ],
          }),
        );
      fire("touchstart", 100);
      fire("touchmove", 240);
      fire("touchend", 240);
    });
    await expect.poll(() => requests).toBeGreaterThan(0);
  }
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await expect(
    page.getByText("The shared ledger", { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText(/GROUP SPENDING/)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Space settings", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Export backup", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Restore backup", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Saved history on this device")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Backups & export", exact: true }),
  ).toHaveCount(0);
  // Supported browsers invoke a picker and write the selected JSON, with no download fallback.
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: async (options: { suggestedName: string }) => ({
        createWritable: async () => ({
          write: async (text: string) => {
            sessionStorage.setItem("test-backup", text);
            sessionStorage.setItem("test-filename", options.suggestedName);
          },
          close: async () => {
            sessionStorage.setItem("test-closed", "yes");
          },
        }),
      }),
    });
  });
  await page
    .getByRole("button", { name: "Export backup", exact: true })
    .first()
    .click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("test-closed")))
    .toBe("yes");
  const saved = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("test-backup")!),
  );
  expect(saved.format).toBe("evenly-backup");
  expect(saved.expenses).toHaveLength(1);
  let writes = 0;
  await page.route("http://localhost:8081/api/restore/preview", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        backup_time: saved.synchronized_at,
        backup_revision: 1,
        current_revision: 2,
        older: true,
        confirmation: "reviewed",
        group_id: group.id,
        expenses: { added: 0, removed: 1, changed: 0 },
        conversions: { added: 0, removed: 0, changed: 0 },
      }),
    }),
  );
  await page.route("http://localhost:8081/api/mutate", async (route) => {
    writes++;
    expect(route.request().postDataJSON().payload.confirm).toBe(true);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: group.id }),
    });
  });
  const choose = async (backup: unknown) => {
    const chooser = page.waitForEvent("filechooser");
    await page
      .getByRole("button", { name: "Restore backup", exact: true })
      .click();
    await (
      await chooser
    ).setFiles({
      name: "space.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup)),
    });
  };
  await choose({ ...saved, checksum: "invalid" });
  await expect(
    page.getByText("Backup checksum mismatch", { exact: true }),
  ).toBeVisible();
  expect(writes).toBe(0);
  await choose(saved);
  await expect(
    page.getByText(/Recovering this backup overwrites/),
  ).toBeVisible();
  expect(writes).toBe(0);
  await page
    .getByRole("button", { name: "Cancel recovery", exact: true })
    .click();
  expect(writes).toBe(0);
  // Exercise unsupported-browser fallback without automating a system Save dialog.
  await page.evaluate(() =>
    Object.defineProperty(window, "showSaveFilePicker", {
      value: undefined,
      configurable: true,
    }),
  );
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export backup", exact: true })
    .first()
    .click();
  expect((await download).suggestedFilename()).toMatch(/^evenly-.*\.json$/);
  await choose(saved);
  await page
    .getByRole("button", { name: "Confirm overwrite", exact: true })
    .click();
  await expect.poll(() => writes).toBe(1);
});

test("always offers a way back from a retired group link", async ({ page }) => {
  await page.route("http://localhost:8081/api/groups/retired", (r) =>
    r.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: "Group access is no longer available" }),
    }),
  );
  await page.goto("/?group=retired");
  await signIn(page);
  await expect(
    page.getByRole("button", { name: "Back to spaces", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Back to spaces", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Open Alpine weekend", exact: true }),
  ).toBeVisible();
});

test("filters settled currencies and keeps member controls compact", async ({
  page,
}, info) => {
  await page.route(`http://localhost:8081/api/groups/${group.id}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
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
      }),
    }),
  );
  await page.goto("/");
  await signIn(page);
  await expect(page.getByRole("img")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Open Alpine weekend", exact: true })
    .click();
  await page.getByRole("checkbox", { name: "Members", exact: true }).click();
  await expect(page.getByText(/EUR/)).toHaveCount(0);
  await expect(page.getByText(/CHF 0.00/)).toHaveCount(0);
  await page.getByTestId("refresh-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(
    page.getByRole("button", { name: "Convert balances", exact: true }),
  ).toBeInViewport();
  await page.getByRole("button", { name: "Manage Bob", exact: true }).click();
  const heading = await page
    .getByRole("heading", { name: "Manage member", exact: true })
    .boundingBox();
  const close = await page
    .getByRole("button", { name: "Close", exact: true })
    .boundingBox();
  expect(heading!.y + heading!.height).toBeGreaterThan(close!.y);
  expect(close!.x).toBeGreaterThan(heading!.x);
  await page.waitForTimeout(350); // Let the native modal animation finish for the visual capture.
  await page.screenshot({
    path: `.artifacts/${info.project.name}-manage-member.png`,
    scale: "css",
  });
});

test("creates a space with prioritized and searchable currencies", async ({
  page,
}, info) => {
  await page.goto("/");
  await signIn(page);
  await page
    .getByRole("button", { name: "Create a space", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "New Space", exact: true }),
  ).toBeVisible();
  expect(
    (await page.getByRole("checkbox").allTextContents()).slice(0, 5),
  ).toEqual(["✓  EUR", "CHF", "USD", "GBP", "SGD"]);
  await page.getByLabel("Space name", { exact: true }).fill("Holiday");
  await page
    .getByRole("button", { name: "More currencies", exact: true })
    .click();
  await page.getByLabel("Search currencies", { exact: true }).fill("Swedish");
  await page
    .getByRole("checkbox", { name: "SEK · Swedish Krona", exact: true })
    .click();
  await expect(
    page.getByText("Selected: SEK · Swedish Krona", { exact: true }),
  ).toBeVisible();
  await page.waitForTimeout(350);
  await page.screenshot({
    path: `.artifacts/${info.project.name}-new-space.png`,
    scale: "css",
  });
});
