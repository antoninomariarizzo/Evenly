import { t, useLanguage, errorText } from "../lib/i18n";
import React, { useRef, useState } from "react";
import { View } from "react-native";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
} from "firebase/auth";
import { brand } from "../brand";
import {
  Button,
  Card,
  Field,
  Label,
  Notice,
  Row,
  Title,
} from "../components/ui";
import { auth } from "../lib/auth";
export function Auth() {
  useLanguage();
  const recovery = false;
  const [mode, setMode] = useState<"login" | "signup" | "reset">("login");
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const lock = useRef(false);
  async function submit() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
        throw new Error(t("Enter a valid email address."));
      if (mode === "reset") {
        await sendPasswordResetEmail(auth, email.trim());
        setMessage(
          t(
            "If this email has an account, a reset link is on its way. Check your inbox.",
          ),
        );
        return;
      }
      if (mode === "signup" && (!name.trim() || password.length < 10))
        throw new Error(
          t("Add your name and a password of at least 10 characters."),
        );
      if (mode === "signup") {
        const { user } = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password,
        );
        await updateProfile(user, { displayName: name.trim() });
        await sendEmailVerification(user);
        setMessage(
          t("Check your email to verify your account, then return to sign in."),
        );
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <View
      style={{
        maxWidth: 460,
        width: "100%",
        alignSelf: "center",
        gap: 24,
        paddingVertical: 24,
      }}
    >
      <View style={{ gap: 10 }}>
        <Title>
          {recovery
            ? t("A fresh start.")
            : mode === "signup"
              ? t("Make room for good times.")
              : mode === "reset"
                ? t("Let’s get you back in.")
                : t("Welcome to ") + brand.name + "."}
        </Title>
        <Label muted>
          {recovery
            ? t("Choose a new password for your account.")
            : brand.tagline + t(" Share expenses without the awkward maths.")}
        </Label>
      </View>
      <Card>
        {!recovery && mode === "signup" && (
          <Field
            label={t("Your name")}
            autoComplete="name"
            maxLength={80}
            value={name}
            onChangeText={setName}
          />
        )}
        {!recovery && (
          <Field
            label={t("Email address")}
            autoComplete="email"
            keyboardType="email-address"
            autoCapitalize="none"
            value={email}
            onChangeText={setEmail}
          />
        )}
        {(recovery || mode !== "reset") && (
          <Field
            label={recovery ? t("New password") : t("Password")}
            secureTextEntry
            autoComplete={
              mode === "signup" || recovery
                ? "new-password"
                : "current-password"
            }
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={() => void submit()}
          />
        )}
        {!!error && <Notice error>{error}</Notice>}
        {!!message && <Notice>{message}</Notice>}
        <Button
          title={
            recovery
              ? t("Save new password")
              : mode === "login"
                ? t("Sign in")
                : mode === "signup"
                  ? t("Create account")
                  : t("Send reset link")
          }
          onPress={() => void submit()}
          loading={busy}
        />
        {!recovery && (
          <Row>
            {mode !== "login" && (
              <Button
                secondary
                title={t("Back to sign in")}
                onPress={() => {
                  setMode("login");
                  setError("");
                  setMessage("");
                }}
              />
            )}
            {mode === "login" && (
              <>
                <Button
                  secondary
                  title={t("Create account")}
                  onPress={() => {
                    setMode("signup");
                    setError("");
                    setMessage("");
                  }}
                />
                <Button
                  secondary
                  title={t("Forgot password?")}
                  onPress={() => {
                    setMode("reset");
                    setError("");
                    setMessage("");
                  }}
                />
              </>
            )}
          </Row>
        )}
      </Card>
      <Label muted style={{ textAlign: "center", fontSize: 12 }}>
        {t("Shared expenses, in one calm place.")}
      </Label>
    </View>
  );
}
