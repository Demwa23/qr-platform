import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://qr_app:app_pw@localhost:5432/qr_test",
      MIGRATION_DATABASE_URL: process.env.TEST_MIGRATION_DATABASE_URL ?? "postgres://qr_owner:owner_pw@localhost:5432/qr_test",
      APP_DB_ROLE: process.env.TEST_APP_DB_ROLE ?? "qr_app",
      JWT_SECRET: "test-secret-test-secret-test-secret-0123",
      SCAN_HASH_SALT: "test-scan-salt-0123456789",
      SHORT_URL_BASE: "https://qr.test/r",
      APP_URL: "https://app.qr.test",
      API_PUBLIC_URL: "https://api.qr.test",
      STORAGE_DIR: "/tmp/qr-test-storage",
      STRIPE_SECRET_KEY: "sk_test_dummy_key_for_signature_tests",
      STRIPE_WEBHOOK_SECRET: "whsec_test_secret",
      MPESA_CONSUMER_KEY: "ck",
      MPESA_CONSUMER_SECRET: "cs",
      MPESA_SHORTCODE: "174379",
      MPESA_PASSKEY: "passkey",
      MPESA_CALLBACK_SECRET: "cbsecret123",
      LOG_LEVEL: "silent",
    },
  },
});
