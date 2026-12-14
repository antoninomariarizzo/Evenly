import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import italian from "./italian.json";
export type Language = "en" | "it";
let language: Language = Intl.DateTimeFormat()
  .resolvedOptions()
  .locale.toLowerCase()
  .startsWith("it")
  ? "it"
  : "en";
const listeners = new Set<() => void>();
export const getLanguage = () => language;
export function useLanguage() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getLanguage,
    () => "en" as Language,
  );
}
export async function setLanguage(next: Language) {
  await AsyncStorage.setItem("evenly:language", next);
  language = next;
  listeners.forEach((fn) => fn());
}
export async function loadLanguage() {
  const saved = await AsyncStorage.getItem("evenly:language");
  if (saved === "it" || saved === "en") {
    language = saved;
    listeners.forEach((fn) => fn());
  }
}
export function t(
  message: string,
  params: Record<string, string | number> = {},
): string {
  const template =
    language === "it"
      ? (italian as Record<string, string>)[message] || message
      : message;
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    params[key] === undefined ? match : String(params[key]),
  );
}

export function currencyName(code: string) {
  try {
    return (
      new Intl.DisplayNames([language], { type: "currency" }).of(code) || code
    );
  } catch {
    return code;
  }
}
export function localizedError(message: string) {
  const precision = /^(\w+) allows (\d+) decimal places\.$/.exec(message);
  if (precision)
    return t("{currency} allows {digits} decimal places.", {
      currency: precision[1],
      digits: precision[2],
    });
  if (language === "en" || Object.values(italian).includes(message))
    return message;
  return (
    (italian as Record<string, string>)[message] ||
    t("Unable to complete the request. Check your connection and try again.")
  );
}

export const errorText = (e: unknown) =>
  e instanceof Error
    ? localizedError(e.message).replace(
        /\bgroups?\b/gi,
        (w) =>
          (w[0] === "G" ? "Space" : "space") +
          (w.toLowerCase().endsWith("s") ? "s" : ""),
      )
    : "Unable to complete the request. Check your connection and try again.";
