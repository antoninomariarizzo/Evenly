import { t } from "../lib/i18n";
import React, { useEffect, useRef, useState } from "react";
import {
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  type ScrollViewProps,
} from "react-native";
import { colors } from "./ui";
// Native RefreshControl is not implemented by React Native Web. Handle the
// downward gesture only at the top of the web scroller, leaving normal scrolling alone.
export function RefreshScroll({
  onRefresh,
  mobile,
  children,
  ...props
}: ScrollViewProps & { onRefresh: () => Promise<void>; mobile: boolean }) {
  const ref = useRef<React.ElementRef<typeof ScrollView>>(null);
  const [refreshing, setRefreshing] = useState(false),
    [distance, setDistance] = useState(0);
  const locked = useRef(false);
  const action = useRef(onRefresh);
  useEffect(() => {
    action.current = onRefresh;
  }, [onRefresh]);
  async function refresh() {
    if (locked.current) return;
    locked.current = true;
    setRefreshing(true);
    try {
      await action.current();
    } finally {
      locked.current = false;
      setRefreshing(false);
    }
  }
  useEffect(() => {
    if (Platform.OS !== "web" || !mobile) return;
    const el = ref.current?.getScrollableNode() as unknown as
      HTMLElement | undefined;
    if (!el?.addEventListener) return;
    let start: { x: number; y: number } | null = null,
      pull = 0;
    const begin = (e: TouchEvent) => {
      const t = e.touches[0];
      start =
        el.scrollTop <= 0 && e.touches.length === 1
          ? { x: t.clientX, y: t.clientY }
          : null;
      pull = 0;
    };
    const move = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1 || locked.current) return;
      const t = e.touches[0],
        dy = t.clientY - start.y;
      if (
        Math.abs(t.clientX - start.x) > Math.abs(dy) ||
        el.scrollTop > 0 ||
        dy <= 0
      ) {
        start = null;
        pull = 0;
        setDistance(0);
        return;
      }
      if (e.cancelable) e.preventDefault();
      pull = Math.min(dy / 2, 90);
      setDistance(pull);
    };
    const end = () => {
      if (pull >= 55) void refresh();
      start = null;
      pull = 0;
      setDistance(0);
    };
    const cancel = () => {
      start = null;
      pull = 0;
      setDistance(0);
    };
    el.addEventListener("touchstart", begin, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", cancel);
    return () => {
      el.removeEventListener("touchstart", begin);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", cancel);
    };
  }, [mobile]);
  return (
    <ScrollView
      {...props}
      testID="refresh-scroll"
      ref={ref}
      refreshControl={
        Platform.OS !== "web" && mobile ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
          />
        ) : undefined
      }
    >
      {Platform.OS === "web" && mobile && (distance > 0 || refreshing) && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ textAlign: "center", color: colors.green, padding: 12 }}
        >
          {refreshing
            ? t("Refreshing…")
            : distance >= 55
              ? t("Release to refresh")
              : t("Pull to refresh")}
        </Text>
      )}
      {children}
    </ScrollView>
  );
}
