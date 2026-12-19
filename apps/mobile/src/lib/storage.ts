import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Secure key/value storage: iOS Keychain / Android Keystore via expo-secure-store.
 * The web build (used for development previews) falls back to localStorage.
 */
const web = Platform.OS === "web";
export const storage = {
  get: (k: string): Promise<string | null> => (web ? Promise.resolve(globalThis.localStorage?.getItem(k) ?? null) : SecureStore.getItemAsync(k)),
  set: (k: string, v: string): Promise<void> => (web ? Promise.resolve(globalThis.localStorage?.setItem(k, v)) : SecureStore.setItemAsync(k, v)),
  remove: (k: string): Promise<void> => (web ? Promise.resolve(globalThis.localStorage?.removeItem(k)) : SecureStore.deleteItemAsync(k)),
};
