import { initializeApp, getApps } from "firebase/app";
import {
  initializeAuth,
  getReactNativePersistence,
  getAuth,
} from "firebase/auth";
import AsyncStorage from "@react-native-async-storage/async-storage";
export const configured =
  !!process.env.EXPO_PUBLIC_FIREBASE_API_KEY &&
  !!process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
const app =
  getApps()[0] ||
  initializeApp({
    apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || "unconfigured",
    authDomain:
      process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ||
      "unconfigured.firebaseapp.com",
    projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || "unconfigured",
    appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || "unconfigured",
  });
export const auth = (() => {
  try {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch {
    return getAuth(app);
  }
})();
