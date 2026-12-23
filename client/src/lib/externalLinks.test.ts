import { describe, expect, it } from "vitest";
import { GAME_SITE_URL, SHOPPING_SITE_URL, WEBTOON_SITE_URL } from "./externalLinks";

describe("externalLinks", () => {
  it("opens the current Korea Webtoon destination over HTTPS", () => {
    expect(WEBTOON_SITE_URL).toBe("https://www.koreawebtoon.com/");
  });

  it("opens the free game destination over HTTPS", () => {
    expect(GAME_SITE_URL).toBe("https://dopaplay.onrender.com/");
  });

  it("opens the curated shopping destination over HTTPS", () => {
    expect(SHOPPING_SITE_URL).toBe("https://soyouhim.com/");
  });
});
