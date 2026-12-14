import catalog from "../../shared/currencies.json";
export type Currency = keyof typeof catalog;
export const currencies = Object.fromEntries(
  Object.entries(catalog).map(([code, item]) => [code, item.digits]),
) as Record<Currency, number>;
export const currencyNames = catalog;
const preferred: Currency[] = ["EUR", "CHF", "USD", "GBP", "SGD"];
export const currencyOrder: Currency[] = [
  ...preferred,
  ...(Object.keys(catalog) as Currency[])
    .filter((c) => !preferred.includes(c))
    .sort(),
];
export const MAX_AMOUNT = 1_000_000_000_000n;
export function parseMoney(input: string, currency: Currency): bigint {
  const digits = currencies[currency];
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value))
    throw new Error("Enter an amount using digits and a decimal point.");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > digits)
    throw new Error(`${currency} allows ${digits} decimal places.`);
  const amount =
    BigInt(whole) * 10n ** BigInt(digits) +
    BigInt(fraction.padEnd(digits, "0") || "0");
  if (amount > MAX_AMOUNT)
    throw new Error("This amount exceeds the supported limit.");
  return amount;
}
export function decimal(amount: bigint, currency: Currency): string {
  const digits = currencies[currency];
  const sign = amount < 0n ? "-" : "";
  const text = (amount < 0n ? -amount : amount)
    .toString()
    .padStart(digits + 1, "0");
  return (
    sign + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text)
  );
}
export function money(amount: bigint, currency: Currency): string {
  const [whole, fraction] = decimal(amount, currency).split(".");
  return `${currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fraction === undefined ? "" : `.${fraction}`}`;
}
export type Share = { user_id: string; amount: string | number };
export function equalSplit(total: bigint, participants: string[]): Share[] {
  if (total <= 0n || total > MAX_AMOUNT)
    throw new Error("Enter a positive total within the supported limit.");
  if (
    !participants.length ||
    new Set(participants).size !== participants.length
  )
    throw new Error("Select distinct participants.");
  const sorted = [...participants].sort();
  const count = BigInt(sorted.length);
  return sorted.map((user_id, i) => ({
    user_id,
    amount: (total / count + (BigInt(i) < total % count ? 1n : 0n)).toString(),
  }));
}
export function validateShares(total: bigint, shares: Share[]): void {
  if (total <= 0n || total > MAX_AMOUNT)
    throw new Error("Enter a positive total within the supported limit.");
  if (
    !shares.length ||
    new Set(shares.map((s) => s.user_id)).size !== shares.length
  )
    throw new Error("Select distinct participants.");
  if (shares.some((s) => !/^\d+$/.test(String(s.amount))))
    throw new Error("Shares must be nonnegative minor units.");
  if (shares.reduce((sum, s) => sum + BigInt(s.amount), 0n) !== total)
    throw new Error("Participant shares must add up exactly to the total.");
}
export type BalanceExpense = {
  currency?: Currency;
  payer_id: string;
  amount: string | number;
  shares: Share[];
};
export type BalanceConversionAdjustment = {
  currency?: Currency;
  sender_id: string;
  recipient_id: string;
  amount: string | number;
};
export function balances(
  members: string[],
  expenses: BalanceExpense[],
  conversions: BalanceConversionAdjustment[],
): Record<string, bigint> {
  const codes = new Set([...expenses, ...conversions].map((r) => r.currency));
  if (codes.size > 1)
    throw new Error("Calculate balances separately for each currency.");
  const result = Object.fromEntries(members.map((id) => [id, 0n]));
  const add = (id: string, amount: bigint) => {
    if (!(id in result)) throw new Error("Record contains a nonmember.");
    result[id] += amount;
  };
  for (const e of expenses) {
    validateShares(BigInt(e.amount), e.shares);
    add(e.payer_id, BigInt(e.amount));
    for (const share of e.shares) add(share.user_id, -BigInt(share.amount));
  }
  for (const r of conversions) {
    const amount = BigInt(r.amount);
    if (amount <= 0n || amount > MAX_AMOUNT || r.sender_id === r.recipient_id)
      throw new Error("Invalid conversion adjustment.");
    add(r.sender_id, amount);
    add(r.recipient_id, -amount);
  }
  return result;
}
export function suggestions(
  net: Record<string, bigint>,
): BalanceConversionAdjustment[] {
  if (Object.values(net).reduce((a, b) => a + b, 0n) !== 0n)
    throw new Error("Balances do not sum to zero.");
  const debtors = Object.keys(net)
    .sort()
    .filter((id) => net[id] < 0n)
    .map((id) => ({ id, value: -net[id] }));
  const creditors = Object.keys(net)
    .sort()
    .filter((id) => net[id] > 0n)
    .map((id) => ({ id, value: net[id] }));
  const transfers: BalanceConversionAdjustment[] = [];
  let i = 0,
    j = 0;
  while (i < debtors.length && j < creditors.length) {
    const from = debtors[i],
      to = creditors[j];
    const amount = from.value < to.value ? from.value : to.value;
    // Keep individual suggested records within the backend amount limit.
    const chunk = amount > MAX_AMOUNT ? MAX_AMOUNT : amount;
    transfers.push({
      sender_id: from.id,
      recipient_id: to.id,
      amount: chunk.toString(),
    });
    from.value -= chunk;
    to.value -= chunk;
    if (!from.value) i++;
    if (!to.value) j++;
  }
  return transfers;
}
export function validDate(value: string): string {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new Error("Use a valid date in YYYY-MM-DD format.");
  return value;
}
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const dateLabel = (value: string, locale?: string) => {
  void locale;
  return value.slice(0, 10).split("-").reverse().join("/");
};
export function parseDisplayDate(value: string) {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value))
    throw new Error("Use a valid date in DD/MM/YYYY format.");
  const iso = value.split("/").reverse().join("-");
  try {
    return validDate(iso);
  } catch {
    throw new Error("Use a valid date in DD/MM/YYYY format.");
  }
}
export function timestampLabel(value: string, locale?: string) {
  const d = new Date(value);
  const day = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  return `${day}, ${d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}`;
}

