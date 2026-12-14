import { expect, it } from "vitest";
import { dateLabel, parseDisplayDate, timestampLabel } from "../src/lib/money";
it("formats dates consistently and rejects ambiguous or impossible input", () => {
  expect(dateLabel("2026-01-09", "en")).toBe("09/01/2026");
  expect(dateLabel("2026-01-09", "it")).toBe("09/01/2026");
  expect(parseDisplayDate("29/02/2024")).toBe("2024-02-29");
  for (const v of [
    "29/02/2026",
    "31/04/2026",
    "1/02/2026",
    "2026-01-09",
    "09-01-2026",
  ])
    expect(() => parseDisplayDate(v)).toThrow("DD/MM/YYYY");
  expect(timestampLabel("2026-01-09T12:00:00Z", "en")).toMatch(
    /^09\/01\/2026, /,
  );
});
