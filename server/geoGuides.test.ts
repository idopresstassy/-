import express from "express";
import fs from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveStatic } from "./_core/vite";
import { GUIDE_PAGES } from "./seo";

/**
 * 정적 안내 페이지 5개와 /llms.txt가 SPA index.html fallback에 먹히지 않고
 * 실제 파일 내용으로 서빙되는지 확인합니다. `client/public`을 dist/public처럼
 * 복사한 임시 폴더에 빈 SPA 셸(index.html)을 하나 넣어 serveStatic을 그대로 통과시킵니다.
 */
const PUBLIC_DIR = path.resolve(import.meta.dirname, "..", "client", "public");
const SPA_SHELL = "<!doctype html><html><body>spa-shell-for-tests</body></html>";

const GUIDES = [
  { path: "/guides/memil-flower/", title: "『메밀꽃 필 무렵』 줄거리와 마지막 문장", body: "달이 어지간히 기울어졌다" },
  { path: "/guides/free-classics/", title: "고전 명작 무료로 읽는 곳", body: "명작무료책방" },
  { path: "/guides/bedtime-audiobooks/", title: "잠 잘 때 듣기 좋은 고전 오디오북 10편", body: "뷰어 낭독 듣기" },
  { path: "/guides/author-hub/", title: "한국 근대문학 작가별 허브", body: "김유정" },
  { path: "/guides/catalog/", title: "무료 고전 전체 목차", body: "메밀꽃 필 무렵" },
] as const;

describe("static GEO guide pages and llms.txt", () => {
  let server: Server;
  let baseUrl: string;
  let distPath: string;

  beforeAll(async () => {
    distPath = fs.mkdtempSync(path.join(os.tmpdir(), "korealib-geo-"));
    fs.cpSync(PUBLIC_DIR, distPath, { recursive: true });
    // vite build가 dist/public에 넣는 SPA 셸을 흉내 냅니다.
    fs.writeFileSync(path.join(distPath, "index.html"), SPA_SHELL);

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

  it("keeps the guide list and sitemap entries in sync", () => {
    expect(GUIDES.map(guide => guide.path).sort()).toEqual(
      GUIDE_PAGES.map(guide => guide.path).sort()
    );
  });

  it.each(GUIDES)("serves $path as real static HTML, not the SPA shell", async guide => {
    const response = await fetch(`${baseUrl}${guide.path}`);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).not.toContain("spa-shell-for-tests");
    expect(html).toContain(`<title>${guide.title}`);
    expect(html).toContain("| 명작무료책방</title>");
    expect(html).toContain(guide.body);
    expect(html).toContain(`<link rel="canonical" href="https://korealib.com${guide.path}">`);
    // 한글이 깨지지 않고 UTF-8로 그대로 내려옵니다.
    expect(response.headers.get("content-type")?.toLowerCase()).toMatch(/charset=utf-8/);
  });

  it.each(GUIDES)("has parseable JSON-LD on %s", async guide => {
    const html = fs.readFileSync(
      path.join(PUBLIC_DIR, guide.path.replace(/^\/|\/$/g, ""), "index.html"),
      "utf8"
    );
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      const parsed = JSON.parse(block[1]);
      expect(parsed["@context"]).toBe("https://schema.org");
    }
  });

  it("redirects the slash-less guide path to the canonical trailing-slash URL", async () => {
    const response = await fetch(`${baseUrl}/guides/memil-flower`, { redirect: "manual" });
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/guides/memil-flower/");
  });

  it("serves /llms.txt as text/plain with the file body", async () => {
    const response = await fetch(`${baseUrl}/llms.txt`);
    const text = await response.text();
    const file = fs.readFileSync(path.join(PUBLIC_DIR, "llms.txt"), "utf8");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(text).toBe(file);
    expect(text).toContain("# 명작무료책방 (korealib.com)");
    expect(text).toContain("https://korealib.com/guides/memil-flower/");
    expect(text).not.toContain("spa-shell-for-tests");
  });

  it("still falls back to the SPA shell for app routes and unknown paths", async () => {
    for (const urlPath of ["/", "/read/90001", "/guides/does-not-exist/"]) {
      const response = await fetch(`${baseUrl}${urlPath}`);
      const html = await response.text();
      expect(response.status).toBe(200);
      expect(html).toContain("spa-shell-for-tests");
    }
  });
});