// Each currency is an independent ledger. Never convert or net across currencies.
export function currencyLedgers(
  members: string[],
  expenses: (BalanceExpense & { currency: Currency })[],
  conversions: (BalanceConversionAdjustment & { currency: Currency })[],
  defaultCurrency: Currency,
) {
  const codes = [
    ...new Set([
      defaultCurrency,
      ...expenses.map((e) => e.currency),
      ...conversions.map((r) => r.currency),
    ]),
  ].sort();
  return codes.map((currency) => {
    if (!Object.hasOwn(currencies, currency))
      throw new Error("Unsupported currency");
    const entries = expenses.filter((e) => e.currency === currency);
    const net = balances(
      members,
      entries,
      conversions.filter((r) => r.currency === currency),
    );
    return {
      currency,
      net,
      spending: entries.reduce((sum, e) => sum + BigInt(e.amount), 0n),
      transfers: suggestions(net).map((t) => ({ ...t, currency })),
    };
  });
}

// Net effect of one expense for this participant; unrelated members owe zero.
export function expensePosition(
  expense: BalanceExpense,
  selfId: string,
): bigint {
  const share = expense.shares.find((s) => s.user_id === selfId);
  return (
    (expense.payer_id === selfId ? BigInt(expense.amount) : 0n) -
    BigInt(share?.amount || 0)
  );
}

// The selected remainder is derived in integer minor units, never rounded floats.
export function customSplit(
  total: bigint,
  participants: string[],
  values: Record<string, string>,
  remainder: string,
  currency: Currency,
): Share[] {
  if (!participants.includes(remainder))
    throw new Error("Choose a remainder recipient.");
  const amounts = participants.map((user_id) => ({
    user_id,
    amount:
      user_id === remainder ? 0n : parseMoney(values[user_id] || "0", currency),
  }));
  const left = total - amounts.reduce((sum, s) => sum + s.amount, 0n);
  if (left < 0n) throw new Error("The other amounts exceed the expense total.");
  const shares = amounts.map((s) => ({
    user_id: s.user_id,
    amount: (s.user_id === remainder ? left : s.amount).toString(),
  }));
  validateShares(total, shares);
  return shares;
}
