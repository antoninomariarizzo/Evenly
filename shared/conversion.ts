import {
  currencyLedgers,
  currencies,
  MAX_AMOUNT,
  type Currency,
} from "../src/lib/money";
import type { Snapshot, ConversionAdjustment } from "./model";
// Positive decimal rates, at most 12 fractional digits; half-up at target minor unit.
export function convertAmount(
  amount: bigint,
  from: Currency,
  to: Currency,
  rate: string,
): bigint {
  rate = rate.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,12})?$/.test(rate) || rate.length > 30)
    throw new Error("Enter a positive exchange rate with at most 12 decimals.");
  const [whole, fraction = ""] = rate.split(".");
  const numerator = BigInt(whole + fraction);
  if (numerator <= 0n) throw new Error("Exchange rate must be positive.");
  const n = amount * numerator * 10n ** BigInt(currencies[to]);
  const d = 10n ** BigInt(fraction.length + currencies[from]);
  const result = (n + d / 2n) / d;
  if (result <= 0n || result > MAX_AMOUNT)
    throw new Error("Converted amount is zero or exceeds the supported limit.");
  return result;
}
export function conversionPlan(
  state: Snapshot,
  rates: Partial<Record<Currency, string>>,
  batchId: string,
  date: string,
): ConversionAdjustment[] {
  const codes = Object.keys(rates) as Currency[];
  if (
    !codes.length ||
    codes.includes(state.group.currency) ||
    codes.some((c) => !Object.hasOwn(currencies, c))
  )
    throw new Error(
      "Select outstanding currencies other than the default currency.",
    );
  const ledgers = currencyLedgers(
    state.members.map((m) => m.id),
    state.expenses,
    state.conversions,
    state.group.currency,
  );
  const rows: ConversionAdjustment[] = [];
  for (const from of codes) {
    const ledger = ledgers.find((l) => l.currency === from);
    if (!ledger?.transfers.length)
      throw new Error("This currency has no outstanding balance.");
    for (const transfer of ledger.transfers) {
      const link = `${batchId}-${rows.length}`;
      const amount = BigInt(transfer.amount),
        target = convertAmount(
          amount,
          from,
          state.group.currency,
          rates[from]!,
        );
      const common = {
        group_id: state.group.id,
        created_by: state.self_id,
        date,
        version: 1,
        created_at: new Date().toISOString(),
        conversion_id: link,
        conversion_rate: rates[from]!.trim().replace(",", "."),
        conversion_from: from,
      };
      rows.push(
        {
          ...common,
          id: link + "s",
          sender_id: transfer.sender_id,
          recipient_id: transfer.recipient_id,
          amount: Number(amount),
          currency: from,
        },
        {
          ...common,
          id: link + "t",
          sender_id: transfer.recipient_id,
          recipient_id: transfer.sender_id,
          amount: Number(target),
          currency: state.group.currency,
        },
      );
    }
  }
  return rows;
}
