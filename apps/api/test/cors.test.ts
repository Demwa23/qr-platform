import { describe, expect, it } from "vitest";
import { getApp } from "./helpers.js";

describe("CORS", () => {
  it("allows every method the API uses for configured origins (web and mobile dev builds)", async () => {
    const app = await getApp();
    for (const method of ["PATCH", "DELETE", "PUT"]) {
      const r = await app.inject({
        method: "OPTIONS",
        url: "/api/v1/qr/00000000-0000-0000-0000-000000000000",
        headers: { origin: "http://localhost:5173", "access-control-request-method": method, "access-control-request-headers": "authorization,content-type,x-org-id" },
      });
      expect(r.statusCode).toBe(204);
      expect(r.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
      expect(String(r.headers["access-control-allow-methods"])).toContain(method);
    }
  });

  it("does not grant other origins", async () => {
    const app = await getApp();
    const r = await app.inject({ method: "OPTIONS", url: "/api/v1/qr", headers: { origin: "https://evil.example", "access-control-request-method": "PATCH" } });
    expect(r.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
