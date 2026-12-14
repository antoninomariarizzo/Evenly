import { describe, expect, it } from "vitest";
import {
  balances,
  expensePosition,
  decimal,
  equalSplit,
  money,
  parseMoney,
  suggestions,
  validateShares,
  validDate,
} from "../src/lib/money";
describe("integer money", () => {
  it("parses without float rounding and formats currencies", () => {
    expect(parseMoney("0.29", "CHF")).toBe(29n);
    expect(parseMoney("123", "JPY")).toBe(123n);
    expect(parseMoney("1.234", "KWD")).toBe(1234n);
    expect(money(-123456n, "EUR")).toBe("EUR -1,234.56");
    expect(decimal(1n, "CHF")).toBe("0.01");
  });
  it.each(["1.001", "-2", "1e3", "NaN", "1,00", "Infinity", "100000000000.00"])(
    "rejects invalid CHF input %s",
    (v) => expect(() => parseMoney(v, "CHF")).toThrow(),
  );
  it("distributes remainders by stable ID without mutating input", () => {
    const ids = ["c", "b", "a"];
    expect(equalSplit(1000n, ids)).toEqual([
      { user_id: "a", amount: "334" },
      { user_id: "b", amount: "333" },
      { user_id: "c", amount: "333" },
    ]);
    expect(ids).toEqual(["c", "b", "a"]);
    expect(equalSplit(1n, ids).map((s) => s.amount)).toEqual(["1", "0", "0"]);
  });
  it("validates custom totals, empty selections, duplicates and negative shares", () => {
    validateShares(101n, [
      { user_id: "a", amount: "70" },
      { user_id: "b", amount: "31" },
    ]);
    for (const shares of [
      [],
      [{ user_id: "a", amount: "99" }],
      [
        { user_id: "a", amount: "50" },
        { user_id: "a", amount: "51" },
      ],
      [
        { user_id: "a", amount: "-1" },
        { user_id: "b", amount: "102" },
      ],
    ])
      expect(() => validateShares(101n, shares)).toThrow();
  });
  it("excludes unselected members and permits a nonparticipating payer", () =>
    expect(
      balances(
        ["a", "b", "c"],
        [{ payer_id: "a", amount: "100", shares: equalSplit(100n, ["b"]) }],
        [],
      ),
    ).toEqual({ a: 100n, b: -100n, c: 0n }));
  it("settles debts and reflects expense changes and conversion adjustments", () => {
    const expense = {
      payer_id: "a",
      amount: "3000",
      shares: equalSplit(3000n, ["a", "b"]),
    };
    const adjustment = { sender_id: "b", recipient_id: "a", amount: "1500" };
    expect(balances(["a", "b"], [expense], [])).toEqual({
      a: 1500n,
      b: -1500n,
    });
    expect(balances(["a", "b"], [expense], [adjustment])).toEqual({
      a: 0n,
      b: 0n,
    });
    expect(balances(["a", "b"], [], [adjustment])).toEqual({
      a: -1500n,
      b: 1500n,
    });
    expect(balances(["a", "b"], [], [])).toEqual({ a: 0n, b: 0n });
  });
  it("suggestions conserve value, are deterministic and settle everyone", () => {
    const net = { c: 900n, a: -500n, b: -700n, d: 300n };
    const transfers = suggestions(net);
    expect(transfers).toEqual(
      suggestions({ d: 300n, b: -700n, a: -500n, c: 900n }),
    );
    for (const t of transfers) {
      net[t.sender_id as keyof typeof net] += BigInt(t.amount);
      net[t.recipient_id as keyof typeof net] -= BigInt(t.amount);
    }
    expect(Object.values(net)).toEqual([0n, 0n, 0n, 0n]);
  });
  it("handles large accumulated balances exactly", () =>
    expect(suggestions({ a: -2000000000001n, b: 2000000000001n })).toHaveLength(
      3,
    ));
  it("validates calendar dates", () => {
    expect(validDate("2024-02-29")).toBe("2024-02-29");
    expect(() => validDate("2025-02-29")).toThrow();
  });
});

it("shows only the user's net share on a compact expense row", () => {
  const e = {
    payer_id: "alice",
    amount: 15500,
    shares: [
      { user_id: "alice", amount: 7750 },
      { user_id: "bob", amount: 7750 },
    ],
  };
  expect(expensePosition(e, "alice")).toBe(7750n);
  expect(expensePosition(e, "bob")).toBe(-7750n);
  expect(expensePosition(e, "charlie")).toBe(0n);
  expect(
    expensePosition(
      { ...e, shares: [{ user_id: "alice", amount: 15500 }] },
      "alice",
    ),
  ).toBe(0n);
});
