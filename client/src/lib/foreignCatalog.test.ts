import { describe, expect, it } from "vitest";
import { CATALOG_PAGE_SIZE, FOREIGN_REGIONS, FULL_LIST_PAGE_SIZE, getForeignRegion, isForeignRegion, sliceCatalogPage } from "./foreignCatalog";

describe("overseas literature: country / author filters", () => {
  it("matches recorded catalog authors to the correct region", () => {
    expect(getForeignRegion("그림 형제")).toBe("germany");
    expect(getForeignRegion("기 드 모파상")).toBe("france");
    expect(getForeignRegion("안톤 체호프")).toBe("russia");
    expect(getForeignRegion("알렉산드르 푸시킨")).toBe("russia");
    expect(getForeignRegion("오 헨리")).toBe("usa");
    expect(getForeignRegion("아서 코난 도일")).toBe("britain");
    expect(getForeignRegion("한스 크리스티안 안데르센")).toBe("denmark");
    expect(getForeignRegion("캐서린 맨스필드")).toBe("other");
    expect(getForeignRegion("이사 글렌")).toBe("other");
  });
  it("does not drop unregistered authors or mistake country chips", () => {
    expect(getForeignRegion("새로 등록된 작가")).toBe("other");
    expect(isForeignRegion("denmark")).toBe(true);
    expect(isForeignRegion("nonexistent")).toBe(false);
    expect(FOREIGN_REGIONS.map(x => x.value)).toContain("other");
  });
});

describe("collapsed list / next book page", () => {
  const books = Array.from({ length: 683 }, (_, i) => ({ id: i + 1 }));
  it("starts with 20, allows next/back and the very last page without omission", () => {
    expect(CATALOG_PAGE_SIZE).toBe(20);
    expect(FULL_LIST_PAGE_SIZE).toBe(36);
    const a = sliceCatalogPage(books, 0);
    const b = sliceCatalogPage(books, 1);
    expect(a.items).toHaveLength(20);
    expect(a.items[0].id).toBe(1);
    expect(b.items[0].id).toBe(21);
    expect(b.items.at(-1)?.id).toBe(40);
    expect(a.pageCount).toBe(35);
    const last = sliceCatalogPage(books, 34);
    expect(last.items).toHaveLength(3);
    expect(last.items.at(-1)?.id).toBe(683);
    const all = Array.from({ length: a.pageCount }, (_, page) => sliceCatalogPage(books, page).items).flat();
    expect(all).toEqual(books);
  });
  it("clamps stale pages after filter changes and handles no books", () => {
    expect(sliceCatalogPage([{ id: 1 }], 999).page).toBe(0);
    expect(sliceCatalogPage(books, -4).page).toBe(0);
    expect(sliceCatalogPage(books, Number.NaN).page).toBe(0);
    expect(sliceCatalogPage([], 8)).toMatchObject({ items: [], page: 0, pageCount: 1, total: 0 });
  });
});
