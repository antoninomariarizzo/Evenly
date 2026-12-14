import { t, currencyName, useLanguage, errorText } from "../lib/i18n";
import { IconPicker } from "./SpaceActions";
import type { SpaceIcon } from "../../shared/model";
import React, { useState } from "react";
import { ScrollView, View } from "react-native";
import {
  Button,
  Choice,
  Field,
  Label,
  Notice,
  Row,
  colors,
} from "../components/ui";
import {
  customSplit,
  currencyOrder,
  decimal,
  equalSplit,
  money,
  parseMoney,
  today,
  parseDisplayDate,
  dateLabel,
  validateShares,
  type Currency,
} from "../lib/money";
import type { Expense, Snapshot } from "../lib/types";
type Save = (
  action: string,
  payload: Record<string, unknown>,
) => Promise<unknown>;
function useSubmit(save: () => Promise<unknown>, onDone: () => void) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = React.useRef(false);
  return {
    error,
    busy,
    submit: async () => {
      if (lock.current) return;
      lock.current = true;
      setBusy(true);
      setError("");
      try {
        await save();
        onDone();
      } catch (e) {
        setError(errorText(e));
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
  };
}
export function CreateGroup({
  save,
  onDone,
}: {
  save: Save;
  onDone: () => void;
}) {
  const [icon, setIcon] = useState<SpaceIcon>("house");
  const [name, setName] = useState(""),
    [currency, setCurrency] = useState<Currency>("EUR");
  const state = useSubmit(async () => {
    if (!name.trim()) throw new Error(t("Give your space a name."));
    await save("group_create", { name: name.trim(), currency, icon });
  }, onDone);
  return (
    <>
      <Field
        label={t("Space name")}
        placeholder={t("e.g. Weekend in Copenhagen")}
        maxLength={80}
        value={name}
        onChangeText={setName}
      />
      <CurrencyPicker
        currency={currency}
        locked={false}
        onChange={setCurrency}
      />
      <IconPicker value={icon} onChange={setIcon} />
      {!!state.error && <Notice error>{state.error}</Notice>}
      <Button
        title={t("Create space")}
        onPress={() => void state.submit()}
        loading={state.busy}
      />
    </>
  );
}
export function ExpenseForm({
  snapshot,
  expense,
  userId,
  save,
  onDone,
}: {
  snapshot: Snapshot;
  expense?: Expense;
  userId: string;
  save: Save;
  onDone: () => void;
}) {
  useLanguage();
  const { group } = snapshot;
  const [currency, setCurrency] = useState<Currency>(
    expense?.currency || group.currency,
  );
  const [historical, setHistorical] = useState(false);
  const members = snapshot.members.filter((m) => m.active || historical);
  const [description, setDescription] = useState(expense?.description || ""),
    [amount, setAmount] = useState(
      expense ? decimal(BigInt(expense.amount), currency) : "",
    ),
    [date, setDate] = useState(dateLabel(expense?.date || today())),
    [payer, setPayer] = useState(expense?.payer_id || userId),
    [split, setSplit] = useState<"equal" | "custom">(
      expense?.split_method || (expense ? "custom" : "equal"),
    ),
    [selected, setSelected] = useState(
      expense?.shares.map((s) => s.user_id) || members.map((m) => m.id),
    ),
    [custom, setCustom] = useState<Record<string, string>>(
      Object.fromEntries(
        expense?.shares.map((s) => [
          s.user_id,
          decimal(BigInt(s.amount), currency),
        ]) || [],
      ),
    );
  const [splitChanged, setSplitChanged] = useState(false);
  const [remainderChoice, setRemainder] = useState(
    expense?.auto_participant_id || "",
  );
  const remainder = selected.includes(remainderChoice)
    ? remainderChoice
    : selected[selected.length - 1];
  let splitError = "",
    calculated = "";
  try {
    if (split === "custom") {
      const shares = customSplit(
        parseMoney(amount, currency),
        selected,
        custom,
        remainder,
        currency,
      );
      calculated = decimal(
        BigInt(shares.find((s) => s.user_id === remainder)!.amount),
        currency,
      );
    }
  } catch (e) {
    splitError = errorText(e);
  }
  let preview = t("Select participants and enter a total.");
  try {
    const total = parseMoney(amount, currency);
    const shares =
      split === "equal"
        ? equalSplit(total, selected)
        : customSplit(total, selected, custom, remainder, currency);
    preview =
      split === "equal"
        ? shares
            .map(
              (s) =>
                `${members.find((m) => m.id === s.user_id)?.display_name}: ${money(BigInt(s.amount), currency)}`,
            )
            .join(" · ")
        : t("{assigned} assigned of {total}", {
            assigned: money(
              shares.reduce((sum, s) => sum + BigInt(s.amount), 0n),
              currency,
            ),
            total: money(total, currency),
          });
  } catch {}
  const state = useSubmit(async () => {
    if (!description.trim()) throw new Error(t("Add a description."));
    const total = parseMoney(amount, currency);
    const shares =
      split === "equal"
        ? equalSplit(total, selected)
        : customSplit(total, selected, custom, remainder, currency);
    validateShares(total, shares);
    await save("expense_save", {
      group_id: group.id,
      id: expense?.id,
      version: expense?.version,
      description: description.trim(),
      amount: total.toString(),
      currency: currency,
      date: parseDisplayDate(date),
      payer_id: payer,
      split,
      split_method:
        expense && expense.split_method == null && !splitChanged ? null : split,
      auto_participant_id: split === "custom" ? remainder : null,
      shares,
      historical,
    });
  }, onDone);
  return (
    <View style={{ flexShrink: 1, minHeight: 0 }}>
      <ScrollView
        testID="expense-form-scroll"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingBottom: 20,
          gap: 20,
        }}
      >
        {expense && snapshot.group.owner_id === userId && (
          <Choice
            label={t("Include inactive historical participants")}
            selected={historical}
            onPress={() => setHistorical(!historical)}
          />
        )}
        <Field
          label={t("What was it for?")}
          placeholder={t("Dinner, groceries, train tickets…")}
          value={description}
          maxLength={160}
          onChangeText={setDescription}
        />
        <CurrencyPicker
          currency={currency}
          locked={!!expense}
          compact
          onChange={(c) => {
            setCurrency(c);
            setAmount("");
            setCustom({});
          }}
        />
        <Row>
          <View style={{ flex: 1, minWidth: 160 }}>
            <Field
              label={t("Total ({currency})", { currency })}
              keyboardType="decimal-pad"
              placeholder="0.00"
              value={amount}
              onChangeText={setAmount}
            />
          </View>
          <View style={{ flex: 1, minWidth: 160 }}>
            <Field
              label={t("Date (DD/MM/YYYY)")}
              value={date}
              onChangeText={setDate}
            />
          </View>
        </Row>
        <Label>{t("Paid by")}</Label>
        <Row>
          {members.map((m) => (
            <Choice
              key={m.id}
              label={m.display_name}
              selected={payer === m.id}
              onPress={() => setPayer(m.id)}
            />
          ))}
        </Row>
        <View style={{ gap: 12 }}>
          <Label>{t("Split method")}</Label>
          {expense && expense.split_method == null && !splitChanged && (
            <Notice>
              {t(
                "The original split method was not recorded. The original shares are preserved as custom amounts until you choose a method.",
              )}
            </Notice>
          )}
          <Row>
            <Choice
              label={t("Equally")}
              selected={split === "equal"}
              onPress={() => {
                setSplit("equal");
                setSplitChanged(true);
              }}
            />
            <Choice
              label={t("Custom amounts")}
              selected={split === "custom"}
              onPress={() => {
                setSplit("custom");
                setSplitChanged(true);
              }}
            />
          </Row>
        </View>
        <View style={{ gap: 12 }}>
          <Label>{t("Who’s included?")}</Label>
          {members.map((m) => (
            <View key={m.id} style={{ gap: 8 }}>
              <Choice
                label={m.display_name}
                selected={selected.includes(m.id)}
                onPress={() =>
                  setSelected(
                    selected.includes(m.id)
                      ? selected.filter((id) => id !== m.id)
                      : [...selected, m.id],
                  )
                }
              />
              {split === "custom" && selected.includes(m.id) && (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "flex-end",
                    gap: 8,
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Field
                      label={t("{name}'s share ({currency})", {
                        name: m.display_name,
                        currency,
                      })}
                      keyboardType="decimal-pad"
                      value={
                        m.id === remainder ? calculated : custom[m.id] || ""
                      }
                      editable={m.id !== remainder}
                      placeholder="0.00"
                      onChangeText={(v) => setCustom({ ...custom, [m.id]: v })}
                    />
                  </View>
                  <Choice
                    label={t("Auto")}
                    accessibilityLabel={t("Auto for {name}", {
                      name: m.display_name,
                    })}
                    selected={m.id === remainder}
                    onPress={() => {
                      if (remainder && calculated)
                        setCustom({ ...custom, [remainder]: calculated });
                      setRemainder(m.id);
                    }}
                  />
                </View>
              )}
            </View>
          ))}
          {!splitError && <Notice>{preview}</Notice>}
        </View>
      </ScrollView>
      <View
        testID="expense-form-footer"
        style={{
          borderTopWidth: 1,
          borderTopColor: colors.line,
          padding: 20,
          gap: 12,
          flexShrink: 0,
        }}
      >
        {!!(state.error || splitError) && (
          <Notice error>{state.error || splitError}</Notice>
        )}
        <Button
          title={expense ? t("Save changes") : t("Add expense")}
          disabled={!!splitError}
          loading={state.busy}
          onPress={() => void state.submit()}
        />
      </View>
    </View>
  );
}
export function ProfileForm({
  name,
  email,
  save,
  onDone,
}: {
  name: string;
  email: string;
  save: Save;
  onDone: () => void;
}) {
  const [value, setValue] = useState(name);
  const state = useSubmit(async () => {
    if (!value.trim()) throw new Error(t("Enter your display name."));
    await save("profile_update", { display_name: value.trim() });
  }, onDone);
  return (
    <>
      <Field
        label={t("Display name")}
        value={value}
        maxLength={80}
        onChangeText={setValue}
      />
      <Label muted>{email}</Label>
      {!!state.error && <Notice error>{state.error}</Notice>}
      <Button
        title={t("Save profile")}
        loading={state.busy}
        onPress={() => void state.submit()}
      />
    </>
  );
}

