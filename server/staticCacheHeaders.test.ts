import express from "express";
import fs from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isContentHashedAsset, serveStatic } from "./_core/vite";

const IMMUTABLE = "public, max-age=31536000, immutable";

describe("isContentHashedAsset", () => {
  it.each([
    "/assets/index-CLF_FSqO.js",
    "/assets/index-C-dZUrq0.css",
    "/assets/legacy-reader-72e5afce4a0d.css",
  ])("accepts Vite content-hashed asset %s", urlPath => {
    expect(isContentHashedAsset(urlPath)).toBe(true);
  });

  it.each([
    "/",
    "/index.html",
    "/sw.js",
    "/manifest.json",
    "/assets/app.js",
    "/assets/legacy-reader.css",
    "/assets/index-.js",
    "/assets/index-1234567.js",
    "/other/index-CLF_FSqO.js",
  ])("rejects non-hashed path %s", urlPath => {
    expect(isContentHashedAsset(urlPath)).toBe(false);
  });
});

describe("serveStatic cache headers", () => {
  let server: Server;
  let baseUrl: string;
  let distPath: string;

  beforeAll(async () => {
    distPath = fs.mkdtempSync(path.join(os.tmpdir(), "korealib-static-"));
    fs.mkdirSync(path.join(distPath, "assets"), { recursive: true });
    fs.writeFileSync(path.join(distPath, "index.html"), "<html>shell</html>");
    fs.writeFileSync(path.join(distPath, "sw.js"), "// service worker");
    fs.writeFileSync(path.join(distPath, "manifest.json"), "{}");
    fs.writeFileSync(
      path.join(distPath, "assets", "index-CLF_FSqO.js"),
      "export {};"
    );
    fs.writeFileSync(
      path.join(distPath, "assets", "index-C-dZUrq0.css"),
      "body{}"
    );
    fs.writeFileSync(
      path.join(distPath, "assets", "legacy-reader-72e5afce4a0d.css"),
      "body{}"
    );
    fs.writeFileSync(
      path.join(distPath, "assets", "unhashed.js"),
      "export {};"
    );

    const app = express();
    serveStatic(app, distPath);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(distPath, { recursive: true, force: true });
  });

  async function cacheControl(urlPath: string) {
    const response = await fetch(`${baseUrl}${urlPath}`);
    await response.arrayBuffer();
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
    };
  }

  it.each([
    "/assets/index-CLF_FSqO.js",
    "/assets/index-C-dZUrq0.css",
    "/assets/legacy-reader-72e5afce4a0d.css",
  ])("serves content-hashed %s as immutable for one year", async urlPath => {
    const result = await cacheControl(urlPath);
    expect(result.status).toBe(200);
    expect(result.cacheControl).toBe(IMMUTABLE);
  });

  it.each(["/index.html", "/sw.js", "/manifest.json", "/assets/unhashed.js"])(
    "keeps %s revalidating, never immutable",
    async urlPath => {
      const result = await cacheControl(urlPath);
      expect(result.status).toBe(200);
      expect(result.cacheControl).not.toContain("immutable");
      expect(result.cacheControl).not.toContain("31536000");
    }
  );

  it("does not mark SPA fallbacks or missing hashed assets as immutable", async () => {
    for (const urlPath of ["/read/123", "/assets/missing-ABCDEFGH.js"]) {
      const result = await cacheControl(urlPath);
      expect(result.status).toBe(200);
      expect(result.cacheControl).not.toContain("immutable");
      expect(result.cacheControl).not.toContain("31536000");
    }
  });
});
