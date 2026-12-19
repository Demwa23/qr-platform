// Serves the exported web build (npx expo export --platform web) with SPA fallback, for previews and e2e tests.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = process.argv[2] ?? "dist";
const port = Number(process.env.PORT ?? 8081);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".ttf": "font/ttf" };

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  for (const p of [join(root, path), join(root, "index.html")]) {
    try {
      const body = await readFile(p);
      res.writeHead(200, { "Content-Type": types[extname(p)] ?? "application/octet-stream" });
      return res.end(body);
    } catch { /* try next */ }
  }
  res.writeHead(404).end();
}).listen(port, () => console.log(`Serving ${root} on http://localhost:${port}`));
