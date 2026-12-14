// Firebase exposes this at runtime under its react-native export condition;
// its top-level browser declarations omit the native-only helper.
import type { Persistence } from "firebase/auth";
import type AsyncStorage from "@react-native-async-storage/async-storage";
declare module "firebase/auth" {
  export function getReactNativePersistence(
    storage: typeof AsyncStorage,
  ): Persistence;
}
