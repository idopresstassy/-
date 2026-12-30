/* Read-only UI click smoke against local Vite preview. No production writes. */
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const base = process.env.TEST_BASE_URL || "http://127.0.0.1:4173";
  async function visit(path) {
    await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 30000 });
  }
  async function step(label, action) {
    await action();
    console.log("PASS:", label);
  }
  try {
    await visit("/");
    await step("home and search input render", async () => {
      await page.getByRole("heading", { name: "명작무료책방" }).waitFor();
      await page.getByRole("textbox", { name: "제목 또는 작가명 검색" }).waitFor();
    });
    await step("classic premium hero and library palette render", async () => {
      await page.getByRole("heading", { name: /좋은 책을 읽는 즐거움/ }).waitFor();
      assert.equal(await page.locator(".premium-library").count(), 1);
      const background = await page.locator(".premium-library").evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.equal(background, "rgb(247, 243, 234)");
      const viewportWidth = await page.evaluate(() => document.documentElement.clientWidth);
      const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(pageWidth <= viewportWidth + 2, "mobile horizontal overflow: " + pageWidth + " / " + viewportWidth);
    });
    await step("category button state changes by click", async () => {
      const foreign = page.getByRole("button", { name: "해외", exact: true });
      await foreign.click();
      assert.equal(await foreign.getAttribute("aria-pressed"), "true");
      await page.getByRole("button", { name: "고전", exact: true }).click();
      assert.equal(await foreign.getAttribute("aria-pressed"), "false");
    });
    await step("search and clear buttons work", async () => {
      const input = page.getByRole("textbox", { name: "제목 또는 작가명 검색" });
      await input.fill("메밀꽃");
      await page.getByRole("button", { name: "도서 검색" }).click();
      await page.getByRole("button", { name: "검색어 지우기" }).click();
      assert.equal(await input.inputValue(), "");
    });
    await step("catalog sort selector responds", async () => {
      const sort = page.getByRole("combobox", { name: "도서 정렬" });
      await sort.selectOption("author");
      assert.equal(await sort.inputValue(), "author");
      await sort.selectOption("title");
      assert.equal(await sort.inputValue(), "title");
    });
    await step("full list dialog opens and closes with Escape", async () => {
      await page.getByRole("button", { name: "전체 도서 목록 열기" }).click();
      const dialog = page.getByRole("dialog", { name: "전체 도서 목록" });
      await dialog.waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    });
    await step("donation dialog opens and closes with Escape", async () => {
      await page.getByRole("button", { name: "후원" }).click();
      const dialog = page.getByRole("dialog", { name: "후원 안내" });
      await dialog.waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    });
    await step("bookshelf navigation and return button", async () => {
      await page.getByRole("link", { name: "내 책장" }).click();
      await page.getByRole("heading", { name: "내 책장" }).waitFor();
      assert.equal(await page.locator(".library-bookshelf").count(), 1);
      const headerColor = await page.locator(".bookshelf-header").evaluate((el) => getComputedStyle(el).borderBottomColor);
      assert.ok(headerColor !== "rgba(0, 0, 0, 0)");
      await page.getByRole("heading", { name: "내가 저장한 책" }).waitFor();
      await page.getByRole("button", { name: "도서 목록으로 돌아가기" }).click();
      await page.getByRole("heading", { name: "명작무료책방" }).waitFor();
    });
    await step("login button navigates to free-reading screen", async () => {
      await page.getByRole("button", { name: "로그인 · 가입" }).click();
      await page.getByRole("heading", { name: "책은 누구나, 무료로." }).waitFor();
      await page.getByRole("link", { name: /가입 없이 책 읽기/ }).click();
      await page.getByRole("heading", { name: "명작무료책방" }).waitFor();
    });
    await step("community and creative routes render", async () => {
      await visit("/community");
      await page.getByRole("heading", { name: "독자마당" }).waitFor();
      await visit("/creative");
      await page.locator("body").waitFor();
      assert.ok((await page.locator("body").innerText()).length > 10);
    });
    await step("invalid reader route has a return button", async () => {
      await visit("/read/0");
      await page.getByRole("button", { name: "목록으로 돌아가기" }).waitFor({ timeout: 20000 });
      await page.getByRole("button", { name: "목록으로 돌아가기" }).click();
      await page.getByRole("heading", { name: "명작무료책방" }).waitFor();
    });
    await step("reader retains controls with scoped light/sepia theme", async () => {
      const fixtureContext = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR", serviceWorkers: "block" });
      const fixturePage = await fixtureContext.newPage();
      fixturePage.on("pageerror", (error) => console.error("Reader fixture JS exception:", error.message));
      try {
        await fixturePage.addInitScript(() => localStorage.setItem("book_view_9004", "1"));
        const book = {
          id: 9004, title: "전자책 읽기 테스트", author: "명작무료책방",
          genre: "classic", description: "테스트 도서",
          content: "책장을 펼쳤습니다. 첫 문장을 읽습니다.\n두 번째 문장도 여기에 있습니다.\n세 번째 문장입니다.".repeat(80),
          googleDriveUrl: null, tableOfContents: "첫 문장", studyMaterial: "",
        };
        await fixturePage.route("**/api/trpc/**", async (route) => {
          const req = route.request();
          if (req.method() !== "GET") {
            return route.fulfill({ status: 200, contentType: "application/json", body: '{"result":{"data":{"json":{"success":true}}}}' });
          }
          const url = new URL(req.url());
          const names = url.pathname.split("/api/trpc/")[1]?.split(",") ?? [];
          const result = names.map((name) => ({
            result: { data: { json: name === "books.getById" ? book : null } },
          }));
          await route.fulfill({
            status: 200, contentType: "application/json",
            body: JSON.stringify(url.searchParams.get("batch") === "1" ? result : result[0]),
          });
        });
        await fixturePage.goto(base + "/read/9004", { waitUntil: "domcontentloaded", timeout: 30000 });
        await fixturePage.locator(".reader-shell.reader-premium").waitFor({ timeout: 10000 }).catch(async (error) => {
          console.error("Reader fixture body:", (await fixturePage.locator("body").innerText()).slice(0, 1500));
          console.error("Reader fixture URL:", fixturePage.url());
          throw error;
        });
        await fixturePage.getByRole("button", { name: "뷰어 낭독 듣기" }).waitFor();
        await fixturePage.getByRole("button", { name: "읽기 설정" }).click();
        await fixturePage.getByRole("heading", { name: "읽기 설정" }).waitFor();
        await fixturePage.getByRole("button", { name: /이북 단말기/ }).click();
        await fixturePage.getByRole("button", { name: "읽기 설정 닫기" }).click();
        await fixturePage.locator(".reader-shell.reader-eink").waitFor();
        const pageNumber = fixturePage.locator('[aria-label="현재 페이지"]');
        await fixturePage.getByRole("button", { name: "다음 페이지" }).click();
        await pageNumber.filter({ hasText: /^2 \/ / }).waitFor({ timeout: 5000 });
        await fixturePage.getByRole("button", { name: "이전 페이지" }).click();
        await pageNumber.filter({ hasText: /^1 \/ / }).waitFor({ timeout: 5000 });
        await fixturePage.reload();
        await fixturePage.locator(".reader-shell.reader-eink").waitFor();
        const originalText = book.content;
        book.content = "  ";
        await fixturePage.reload();
        await fixturePage.getByText("표시할 본문이 없습니다.").waitFor({ timeout: 5000 });
        book.content = originalText;
        await fixturePage.getByRole("button", { name: "원문 다시 불러오기" }).click();
        await fixturePage.locator("[data-line-index]").first().waitFor({ timeout: 5000 });
        await fixturePage.getByRole("button", { name: "책 목록으로" }).click();
        await fixturePage.getByRole("heading", { name: "명작무료책방" }).waitFor();
      } finally {
        await fixtureContext.close();
      }
    });
    await step("single-book rows and distinct external audiobook buttons", async () => {
      const fixturePage = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
      const bookRows = [
        { id: 9001, title: "메밀꽃 필 무렵", author: "이효석", genre: "modern",
          description: "달빛 아래 봉평 장터와 메밀밭을 배경으로 펼쳐지는 이야기입니다.",
          coverUrl: null, youtubeUrl: "https://www.youtube.com/watch?v=fixture", webtoonUrl: null, creativeGenre: null },
        { id: 9002, title: "동백꽃", author: "김유정", genre: "modern",
          description: "시골 청춘의 풋풋한 사랑과 해학을 담은 단편입니다.",
          coverUrl: null, youtubeUrl: null, webtoonUrl: null, creativeGenre: null },
        { id: 9003, title: "봄봄", author: "김유정", genre: "modern",
          description: "농촌을 배경으로 하는 유쾌한 이야기입니다.",
          coverUrl: null, youtubeUrl: "https://www.youtube.com/watch?v=fixture", webtoonUrl: "https://koreawebtoon.com/", creativeGenre: null },
      ];
      try {
        await fixturePage.route("**/api/trpc/**", async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const requestUrl = new URL(route.request().url());
          const paths = requestUrl.pathname.split("/api/trpc/")[1]?.split(",") ?? [];
          const items = paths.map((path) => ({ result: { data: { json: path === "books.list" ? bookRows : null } } }));
          const batch = requestUrl.searchParams.get("batch") === "1";
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(batch ? items : items[0]) });
        });
        await fixturePage.goto(base + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
        const cards = fixturePage.locator("article.library-book-card");
        await cards.nth(2).waitFor({ timeout: 15000 });
        assert.equal(await cards.count(), 3);
        const first = await cards.nth(0).boundingBox();
        const second = await cards.nth(1).boundingBox();
        assert.ok(first && second);
        assert.ok(second.y >= first.y + first.height - 2, "books must stack one per row");
        const cover = await cards.first().locator(".library-book-cover").boundingBox();
        const details = await cards.first().locator(".library-book-body").boundingBox();
        assert.ok(cover && details && details.x >= cover.x + cover.width - 2,
          "cover must be left of title and description");
        assert.equal(await cards.first().getByRole("link", { name: /외부 오디오북 열기/ }).count(), 1);
        assert.equal(await cards.nth(1).getByRole("link", { name: /외부 오디오북 열기/ }).count(), 0);
        assert.equal(await cards.first().getByRole("link", { name: "책 읽기", exact: true }).count(), 1);
        for (const [index, expectedLinkCount] of [2, 1, 3].entries()) {
          const card = cards.nth(index);
          const actions = card.locator(".library-book-actions");
          const expectedCount = expectedLinkCount + 1;
          assert.equal(await actions.getAttribute("data-action-count"), String(expectedCount));
          const links = actions.locator("a");
          assert.equal(await links.count(), expectedLinkCount);
          const shelfButton = actions.locator(".library-shelf-button");
          assert.equal(await shelfButton.count(), 1);
          assert.equal(await shelfButton.getAttribute("aria-pressed"), "false");
          assert.equal((await shelfButton.innerText()).trim(), "담기");
          const controls = actions.locator("a, button");
          assert.equal(await controls.count(), expectedCount);
          assert.equal(await controls.first().evaluate((el) => el.tagName), "BUTTON",
            "담기 toggle comes before 책 읽기 in the action strip");
          assert.equal(await controls.nth(1).evaluate((el) => el.classList.contains("library-read-button")), true);
          const cardBounds = await card.boundingBox();
          const barBounds = await actions.boundingBox();
          const coverBounds = await card.locator(".library-book-cover").boundingBox();
          const textBounds = await card.locator(".library-book-body").boundingBox();
          assert.ok(cardBounds && barBounds && coverBounds && textBounds);
          assert.ok(barBounds.y >= Math.max(coverBounds.y + coverBounds.height, textBounds.y + textBounds.height) - 2,
            "action strip must be below the cover and description");
          assert.ok(Math.abs(barBounds.width - cardBounds.width) < 3, "action strip spans the entire card width");
          assert.ok(barBounds.height >= 44, "action strip remains touch accessible");
          for (let j = 0; j < expectedCount; j++) {
            const controlBounds = await controls.nth(j).boundingBox();
            assert.ok(controlBounds);
            assert.ok(Math.abs(controlBounds.width - barBounds.width / expectedCount) < 3,
              "action buttons must share the full width equally");
          }
        }
        const firstShelfButton = cards.first().locator(".library-shelf-button");
        await firstShelfButton.click();
        await fixturePage.waitForFunction(() =>
          document.querySelector("article.library-book-card .library-shelf-button")?.getAttribute("aria-pressed") === "true");
        assert.equal((await firstShelfButton.innerText()).trim(), "담김");
        assert.equal(await firstShelfButton.getAttribute("aria-label"), "메밀꽃 필 무렵 내 책장에서 빼기");
        await fixturePage.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
        await cards.nth(2).waitFor({ timeout: 15000 });
        assert.equal(await cards.first().locator(".library-shelf-button").getAttribute("aria-pressed"), "true",
          "guest bookshelf choice survives reload");
        await fixturePage.getByRole("link", { name: "내 책장" }).click();
        await fixturePage.getByRole("heading", { name: "내 책장" }).waitFor();
        const shelfCard = fixturePage.locator("article.bookshelf-book").filter({ hasText: "메밀꽃 필 무렵" });
        await shelfCard.waitFor({ timeout: 15000 });
        assert.equal(await fixturePage.locator("article.bookshelf-book").count(), 1);
        assert.match(await shelfCard.innerText(), /이 기기 책장/);
        fixturePage.once("dialog", (dialog) => dialog.accept());
        await shelfCard.getByRole("button", { name: "메밀꽃 필 무렵 내 책장에서 삭제" }).click();
        await fixturePage.getByRole("heading", { name: "아직 저장한 책이 없습니다" }).waitFor({ timeout: 10000 });
        await fixturePage.getByRole("button", { name: "도서 목록으로 돌아가기" }).click();
        await fixturePage.getByRole("heading", { name: "명작무료책방" }).waitFor();
        await cards.nth(2).waitFor({ timeout: 15000 });
        assert.equal(await cards.first().locator(".library-shelf-button").getAttribute("aria-pressed"), "false",
          "removing from 내 책장 also clears the card toggle");
        const mainNav = fixturePage.getByRole("navigation", { name: "책방 주요 메뉴" });
        assert.equal(await mainNav.getByRole("link").count(), 5);
        const navLabels = await mainNav.getByRole("link").allInnerTexts();
        assert.deepEqual(navLabels.map((label) => label.trim()),
          ["도서 보기", "내 책장", "독자마당", "무료게임", "쇼핑"], "shopping link replaces free webtoon in main navigation");
        assert.equal(await mainNav.getByRole("link", { name: "무료게임" }).getAttribute("href"), "https://dopa-x.onrender.com/");
        assert.equal(await mainNav.getByRole("link", { name: "무료게임" }).getAttribute("target"), "_blank");
        assert.equal(await mainNav.getByRole("link", { name: "쇼핑" }).getAttribute("href"), "https://soyouhim.com/");
        assert.equal(await mainNav.getByRole("link", { name: "쇼핑" }).getAttribute("target"), "_blank");
        const bodyWidth = await fixturePage.evaluate(() => document.documentElement.scrollWidth);
        const screenWidth = await fixturePage.evaluate(() => document.documentElement.clientWidth);
        assert.ok(bodyWidth <= screenWidth + 2, "mobile overflow in card list: " + bodyWidth + " / " + screenWidth);
      } finally {
        await fixturePage.close();
      }
    });
    await step("large catalog stays collapsed and overseas country/author browsing works", async () => {
      const fixturePage = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
      const rows = [
        ...Array.from({ length: 30 }, (_, i) => ({ id: 3000 + i, title: "독일문학 " + (i + 1), author: "그림 형제", genre: "foreign" })),
        ...Array.from({ length: 22 }, (_, i) => ({ id: 4000 + i, title: "프랑스문학 " + (i + 1), author: "기 드 모파상", genre: "foreign" })),
        ...Array.from({ length: 4 }, (_, i) => ({ id: 5000 + i, title: "뉴질랜드문학 " + (i + 1), author: "캐서린 맨스필드", genre: "foreign" })),
        { id: 6001, title: "한국 현대문학", author: "한국 작가", genre: "modern" },
      ].map(row => ({ ...row, description: "문학 소개", coverUrl: null, youtubeUrl: null, webtoonUrl: null, creativeGenre: null }));
      try {
        await fixturePage.route("**/api/trpc/**", async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const url = new URL(route.request().url());
          const names = url.pathname.split("/api/trpc/")[1]?.split(",") ?? [];
          const results = names.map(name => ({ result: { data: { json: name === "books.list" ? rows : null } } }));
          return route.fulfill({ status: 200, contentType: "application/json",
            body: JSON.stringify(url.searchParams.get("batch") === "1" ? results : results[0]) });
        });
        await fixturePage.goto(base + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
        const cards = fixturePage.locator("article.library-book-card");
        await cards.nth(19).waitFor({ timeout: 15000 });
        assert.equal(await cards.count(), 20);
        assert.match(await cards.first().innerText(), /독일문학 1/);
        await fixturePage.getByRole("button", { name: "다음 도서 목록 보기" }).click();
        assert.match(await cards.first().innerText(), /독일문학 21/);
        assert.equal(await cards.count(), 20);
        await fixturePage.getByRole("combobox", { name: "도서 목록 페이지 선택" }).selectOption("2");
        assert.equal(await cards.count(), 17);
        await fixturePage.getByRole("button", { name: "해외", exact: true }).click();
        await cards.nth(19).waitFor({ timeout: 15000 });
        assert.equal(await cards.count(), 20);
        const country = fixturePage.getByRole("group", { name: "해외문학 국가 선택" });
        await country.getByRole("button", { name: /프랑스/ }).click();
        await cards.first().getByRole("heading", { name: "프랑스문학 1" }).waitFor({ timeout: 15000 });
        assert.equal(await cards.count(), 20);
        await fixturePage.getByRole("button", { name: "다음 도서 목록 보기" }).click();
        await cards.first().getByRole("heading", { name: "프랑스문학 21" }).waitFor();
        assert.equal(await cards.count(), 2);
        await fixturePage.getByRole("combobox", { name: "해외문학 작가 선택" }).selectOption("기 드 모파상");
        await cards.first().getByRole("heading", { name: "프랑스문학 1" }).waitFor();
        assert.equal(await cards.count(), 20);
        await country.getByRole("button", { name: /기타 국가/ }).click();
        await cards.first().getByRole("heading", { name: "뉴질랜드문학 1" }).waitFor();
        assert.equal(await cards.count(), 4);
        await fixturePage.getByRole("button", { name: "전체", exact: true }).click();
        await fixturePage.getByRole("button", { name: "전체 도서 목록 열기" }).click();
        const dialog = fixturePage.getByRole("dialog", { name: "전체 도서 목록" });
        await dialog.waitFor();
        assert.equal(await dialog.locator("a").count(), 36, "full list must start with at most 36 titles");
        const modalScroll = dialog.locator('[data-testid="full-list-scroll"]');
        const scrollToLastBook = async () => modalScroll.evaluate(el => {
          el.scrollTop = el.scrollHeight;
          return el.scrollTop;
        });
        assert.ok((await scrollToLastBook()) > 150, "fixture must scroll deeply into the first page");
        await dialog.getByRole("button", { name: "다음 목록" }).click();
        assert.equal(await dialog.locator("a").count(), 21, "the second modal page holds remaining titles");
        assert.equal(await modalScroll.evaluate(el => el.scrollTop), 0,
          "next modal page must open at its first book");
        assert.ok((await scrollToLastBook()) > 100, "fixture second page should also scroll");
        await dialog.getByRole("button", { name: "이전 목록" }).click();
        assert.equal(await dialog.locator("a").count(), 36);
        assert.equal(await modalScroll.evaluate(el => el.scrollTop), 0,
          "previous modal page must open at its first book");
        await scrollToLastBook();
        await dialog.getByRole("combobox", { name: "전체 목록 페이지 선택" }).selectOption("1");
        assert.equal(await modalScroll.evaluate(el => el.scrollTop), 0,
          "direct page selection must open at the top");
        await scrollToLastBook();
        await dialog.getByRole("textbox", { name: "전체 목록 제목 또는 작가 검색" }).fill("프랑스문학");
        assert.equal(await dialog.locator("a").count(), 22, "modal title search must filter links");
        assert.equal(await modalScroll.evaluate(el => el.scrollTop), 0,
          "searching the full list must also reset the scroll position");
        await fixturePage.keyboard.press("Escape");
        assert.equal(await dialog.count(), 0);
        await fixturePage.getByRole("button", { name: "해외", exact: true }).click();
        await country.getByRole("button", { name: /독일/ }).click();
        const search = fixturePage.getByRole("textbox", { name: "제목 또는 작가명 검색" });
        await search.fill("한국 현대문학");
        await fixturePage.getByRole("button", { name: "도서 검색" }).click();
        assert.equal(await fixturePage.getByRole("button", { name: "해외", exact: true }).getAttribute("aria-pressed"), "false",
          "new searches must not silently remain restricted to a country");
        const screen = await fixturePage.evaluate(() => document.documentElement.clientWidth);
        const pageWidth = await fixturePage.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(pageWidth <= screen + 2, "country filter pagination must not overflow mobile screen");
      } finally {
        await fixturePage.close();
      }
    });
    assert.deepEqual(errors, [], "Uncaught browser errors: " + errors.join(" | "));
    console.log("Read-only UI click smoke passed.");
  } catch (error) {
    console.error("UI smoke failed:", error);
    await page.screenshot({ path: "/tmp/korealib-ui-smoke-failure.png", fullPage: true }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
