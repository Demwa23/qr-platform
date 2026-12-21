import { describe, it, expect } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { getApp } from "./helpers.js";
import { DbStorage } from "../src/services/storage.js";

describe("database file storage (STORAGE_DRIVER=db)", () => {
  it("stores, reads, checks and removes file bytes in PostgreSQL", async () => {
    await getApp(); // runs migrations
    const dir = `/tmp/qr-test-dbstorage-${Date.now()}`;
    const s = new DbStorage(dir);
    const key = `test/${Date.now()}/photo.png`;
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]);
    expect(await s.exists(key)).toBe(false);
    await s.put(key, data, "image/png");
    expect(await s.exists(key)).toBe(true);
    expect(Buffer.compare(await s.get(key), data)).toBe(0);
    // Nothing was written to disk: the bytes survive a host whose disk is wiped.
    await expect(fs.access(path.join(dir, key))).rejects.toThrow();
    await s.put(key, Buffer.from("v2"), "image/png");
    expect((await s.get(key)).toString()).toBe("v2");
    await s.remove(key);
    expect(await s.exists(key)).toBe(false);
    await expect(s.get(key)).rejects.toThrow();
  });

  it("still reads files written to the local disk before the switch", async () => {
    const dir = `/tmp/qr-test-dbstorage-old-${Date.now()}`;
    await fs.mkdir(path.join(dir, "old"), { recursive: true });
    await fs.writeFile(path.join(dir, "old", "logo.png"), "old-bytes");
    const s = new DbStorage(dir);
    expect(await s.exists("old/logo.png")).toBe(true);
    expect((await s.get("old/logo.png")).toString()).toBe("old-bytes");
  });
});
