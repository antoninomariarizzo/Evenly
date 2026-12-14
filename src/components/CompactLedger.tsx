import { t, getLanguage } from "../lib/i18n";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import React from "react";
import { Pressable, Text, View } from "react-native";
import type { Expense, ConversionAdjustment } from "../lib/types";
import { expensePosition, money, dateLabel } from "../lib/money";
import { colors } from "./ui";

export function IconButton({
  label,
  icon,
  onPress,
  disabled = false,
  primary = false,
}: {
  label: string;
  icon: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: primary ? 58 : 44,
        height: primary ? 58 : 44,
        borderRadius: primary ? 20 : 14,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: primary ? colors.green : "white",
        borderColor: colors.line,
        borderWidth: primary ? 0 : 1,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      {icon === "⚙" || icon === "export" ? (
        <MaterialCommunityIcons
          name={icon === "⚙" ? "cog-outline" : "export-variant"}
          size={icon === "export" ? 25 : 24}
          color={primary ? "white" : colors.green}
        />
      ) : (
        <Text
          style={{
            fontSize: primary ? 32 : 24,
            color: primary ? "white" : colors.green,
          }}
        >
          {icon}
        </Text>
      )}
    </Pressable>
  );
}
export function ExpenseRow({
  value,
  pending = false,
  showBalance = true,
  selfId,
  name,
  onPress,
}: {
  value: Expense | ConversionAdjustment;
  pending?: boolean;
  showBalance?: boolean;
  selfId: string;
  name: (id: string) => string;
  onPress: () => void;
}) {
  const isExpense = "shares" in value;
  const knownSelf = selfId !== "local-read-only";
  const net = isExpense ? expensePosition(value, selfId) : 0n;
  const label = !knownSelf
    ? t("Total")
    : isExpense
      ? net > 0n
        ? t("You lent")
        : net < 0n
          ? t("You owe")
          : t("No balance")
      : t("Currency adjustment");
  const showPosition = !isExpense || showBalance;
  const amount =
    isExpense && knownSelf ? (net < 0n ? -net : net) : BigInt(value.amount);
  const description = isExpense
    ? value.description
    : `${name(value.sender_id)} → ${name(value.recipient_id)}`;
  const date = new Date(`${value.date}T12:00:00`);
  const subtitle = isExpense
    ? value.payer_id === selfId
      ? `${t("You paid")} ${money(BigInt(value.amount), value.currency)}`
      : t("{name} paid {amount}", {
          name: name(value.payer_id),
          amount: money(BigInt(value.amount), value.currency),
        })
    : t("Currency conversion");
  const color =
    isExpense && net < 0n
      ? colors.red
      : net === 0n && isExpense
        ? colors.muted
        : colors.green;
  const pendingLabel = pending ? t("Pending sync") : "";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${description}, ${dateLabel(value.date)}, ${showPosition ? `${label} ${money(amount, value.currency)}` : subtitle}, ${pendingLabel}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 14,
        paddingHorizontal: 12,
        height: 76,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        backgroundColor: pressed ? colors.soft : "white",
      })}
    >
      {isExpense ? (
        <View style={{ width: 32, alignItems: "center" }}>
          <Text style={{ fontSize: 11, color: colors.muted }}>
            {date.toLocaleDateString(getLanguage(), { month: "short" })}
          </Text>
          <Text style={{ fontSize: 21, color: colors.muted }}>
            {date.getDate()}
          </Text>
        </View>
      ) : (
        <Text style={{ width: 66, fontSize: 11, color: colors.muted }}>
          {dateLabel(value.date)}
        </Text>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text
          numberOfLines={1}
          style={{ fontSize: 15, color: colors.ink, fontWeight: "600" }}
        >
          {description}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
          {pendingLabel || subtitle}
        </Text>
      </View>
      {showPosition && (
        <View style={{ alignItems: "flex-end", maxWidth: "42%", gap: 5 }}>
          <Text style={{ fontSize: 11, color }}>{label}</Text>
          <Text style={{ fontSize: 14, fontWeight: "600", color }}>
            {money(amount, value.currency)}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
