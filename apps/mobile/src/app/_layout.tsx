import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiRequestError } from "@qr/shared";
import { SessionProvider } from "../lib/session";

export default function RootLayout() {
  const [qc] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        retry: (n, e) => !(e instanceof ApiRequestError && e.status < 500) && n < 2,
      },
    },
  }));
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={qc}>
        <SessionProvider onOrgChange={() => qc.clear()}>
          <StatusBar style="dark" />
          <Stack screenOptions={{ headerTintColor: "#2563eb", headerTitleStyle: { color: "#0f172a" } }}>
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ title: "Sign in", headerShown: false }} />
            <Stack.Screen name="register" options={{ title: "Create account" }} />
            <Stack.Screen name="forgot" options={{ title: "Reset password" }} />
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="code/[id]" options={{ title: "QR code" }} />
            <Stack.Screen name="billing" options={{ title: "Plan & billing" }} />
            <Stack.Screen name="barcodes" options={{ title: "Barcodes" }} />
          </Stack>
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
