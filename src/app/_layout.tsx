import { loadLanguage, useLanguage } from "../lib/i18n";
import React, { useEffect } from "react";
import { Stack } from "expo-router";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { SessionGate } from "../components/SessionGate";
import { colors } from "../components/ui";
import { registerOfflineShell } from "../lib/offlineShell";
export default function Layout() {
  useLanguage();
  useEffect(() => {
    registerOfflineShell();
    void loadLanguage();
  }, []);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }}>
        <StatusBar style="dark" />
        <SessionGate>
          <Stack screenOptions={{ headerShown: false }} />
        </SessionGate>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
