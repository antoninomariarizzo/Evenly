import { it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import italian from "../src/lib/italian.json";
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { setItem: vi.fn(async () => {}), getItem: vi.fn(async () => null) },
}));
import { setLanguage, t, localizedError, currencyName } from "../src/lib/i18n";
it("translates every static UI localization key", () => {
  const files = ["src/components", "src/screens"].flatMap((dir) =>
    readdirSync(dir)
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => dir + "/" + f),
  );
  const missing = new Set<string>();
  for (const file of files) {
    const tree = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const visit = (n: ts.Node) => {
      if (
        ts.isCallExpression(n) &&
        n.expression.getText(tree) === "t" &&
        n.arguments[0] &&
        ts.isStringLiteral(n.arguments[0]) &&
        !Object.hasOwn(italian, n.arguments[0].text)
      )
        missing.add(n.arguments[0].text);
      ts.forEachChild(n, visit);
    };
    visit(tree);
  }
  expect([...missing]).toEqual([]);
});
it("changes labels and decimal validation without altering user values", async () => {
  await setLanguage("it");
  expect(t("Total ({currency})", { currency: "CHF" })).toBe("Totale (CHF)");
  expect(localizedError("CHF allows 2 decimal places.")).toBe(
    "CHF consente 2 cifre decimali.",
  );
  expect(currencyName("CHF")).toMatch(/franco/i);
  expect(t("Example expense description")).toBe("Example expense description");
  await setLanguage("en");
  expect(t("Spaces")).toBe("Spaces");
});
