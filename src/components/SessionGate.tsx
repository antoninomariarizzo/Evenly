import { errorText, t } from "../lib/i18n";
import React, { createContext, useContext, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView } from "react-native";
import {
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signOut,
  type User,
} from "firebase/auth";
import { auth, configured } from "../lib/auth";
import { Auth } from "../screens/Auth";
import { Button, Card, Label, Notice, Title } from "./ui";
const Context = createContext<User | null>(null);
export function useUser() {
  const user = useContext(Context);
  if (!user) throw new Error(t("Session required"));
  return user;
}
export function SessionGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [verified, setVerified] = useState(false);
  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setVerified(!!u?.emailVerified);
        setLoading(false);
      }),
    [],
  );
  if (!configured)
    return (
      <ScrollView contentContainerStyle={{ padding: 28, gap: 20 }}>
        <Title>{t("Evenly")}</Title>
        <Card>
          <Title small>{t("Connect your app")}</Title>
          <Label>
            {t(
              "Configure Firebase Authentication and your Cloudflare Worker URL using .env.example. No server secrets belong in this app.",
            )}
          </Label>
        </Card>
      </ScrollView>
    );
  if (loading)
    return (
      <ActivityIndicator accessibilityLabel={t("Restoring your session")} />
    );
  if (!user)
    return (
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 24 }}
      >
        <Auth />
      </ScrollView>
    );
  if (!verified)
    return (
      <ScrollView contentContainerStyle={{ padding: 24, gap: 20 }}>
        <Title>{t("Verify your email")}</Title>
        <Label>
          {t(
            "Use the verification email, then return here. Pending invitation links remain in the current route.",
          )}
        </Label>
        <Button
          title={t("I verified my email")}
          onPress={() =>
            void reload(user)
              .then(async () => {
                await user.getIdToken(true);
                setVerified(user.emailVerified);
                if (!user.emailVerified)
                  setError(t("Email is not verified yet."));
              })
              .catch((e) => setError(errorText(e)))
          }
        />
        <Button
          secondary
          title={t("Resend verification email")}
          onPress={() =>
            void sendEmailVerification(user).catch((e) =>
              setError(errorText(e)),
            )
          }
        />
        <Button
          secondary
          title={t("Sign out")}
          onPress={() => void signOut(auth)}
        />
        {!!error && <Notice error>{error}</Notice>}
      </ScrollView>
    );
  return <Context.Provider value={user}>{children}</Context.Provider>;
}
