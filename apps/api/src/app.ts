import path from "node:path";
import fs from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import { ZodError } from "zod";
import { QrCapacityError } from "@qr/shared";
import { config } from "./config.js";
import { AppError } from "./errors.js";
import { authenticate } from "./lib/context.js";
import { authRoutes } from "./routes/auth.js";
import { orgRoutes } from "./routes/orgs.js";
import { qrRoutes } from "./routes/qr.js";
import { bulkRoutes } from "./routes/bulk.js";
import { billingRoutes } from "./routes/billing.js";
import { adminRoutes } from "./routes/admin.js";
import { publicRoutes } from "./routes/public.js";
import { productRoutes } from "./routes/products.js";
import { structureRoutes } from "./routes/structure.js";
import { engagementRoutes } from "./routes/engagement.js";
import { adminCommercialRoutes } from "./routes/adminCommercial.js";
import { pollRoutes } from "./routes/polls.js";
import { payPublicRoutes } from "./routes/payPublic.js";
import { shopPaymentRoutes } from "./routes/shopPayments.js";
import { menuPublicRoutes } from "./routes/menuPublic.js";
import { menuRoutes } from "./routes/menus.js";
import { queuePublicRoutes } from "./routes/queuePublic.js";
import { queueRoutes } from "./routes/queue.js";
import { inventoryPublicRoutes } from "./routes/inventoryPublic.js";
import { inventoryRoutes } from "./routes/inventory.js";
import { barcodeRoutes } from "./routes/barcodes.js";
import { ticketPublicRoutes } from "./routes/ticketPublic.js";
import { ticketRoutes } from "./routes/tickets.js";
import { attendancePublicRoutes } from "./routes/attendancePublic.js";
import { attendanceRoutes } from "./routes/attendance.js";
import { verifyPublicRoutes } from "./routes/verifyPublic.js";
import { verifyRoutes } from "./routes/verify.js";
import { loyaltyPublicRoutes } from "./routes/loyaltyPublic.js";
import { loyaltyRoutes } from "./routes/loyalty.js";
import { staffPinRoutes } from "./routes/staffPin.js";
import { reviewPublicRoutes } from "./routes/reviewPublic.js";
import { reviewRoutes } from "./routes/reviews.js";

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.LOG_LEVEL, redact: ["req.headers.authorization", "req.headers.cookie"] },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 2 * 1024 * 1024,
  });

  const origins = config.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposedHeaders: ["Content-Disposition", "X-Style-Warnings"],
  });
  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.BULK_MAX_UPLOAD_BYTES, files: 1, fields: 5 } });
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_MAX,
    timeWindow: "1 minute",
    ...(config.REDIS_URL ? { redis: new (await import("ioredis" as any)).default(config.REDIS_URL) } : {}),
    // In tests every request comes from 127.0.0.1; keep limits but make them per-test-run generous.
    allowList: config.NODE_ENV === "test" ? () => process.env.TEST_RATE_LIMIT !== "1" : undefined,
  });

  app.decorateRequest("authInfo", null);
  app.addHook("onRequest", async (req) => {
    if (req.url.startsWith("/api/")) req.authInfo = await authenticate(req);
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: err.code, message: err.message, details: err.details });
    if (err instanceof ZodError) return reply.code(400).send({ error: "bad_request", message: err.issues[0]?.message ?? "Invalid input", details: err.issues });
    if (err instanceof QrCapacityError) return reply.code(400).send({ error: "bad_request", message: err.message });
    if (err.statusCode === 429) return reply.code(429).send({ error: "rate_limited", message: "Too many requests, slow down and try again shortly." });
    if (err.code === "FST_REQ_FILE_TOO_LARGE") return reply.code(413).send({ error: "too_large", message: "File is too large" });
    if (err.validation || (err.statusCode && err.statusCode < 500)) return reply.code(err.statusCode ?? 400).send({ error: "bad_request", message: err.message });
    if (err.code === "23505") return reply.code(409).send({ error: "conflict", message: "That already exists" });
    if (err.code === "42501") {
      req.log.error({ err }, "row-level security violation");
      return reply.code(403).send({ error: "forbidden", message: "Access denied" });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "internal", message: "Something went wrong. Please try again." });
  });

  await app.register(publicRoutes);
  await app.register(payPublicRoutes);
  await app.register(menuPublicRoutes);
  await app.register(queuePublicRoutes);
  await app.register(inventoryPublicRoutes);
  await app.register(ticketPublicRoutes);
  await app.register(attendancePublicRoutes);
  await app.register(verifyPublicRoutes);
  await app.register(loyaltyPublicRoutes);
  await app.register(reviewPublicRoutes);
  await app.register(
    async (api) => {
      await api.register(authRoutes);
      await api.register(orgRoutes);
      await api.register(qrRoutes);
      await api.register(bulkRoutes);
      await api.register(billingRoutes);
      await api.register(adminRoutes);
      await api.register(productRoutes);
      await api.register(structureRoutes);
      await api.register(engagementRoutes);
      await api.register(adminCommercialRoutes);
      await api.register(pollRoutes);
      await api.register(shopPaymentRoutes);
      await api.register(menuRoutes);
      await api.register(queueRoutes);
      await api.register(inventoryRoutes);
      await api.register(barcodeRoutes);
      await api.register(ticketRoutes);
      await api.register(attendanceRoutes);
      await api.register(verifyRoutes);
      await api.register(loyaltyRoutes);
      await api.register(staffPinRoutes);
      await api.register(reviewRoutes);
    },
    { prefix: "/api/v1" },
  );

  // Search engines: public marketing pages only; app, API, redirects and landing pages stay out of the index.
  const PUBLIC_PAGES = ["/", "/pricing", "/features", "/use-cases", "/contact", "/help", "/privacy", "/terms"];
  app.get("/robots.txt", async (_req, reply) => {
    const lines = ["User-agent: *", ...PUBLIC_PAGES.map((p) => `Allow: ${p === "/" ? "/$" : p}`), "Allow: /assets/", "Allow: /favicon.svg", "Disallow: /", "", `Sitemap: ${config.APP_URL.replace(/\/$/, "")}/sitemap.xml`];
    return reply.type("text/plain").header("Cache-Control", "public, max-age=3600").send(lines.join("\n") + "\n");
  });
  app.get("/sitemap.xml", async (_req, reply) => {
    const base = config.APP_URL.replace(/\/$/, "");
    const urls = PUBLIC_PAGES.map((p) => `  <url><loc>${base}${p === "/" ? "/" : p}</loc><changefreq>${p === "/" || p === "/pricing" ? "weekly" : "monthly"}</changefreq></url>`).join("\n");
    return reply.type("application/xml").header("Cache-Control", "public, max-age=3600").send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  });

  // Optional: serve the built web app from the API process (single-container deploys).
  if (config.SERVE_WEB_DIR && fs.existsSync(config.SERVE_WEB_DIR)) {
    const root = path.resolve(config.SERVE_WEB_DIR);
    await app.register((await import("@fastify/static")).default, { root, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/") && !req.url.startsWith("/r/")) {
        // Public marketing routes have pre-rendered meta tags (dist/<route>/index.html); everything else is the SPA shell.
        const clean = req.url.split("?")[0].replace(/\/+$/, "");
        if (/^\/[a-z0-9-]+$/.test(clean) && fs.existsSync(path.join(root, clean, "index.html"))) return reply.sendFile(`${clean.slice(1)}/index.html`);
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "not_found", message: "Not found" });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "not_found", message: "Not found" }));
  }

  return app;
}
