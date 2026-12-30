import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCAL_BOOKSHELF_KEY,
  addToLocalBookshelf,
  isInLocalBookshelf,
  listLocalBookshelf,
  removeFromLocalBookshelf,
  toggleLocalBookshelf,
} from "./localBookshelf";

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => { values.clear(); },
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe("guest local bookshelf", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("adds, lists, and removes books without duplicating a bookId", () => {
    expect(listLocalBookshelf()).toEqual([]);
    addToLocalBookshelf({ bookId: 7, title: "메밀꽃 필 무렵", author: "이효석", genre: "modern" });
    addToLocalBookshelf({ bookId: 7, title: "메밀꽃 필 무렵", author: "이효석", genre: "modern" });
    addToLocalBookshelf({ bookId: 8, title: "동백꽃", author: "김유정", genre: "modern", coverUrl: "https://example.com/cover.jpg" });
    const books = listLocalBookshelf();
    expect(books.map((book) => book.bookId)).toEqual([7, 8]);
    expect(books[1].coverUrl).toBe("https://example.com/cover.jpg");
    expect(isInLocalBookshelf(7)).toBe(true);
    const remaining = removeFromLocalBookshelf(7);
    expect(remaining.map((book) => book.bookId)).toEqual([8]);
    expect(isInLocalBookshelf(7)).toBe(false);
  });

  it("toggles saving on and off", () => {
    const added = toggleLocalBookshelf({ bookId: 11, title: "봄봄", author: "김유정" });
    expect(added.saved).toBe(true);
    expect(added.books.map((book) => book.bookId)).toEqual([11]);
    const removed = toggleLocalBookshelf({ bookId: 11, title: "봄봄", author: "김유정" });
    expect(removed.saved).toBe(false);
    expect(removed.books).toEqual([]);
    expect(localStorage.getItem(LOCAL_BOOKSHELF_KEY)).toBeNull();
  });

  it("ignores corrupt JSON and invalid entries", () => {
    localStorage.setItem(LOCAL_BOOKSHELF_KEY, "not json");
    expect(listLocalBookshelf()).toEqual([]);
    localStorage.setItem(LOCAL_BOOKSHELF_KEY, JSON.stringify([
      null,
      { bookId: "bad", title: "잘못된 책" },
      { bookId: 5, title: "" },
      { bookId: 6, title: "탁류", author: "채만식", addedAt: 15 },
      { bookId: 6, title: "중복", author: "채만식" },
    ]));
    expect(listLocalBookshelf()).toEqual([{ bookId: 6, title: "탁류", author: "채만식", addedAt: 15 }]);
  });

  it("does not throw when storage is blocked or unavailable", () => {
    vi.stubGlobal("localStorage", {
      getItem() { throw new Error("blocked"); },
      setItem() { throw new Error("blocked"); },
      removeItem() { throw new Error("blocked"); },
    });
    expect(listLocalBookshelf()).toEqual([]);
    const result = toggleLocalBookshelf({ bookId: 9, title: "무정", author: "이광수" });
    expect(result.saved).toBe(true);
    expect(result.books.map((book) => book.bookId)).toEqual([9]);
    vi.stubGlobal("localStorage", undefined);
    expect(listLocalBookshelf()).toEqual([]);
    expect(() => removeFromLocalBookshelf(9)).not.toThrow();
  });
});
