import React, { useMemo, useState } from "react";
import {
  PanResponder,
  Platform,
  ScrollView,
  View,
  type ViewStyle,
} from "react-native";
import type { GroupSummary } from "../lib/types";
import { t, errorText } from "../lib/i18n";
import { Button, Label, Notice, Row, colors } from "./ui";
import { SpaceGlyph } from "./SpaceGlyph";
const HEIGHT = 72;
type Item = { id: string };
export function SpaceOrder({
  groups,
  save,
  onCancel,
}: {
  groups: GroupSummary[];
  save: (items: Item[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [items, setItems] = useState(() => groups.map((g) => ({ ...g })));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  function move(id: string, delta: number) {
    setItems((current) => {
      const from = current.findIndex((g) => g.id === id);
      const positions = current.map((g, i) => ({ g, i })).map(({ i }) => i);
      const to =
        positions[
          Math.max(
            0,
            Math.min(positions.length - 1, positions.indexOf(from) + delta),
          )
        ];
      const next = [...current];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  }
  return (
    <View style={{ gap: 12 }}>
      <Label>{t("Edit order")}</Label>
      <Notice>
        {t(
          "Drag the six-dot handles to reorder. Use arrow keys on a handle to move it.",
        )}
      </Notice>
      <ScrollView style={{ maxHeight: 432 }} nestedScrollEnabled>
        {items.map((item) => {
          // Keep the draft readable if a refresh removes a space. The server
          // still checks current membership before accepting the order.
          const group = groups.find((g) => g.id === item.id) || item;
          return (
            <OrderRow
              key={item.id}
              name={group.name}
              icon={group.icon}
              disabled={busy}
              move={(delta) => move(item.id, delta)}
            />
          );
        })}
      </ScrollView>
      {error && <Notice error>{error}</Notice>}
      <Row>
        <Button
          title={t("Save order")}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            setError("");
            void save(items.map(({ id }) => ({ id })))
              .catch((e) => setError(errorText(e)))
              .finally(() => setBusy(false));
          }}
        />
        <Button
          secondary
          title={t("Cancel")}
          disabled={busy}
          onPress={onCancel}
        />
      </Row>
    </View>
  );
}
function OrderRow({
  name,
  icon,
  disabled,
  move,
}: {
  name: string;
  icon: GroupSummary["icon"];
  disabled: boolean;
  move: (delta: number) => void;
}) {
  const [dy, setDy] = useState(0),
    [dragging, setDragging] = useState(false);
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onMoveShouldSetPanResponder: () => !disabled,
        onPanResponderGrant: () => setDragging(true),
        onPanResponderMove: (_, gesture) => setDy(gesture.dy),
        onPanResponderRelease: (_, gesture) => {
          move(Math.round(gesture.dy / HEIGHT));
          setDy(0);
          setDragging(false);
        },
        onPanResponderTerminate: () => {
          setDy(0);
          setDragging(false);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [move, disabled],
  );
  return (
    <View
      style={{
        height: HEIGHT,
        zIndex: dragging ? 10 : 0,
        transform: [{ translateY: dy }],
        flexDirection: "row",
        gap: 12,
        alignItems: "center",
        paddingHorizontal: 12,
        backgroundColor: dragging ? colors.soft : "white",
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: 12,
      }}
    >
      <View
        {...responder.panHandlers}
        {...(Platform.OS === "web"
          ? {
              onKeyDown: (e: {
                nativeEvent: { key: string };
                preventDefault: () => void;
              }) => {
                if (
                  !disabled &&
                  (e.nativeEvent.key === "ArrowUp" ||
                    e.nativeEvent.key === "ArrowDown")
                ) {
                  e.preventDefault();
                  move(e.nativeEvent.key === "ArrowUp" ? -1 : 1);
                }
              },
            }
          : {})}
        accessible
        focusable
        accessibilityRole="adjustable"
        accessibilityLabel={t("Reorder {name}", { name })}
        accessibilityHint={t("Move this space up or down.")}
        accessibilityActions={[
          { name: "increment", label: t("Move down") },
          { name: "decrement", label: t("Move up") },
        ]}
        onAccessibilityAction={(e) => {
          if (!disabled)
            move(e.nativeEvent.actionName === "increment" ? 1 : -1);
        }}
        style={
          {
            width: 44,
            height: 48,
            justifyContent: "center",
            alignItems: "center",
            ...(Platform.OS === "web"
              ? { touchAction: "none", cursor: "grab" }
              : {}),
          } as ViewStyle
        }
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ width: 14, flexDirection: "row", flexWrap: "wrap", gap: 4 }}
        >
          {[0, 1, 2, 3, 4, 5].map((dot) => (
            <View
              key={dot}
              style={{
                width: 5,
                height: 5,
                borderRadius: 3,
                backgroundColor: colors.green,
              }}
            />
          ))}
        </View>
      </View>
      <SpaceGlyph icon={icon} />
      <View style={{ flex: 1 }}>
        <Label>{name}</Label>
      </View>
    </View>
  );
}
