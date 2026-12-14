import type { ExpoConfig } from "expo/config";
import brand from "./src/brand.json";
const config: ExpoConfig = {
  name: brand.name,
  slug: brand.slug,
  version: "1.0.0",
  scheme: brand.scheme,
  icon: "./assets/icon.png",
  plugins: ["expo-router", "expo-sqlite", "expo-sharing"],
  orientation: "portrait",
  userInterfaceStyle: "light",
  backgroundColor: brand.background,
  platforms: ["web", "android"],
  android: {
    package: "com.evenly.app",
    icon: "./assets/icon.png",
    adaptiveIcon: {
      foregroundImage: "./assets/android-icon-foreground.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
      backgroundColor: brand.color,
    },
  },
  web: {
    favicon: "./assets/favicon.png",
    bundler: "metro",
    output: "single",
    name: brand.name,
    shortName: brand.name,
    themeColor: brand.color,
  },
};
export default config;
