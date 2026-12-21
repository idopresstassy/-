/* Read-only audit of the real production site. No logins, uploads, deletes or paid TTS. */
const fs = require("node:fs");
const { chromium } = require("playwright");
const AxeModule = require("@axe-core/playwright");
const AxeBuilder = AxeModule.default || AxeModule;
const origin = "https://korealib.com";
const findings = [];
let overallFailure = false;

function record(label, data) {
  const item = { label, ...data };
  findings.push(item);
  console.log("UX_AUDIT " + JSON.stringify(item));
}
async function protectWrites(page) {
  await page.route("**/api/trpc/**", async route => {
    if (route.request().method() === "GET") return route.continue();
    const body = '{"result":{"data":{"json":{"success":true}}}}';
    return route.fulfill({ status: 200, contentType: "application/json", body });
  });
}
async function axe(page, label) {
  try {
    const out = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    record("a11y:" + label, {
      violations: out.violations.map(v => ({
        rule: v.id, severity: v.impact, count: v.nodes.length,
        samples: v.nodes.slice(0, 6).map(n => ({ target: n.target.slice(0, 3), summary: n.failureSummary?.slice(0, 500), data: n.any?.map(x => x.data).slice(0, 2) })),
      })),
      incompleteCount: out.incomplete.length,
    });
  } catch (error) {
    record("a11y:" + label, { audit_error: String(error).slice(0, 350) });
  }
}
async function goto(page, path, selector) {
  const response = await page.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 65000 });
  if (selector) await page.locator(selector).first().waitFor({ timeout: 45000 });
  return response;
}
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const size of [{ width: 320, height: 700 }, { width: 390, height: 844 }, { width: 768, height: 900 }, { width: 1366, height: 900 }]) {
      const context = await browser.newContext({
        viewport: size, locale: "ko-KR", timezoneId: "Asia/Seoul", serviceWorkers: "block",
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const exceptions = [];
      const failed = [];
      page.on("pageerror", e => exceptions.push(String(e.message).slice(0, 240)));
      page.on("requestfailed", req => {
        if (failed.length < 25) failed.push({ url: req.url().slice(0, 130), error: req.failure()?.errorText });
      });
      await protectWrites(page);
      try {
        const started = Date.now();
        const response = await goto(page, "/", ".library-hero");
        await page.locator(".library-book-card").first().waitFor({ timeout: 45000 });
        await page.waitForTimeout(800);
        const measurement = await page.evaluate(() => {
          const rect = sel => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: Math.round(r.x + window.scrollX), y: Math.round(r.y + window.scrollY),
              w: Math.round(r.width), h: Math.round(r.height) };
          };
          const first = document.querySelector(".library-book-card");
          const link = document.querySelector(".library-book-actions a");
          const desc = document.querySelector(".library-book-description");
          const resources = performance.getEntriesByType("resource").filter(r => r.name.includes(".js"));
          return {
            viewport: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
            articleCount: document.querySelectorAll(".library-book-card").length,
            title: document.title,
            hero: rect(".library-hero"),
            header: rect(".library-header"),
            categories: rect(".library-category-buttons"),
            catalogue: rect("#catalog"),
            firstCard: rect(".library-book-card"),
            firstBookButton: rect(".library-book-actions a"),
            buttonHeight: link ? Math.round(link.getBoundingClientRect().height) : null,
            descriptionFontPx: desc ? getComputedStyle(desc).fontSize : null,
            mainLinkCount: document.querySelectorAll(".library-main-nav a").length,
            unlabelledButtons: [...document.querySelectorAll("button")].filter(el =>
              !el.getAttribute("aria-label") && !el.innerText.trim() && !el.getAttribute("title")).length,
            scriptResources: resources.map(r => ({
              path: new URL(r.name).pathname.split("/").pop(),
              transferKB: Math.round(r.transferSize / 1024),
              durationMs: Math.round(r.duration),
            })).slice(0, 5),
          };
        });
        record("homepage:" + size.width, {
          http: response?.status(), firstCardVisibleAfterMs: Date.now() - started,
          ...measurement, jsExceptions: exceptions, requestsFailed: failed.slice(0, 5),
        });
        await page.screenshot({ path: "/tmp/ux-home-" + size.width + ".png" });
        if (size.width === 390) {
          await axe(page, "homepage_mobile");
          await page.locator(".library-book-card").first().scrollIntoViewIfNeeded();
          await page.screenshot({ path: "/tmp/ux-catalog-390.png" });
          await page.getByRole("button", { name: "해외", exact: true }).click();
          await page.getByRole("textbox", { name: "제목 또는 작가명 검색" }).fill("메밀꽃");
          await page.getByRole("button", { name: "도서 검색" }).click();
          await page.waitForTimeout(1600);
          const foreignSearch = {
            resultLabel: (await page.locator("#catalog [role=status]").first().innerText().catch(() => "")).slice(0, 160),
            emptyText: await page.getByText("검색 결과가 없습니다.").count(),
            genrePressed: await page.getByRole("button", { name: "해외", exact: true }).getAttribute("aria-pressed"),
          };
          await page.getByRole("button", { name: "전체", exact: true }).click();
          await page.waitForTimeout(900);
          record("search_filters", {
            foreignSearch,
            allGenresSearchResult: (await page.locator("#catalog [role=status]").first().innerText().catch(() => "")).slice(0, 170),
            matches: await page.locator(".library-book-card").count(),
          });
          await page.getByRole("button", { name: "검색어 지우기" }).click();
          await page.getByRole("button", { name: "전체 도서 목록 열기" }).click();
          const fullList = page.getByRole("dialog", { name: "전체 도서 목록" });
          await fullList.waitFor();
          const count = await fullList.locator("a").count();
          const h = await fullList.evaluate(el => ({ height: el.getBoundingClientRect().height, innerScrollHeight: el.scrollHeight }));
          await page.keyboard.press("Escape");
          record("all_books_dialog", { bookLinks: count, modal: h, closedOnEscape: await fullList.count() === 0 });
        }
      } catch (error) {
        record("homepage:" + size.width, { failure: String(error).slice(0, 600), jsExceptions: exceptions.slice(0, 5) });
        overallFailure = true;
      }
      await context.close();
    }

    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 }, locale: "ko-KR", timezoneId: "Asia/Seoul", serviceWorkers: "block",
    });
    const page = await ctx.newPage();
    await protectWrites(page);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    for (const route of ["/login", "/bookshelf", "/community", "/creative", "/admin"]) {
      try {
        const response = await goto(page, route, "#root");
        await page.waitForTimeout(1100);
        record("route:" + route, {
          http: response?.status(), current: new URL(page.url()).pathname,
          h1: await page.locator("h1").allInnerTexts(),
          bodyText: (await page.locator("body").innerText()).slice(0, 500),
          horizontalOverflow: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        });
        if (route === "/login" || route === "/bookshelf" || route === "/community") await axe(page, route.slice(1));
        await page.screenshot({ path: "/tmp/ux-" + route.slice(1) + ".png" });
      } catch (error) {
        record("route:" + route, { failure: String(error).slice(0, 400) });
      }
    }
    try {
      const response = await goto(page, "/read/90001", ".reader-shell");
      await page.waitForTimeout(1300);
      record("reader_real_book", {
        http: response?.status(),
        bodySnippet: (await page.locator(".reader-shell").innerText()).slice(0, 650),
        controls: (await page.locator(".reader-toolbar button").evaluateAll(elements =>
          elements.map(el => ({ label: el.getAttribute("aria-label"), h: Math.round(el.getBoundingClientRect().height),
            w: Math.round(el.getBoundingClientRect().width) })))).slice(0, 15),
        overflow: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        bookContentVisible: await page.getByText("메밀꽃 필 무렵").count(),
      });
      await page.screenshot({ path: "/tmp/ux-reader.png" });
      await axe(page, "reader");
      const settings = page.getByRole("button", { name: "읽기 설정" });
      await settings.click();
      await page.getByRole("heading", { name: "읽기 설정" }).waitFor({ timeout: 10000 });
      record("reader_settings", {
        opened: true, labels: (await page.locator("#reader-settings").innerText().catch(() => "")).slice(0, 750),
      });
      await page.waitForTimeout(950); // Wait for the panel entrance animation before judging visual contrast.
      await page.screenshot({ path: "/tmp/ux-reader-settings.png" });
      record("reader_settings_panel", await page.locator("#reader-settings").evaluate(el => ({ opacity: getComputedStyle(el).opacity, background: getComputedStyle(el).backgroundColor, width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height) })));
      await page.getByRole("button", { name: "읽기 설정 닫기" }).click();
      const currentPageText = page.locator('.reader-footer [aria-label="현재 페이지"]');
      try {
        await currentPageText.waitFor({ timeout: 7000 });
        const initial = await currentPageText.innerText();
        await page.getByRole("button", { name: "다음 페이지" }).click();
        await page.waitForTimeout(650);
        const advanced = await currentPageText.innerText();
        await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
        await page.locator(".reader-shell").waitFor({ timeout: 30000 });
        await page.waitForTimeout(2200);
        const resumed = await currentPageText.innerText();
        record("anonymous_reading_resume", { initial, advanced, afterReload: resumed });
      } catch (error) {
        record("anonymous_reading_resume", { audit_error: String(error).slice(0, 300) });
      }
      const badPage = await ctx.newPage();
      await protectWrites(badPage);
      await badPage.route("**/api/trpc/**", async route => {
        if (route.request().method() === "GET" && route.request().url().includes("books.fetchGoogleDriveContent")) {
          return route.fulfill({ status: 503, contentType: "application/json",
            body: '{"error":{"json":{"message":"외부 문서 접근 오류","code":-32603,"data":{"code":"INTERNAL_SERVER_ERROR"}}}}' });
        }
        return route.continue();
      });
      try {
        await goto(badPage, "/read/90001", ".reader-shell");
        await badPage.waitForTimeout(8000);
        const msg = (await badPage.locator(".reader-shell").innerText()).slice(0, 550);
        record("google_drive_failure_simulation", {
          message: msg, hasRetryButton: await badPage.getByRole("button", { name: /다시 불러오기/ }).count(),
          stillLoading: await badPage.getByText("문서를 불러오는 중입니다...").count(),
        });
        await badPage.screenshot({ path: "/tmp/ux-google-drive-error.png" });
      } catch (error) {
        record("google_drive_failure_simulation", { audit_error: String(error).slice(0, 400) });
      } finally { await badPage.close(); }

    } catch (error) {
      record("reader_real_book", { failure: String(error).slice(0, 500) });
    }
    record("client_errors", { errors: errors.slice(0, 15) });
    await ctx.close();
  } finally {
    await browser.close();
  }
  fs.writeFileSync("/tmp/ux-audit-results.json", JSON.stringify(findings, null, 2));
  console.log("UX_AUDIT_COMPLETE " + findings.length);
  if (overallFailure) process.exitCode = 1;
})().catch(error => { console.error("UX_AUDIT_FATAL", error); process.exitCode = 1; });