function CurrencyPicker({
  currency,
  locked,
  compact = false,
  onChange,
}: {
  currency: Currency;
  locked: boolean;
  compact?: boolean;
  onChange: (currency: Currency) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const options = currencyOrder.filter(
    (c) =>
      !query ||
      `${c} ${currencyName(c)}`.toLowerCase().includes(query.toLowerCase()),
  );
  if (locked) return null;
  return (
    <>
      <Label>{t("Currency")}</Label>
      {
        <>
          <Row>
            {currencyOrder.slice(0, compact ? 2 : 5).map((c) => (
              <Choice
                key={c}
                label={c}
                selected={c === currency}
                onPress={() => {
                  if (c !== currency) onChange(c);
                }}
              />
            ))}
            {compact && (
              <Button
                title={t("More")}
                secondary
                onPress={() => setExpanded(!expanded)}
              />
            )}
          </Row>
          {!currencyOrder.slice(0, compact ? 2 : 5).includes(currency) && (
            <Label>
              {t("Selected:")} {currency} · {currencyName(currency)}
            </Label>
          )}
          {!compact && (
            <Button
              title={expanded ? t("Fewer currencies") : t("More currencies")}
              secondary
              onPress={() => setExpanded(!expanded)}
            />
          )}
          {expanded && (
            <>
              <Field
                label={t("Search currencies")}
                placeholder={t("Currency code or name")}
                value={query}
                onChangeText={setQuery}
              />
              <View style={{ maxHeight: 240 }}>
                <ScrollView
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ gap: 6 }}
                >
                  {options.map((c) => (
                    <Choice
                      key={c}
                      label={`${c} · ${currencyName(c)}`}
                      selected={c === currency}
                      onPress={() => {
                        if (c !== currency) onChange(c);
                        setExpanded(false);
                        setQuery("");
                      }}
                    />
                  ))}
                </ScrollView>
              </View>
              {!options.length && (
                <Label muted>{t("No matching supported currency.")}</Label>
              )}
            </>
          )}
        </>
      }
    </>
  );
}
