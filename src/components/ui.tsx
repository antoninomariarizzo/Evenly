import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { t } from "../lib/i18n";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { brand } from "../brand";
export const colors = {
  ink: "#182B49",
  muted: "#58677E",
  paper: brand.background,
  card: "#FFFFFF",
  line: "#DCE3ED",
  green: brand.color,
  lime: "#C6DCFF",
  red: "#A53E32",
  soft: "#EAF1FC",
};
export function Label({
  children,
  muted = false,
  style,
}: {
  children: React.ReactNode;
  muted?: boolean;
  style?: object;
}) {
  return (
    <Text
      style={[
        {
          color: muted ? colors.muted : colors.ink,
          fontSize: 15,
          lineHeight: 23,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
export function Title({
  children,
  small = false,
}: {
  children: React.ReactNode;
  small?: boolean;
}) {
  return (
    <Text
      accessibilityRole="header"
      style={{
        fontSize: small ? 23 : 36,
        fontWeight: "700",
        letterSpacing: small ? -0.5 : -1.3,
        color: colors.ink,
        lineHeight: small ? 30 : 43,
      }}
    >
      {children}
    </Text>
  );
}
export function Button({
  title,
  onPress,
  secondary = false,
  danger = false,
  disabled = false,
  loading = false,
}: {
  title: string;
  onPress: () => void;
  secondary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  loading?: boolean;
}) {
  const [focus, setFocus] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={onPress}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      style={({ pressed }) => [
        {
          minHeight: 46,
          paddingHorizontal: 18,
          paddingVertical: 11,
          borderRadius: 12,
          backgroundColor: secondary
            ? colors.soft
            : danger
              ? colors.red
              : colors.green,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 2,
          borderColor: focus ? "#1859B7" : "transparent",
          opacity: disabled || loading ? 0.45 : pressed ? 0.75 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={secondary ? colors.green : "white"} />
      ) : (
        <Text
          style={{
            fontWeight: "600",
            fontSize: 14,
            color: secondary ? colors.ink : "white",
          }}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 7 }}>
      <Label style={{ fontWeight: "600", fontSize: 13 }}>{label}</Label>
      <TextInput
        {...props}
        accessibilityLabel={label}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholderTextColor="#7D877F"
        style={[
          {
            minHeight: 49,
            borderWidth: 1,
            borderColor: focused ? colors.green : colors.line,
            borderRadius: 12,
            padding: 13,
            color: colors.ink,
            fontSize: 16,
            backgroundColor: "white",
          },
          props.style,
        ]}
      />
    </View>
  );
}
export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  return (
    <View
      style={[
        {
          backgroundColor: colors.card,
          borderRadius: 20,
          padding: 24,
          borderWidth: 1,
          borderColor: colors.line,
          gap: 16,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Row({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Notice({
  children,
  error = false,
}: {
  children: React.ReactNode;
  error?: boolean;
}) {
  return (
    <View
      accessibilityRole={error ? "alert" : "text"}
      style={{
        padding: 14,
        borderRadius: 12,
        backgroundColor: error ? "#FCECE7" : colors.soft,
      }}
    >
      <Label style={{ fontSize: 14, color: error ? colors.red : colors.ink }}>
        {children}
      </Label>
    </View>
  );
}
export function Choice({
  accessibilityLabel,
  label,
  selected,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={{ checked: selected }}
      aria-checked={selected}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 10,
        borderWidth: focused ? 2 : 1,
        borderColor: selected ? colors.green : colors.line,
        backgroundColor: selected ? colors.soft : "white",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Label style={{ fontSize: 14, fontWeight: selected ? "600" : "400" }}>
        {selected ? "✓  " : ""}
        {label}
      </Label>
    </Pressable>
  );
}
export function Avatar({ name, index = 0 }: { name: string; index?: number }) {
  return (
    <View
      style={{
        width: 40,
        height: 40,
        borderRadius: 14,
        backgroundColor: ["#E3ECCB", "#F6E1CF", "#DCE9ED", "#E9DFF0"][
          index % 4
        ],
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: colors.ink, fontWeight: "700" }}>
        {name
          .split(" ")
          .map((v) => v[0])
          .slice(0, 2)
          .join("")
          .toUpperCase()}
      </Text>
    </View>
  );
}
export function Sheet({
  scroll = true,
  title,
  onClose,
  children,
}: {
  title: string;
  scroll?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{
          flex: 1,
          backgroundColor: "#102D2677",
          justifyContent: "center",
          padding: 16,
        }}
      >
        <View
          accessibilityViewIsModal
          style={{
            maxWidth: 600,
            width: "100%",
            maxHeight: "94%",
            alignSelf: "center",
            backgroundColor: colors.paper,
            borderRadius: 24,
          }}
        >
          <Row
            style={{
              padding: 20,
              justifyContent: "space-between",
              flexWrap: "nowrap",
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Title small>{title}</Title>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Close")}
              onPress={onClose}
              style={{
                width: 44,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <MaterialCommunityIcons
                name="close"
                size={26}
                color={colors.green}
              />
            </Pressable>
          </Row>
          {scroll ? (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 24, paddingTop: 0, gap: 20 }}
            >
              {children}
            </ScrollView>
          ) : (
            children
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export const styles = StyleSheet.create({
  stack: { gap: 20 },
  divider: { height: 1, backgroundColor: colors.line },
  eyebrow: {
    fontSize: 11,
    letterSpacing: 1.8,
    fontWeight: "700",
    color: colors.muted,
  },
  link: { fontSize: 14, color: colors.green, fontWeight: "600" },
});
