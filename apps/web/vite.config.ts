import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { SEO } from "./src/lib/seo-meta";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * Writes dist/<route>/index.html for each public marketing route with its own title and meta tags,
 * so crawlers and link previews see the right text without running JavaScript.
 */
function staticMeta(): Plugin {
  let outDir = "dist";
  return {
    name: "qr-nexus-static-meta",
    apply: "build",
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const base = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      for (const [route, m] of Object.entries(SEO)) {
        const head = `<title>${esc(m.title)}</title>\n    <meta name="description" content="${esc(m.description)}" />\n    <meta property="og:type" content="website" />\n    <meta property="og:site_name" content="QR Nexus" />\n    <meta property="og:title" content="${esc(m.title)}" />\n    <meta property="og:description" content="${esc(m.description)}" />\n    <meta name="twitter:card" content="summary" />`;
        const html = base.replace(/\s*<meta name="description"[^>]*>/, "").replace(/<title>[^<]*<\/title>/, head);
        const file = route === "/" ? path.join(outDir, "index.html") : path.join(outDir, route.slice(1), "index.html");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, html);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwind(), staticMeta()],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:4000", "^/r/": "http://localhost:4000", "/sitemap.xml": "http://localhost:4000", "/robots.txt": "http://localhost:4000" },
  },
  // "hidden" source maps: generated for error tracking but not referenced from the served bundles.
  build: { sourcemap: "hidden", chunkSizeWarningLimit: 600 },
});
