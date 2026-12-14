import { Pressable, ScrollView, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { SpaceGlyph } from "../components/SpaceGlyph";
import { t, errorText } from "../lib/i18n";
import React, { useState } from "react";
import {
  Button,
  Field,
  Label,
  Notice,
  Row,
  Choice,
  colors,
} from "../components/ui";
import type { Snapshot, SpaceIcon } from "../../shared/model";
import { conversionPlan } from "../../shared/conversion";
import { currencyLedgers, money, today, type Currency } from "../lib/money";
export const spaceIcons: Record<SpaceIcon, string> = {
  house: "House",
  plane: "Plane",
  mountain: "Mountain",
  party: "Party popper",
  people: "People",
};
export function IconPicker({
  value,
  onChange,
}: {
  value: SpaceIcon;
  onChange: (v: SpaceIcon) => void;
}) {
  return (
    <>
      <Label>{t("Space icon")}</Label>
      <Row style={{ flexWrap: "nowrap", gap: 8 }}>
        {(Object.keys(spaceIcons) as SpaceIcon[]).map((icon) => (
          <Pressable
            key={icon}
            accessibilityRole="checkbox"
            accessibilityLabel={t(spaceIcons[icon])}
            accessibilityState={{ checked: value === icon }}
            aria-checked={value === icon}
            onPress={() => onChange(icon)}
            style={{
              flex: 1,
              minWidth: 44,
              height: 52,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 12,
              borderWidth: value === icon ? 2 : 1,
              borderColor: value === icon ? colors.green : colors.line,
              backgroundColor: value === icon ? colors.lime : "white",
            }}
          >
            <SpaceGlyph icon={icon} />
          </Pressable>
        ))}
      </Row>
    </>
  );
}
type Props = {
  snapshot: Snapshot;
  save: (action: string, payload: Record<string, unknown>) => Promise<unknown>;
  onDone: () => void;
};
export function SpaceSettings({
  snapshot,
  save,
  onDone,
  pending,
  onDeleted,
  children,
  disabled,
}: {
  pending: boolean;
  onDeleted: () => void;
  children: React.ReactNode;
  disabled: boolean;
} & Props) {
  const [name, setName] = useState(snapshot.group.name),
    [icon, setIcon] = useState<SpaceIcon>(snapshot.group.icon || "house"),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const owner = snapshot.group.owner_id === snapshot.self_id;
  async function act(remove = false) {
    setBusy(true);
    setError("");
    try {
      if (!name.trim()) throw new Error(t("Give your space a name."));
      await save(remove ? "group_delete" : "group_update", {
        group_id: snapshot.group.id,
        name: name.trim(),
        icon,
        expected_revision: snapshot.group.revision,
        confirm_name: snapshot.group.name,
      });
      if (remove) onDeleted();
      else onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ flexShrink: 1 }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingBottom: 20,
          gap: 20,
        }}
      >
        {owner && (
          <>
            <Field
              label={t("Space name")}
              value={name}
              maxLength={80}
              onChangeText={setName}
            />
            <IconPicker value={icon} onChange={setIcon} />
          </>
        )}
        <View style={{ height: 1, backgroundColor: colors.line }} />
        {children}
        {owner && (
          <View style={{ gap: 14, marginTop: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Delete space for everyone")}
              disabled={busy || pending || disabled}
              onPress={() => setConfirm(true)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 48,
                opacity: busy || pending || disabled ? 0.45 : 1,
              }}
            >
              <MaterialCommunityIcons
                name="trash-can-outline"
                size={26}
                color={colors.red}
              />
              <Label style={{ color: colors.red, flex: 1 }}>
                {t("Delete space for everyone")}
              </Label>
            </Pressable>
            {pending && (
              <Notice>
                {t("Synchronize pending expenses before deleting this space.")}
              </Notice>
            )}
            {confirm && (
              <>
                <Label>{snapshot.group.name}</Label>
                <Notice error>
                  {t(
                    "Delete this shared space for everyone? It will disappear from members’ space lists and cannot receive new expenses. Historical records are retained for administrator recovery. This is not leaving or hiding the space.",
                  )}
                </Notice>
                <Button
                  title={t("Confirm deletion")}
                  danger
                  disabled={busy || pending || disabled}
                  onPress={() => void act(true)}
                />
                <Button
                  title={t("Cancel")}
                  secondary
                  onPress={() => setConfirm(false)}
                />
              </>
            )}
          </View>
        )}
        {!!error && <Notice error>{error}</Notice>}
      </ScrollView>
      {owner && (
        <View
          testID="space-settings-footer"
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.line,
            padding: 20,
          }}
        >
          <Button
            title={t("Save changes")}
            disabled={busy || disabled}
            onPress={() => void act()}
          />
        </View>
      )}
    </View>
  );
}
export function ConvertBalances({ snapshot, save, onDone }: Props) {
  const [rates, setRates] = useState<Partial<Record<Currency, string>>>({}),
    [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const ledgers = currencyLedgers(
    snapshot.members.map((m) => m.id),
    snapshot.expenses,
    snapshot.conversions,
    snapshot.group.currency,
  ).filter((l) => l.currency !== snapshot.group.currency && l.transfers.length);
  const date = today();
  let rows: ReturnType<typeof conversionPlan> = [],
    problem = "";
  try {
    rows = conversionPlan(snapshot, rates, "preview", date);
  } catch (e) {
    problem = errorText(e);
  }
  const name = (id: string) =>
    snapshot.members.find((m) => m.id === id)?.display_name || id;
  return (
    <>
      {!ledgers.length ? (
        <Notice>{t("No foreign-currency balances to convert.")}</Notice>
      ) : (
        <>
          {ledgers.map((l) => (
            <React.Fragment key={l.currency}>
              <Choice
                label={l.currency}
                selected={rates[l.currency] !== undefined}
                onPress={() => {
                  const next = { ...rates };
                  if (next[l.currency] !== undefined) delete next[l.currency];
                  else next[l.currency] = "";
                  setRates(next);
                  setReview(false);
                }}
              />
              {rates[l.currency] !== undefined && (
                <Field
                  label={`1 ${l.currency} = X ${snapshot.group.currency}`}
                  keyboardType="decimal-pad"
                  value={rates[l.currency]}
                  onChangeText={(v) => {
                    setRates({ ...rates, [l.currency]: v });
                    setReview(false);
                  }}
                />
              )}
            </React.Fragment>
          ))}
          {review &&
            rows.map((r) => (
              <Label key={r.id}>
                {name(r.sender_id)} → {name(r.recipient_id)}:{" "}
                {money(BigInt(r.amount), r.currency)}
              </Label>
            ))}
          {!!problem && <Notice>{problem}</Notice>}
          <Button
            title={review ? t("Confirm conversion") : t("Review conversion")}
            disabled={busy || !!problem}
            onPress={() => {
              if (!review) {
                setReview(true);
                return;
              }
              setBusy(true);
              void save("balances_convert", {
                group_id: snapshot.group.id,
                rates,
                date,
                expected_revision: snapshot.group.revision,
                confirm: true,
              })
                .then(onDone)
                .catch((e) => {
                  setError(errorText(e));
                  setReview(false);
                })
                .finally(() => setBusy(false));
            }}
          />
        </>
      )}
      {!!error && <Notice error>{error}</Notice>}
    </>
  );
}
