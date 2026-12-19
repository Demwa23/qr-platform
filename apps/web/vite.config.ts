import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:4000", "^/r/": "http://localhost:4000" },
  },
  // "hidden" source maps: generated for error tracking but not referenced from the served bundles.
  build: { sourcemap: "hidden", chunkSizeWarningLimit: 600 },
});
