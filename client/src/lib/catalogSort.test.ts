import { describe, expect, it } from "vitest";
import { sortCatalogBooks } from "./catalogSort";

const books = [
  { title: "탁류", author: "채만식", id: 1 },
  { title: "무정", author: "이광수", id: 2 },
  { title: "동백꽃", author: "김유정", id: 3 },
  { title: "봄봄", author: "김유정", id: 4 },
];

describe("catalog sorting", () => {
  it("preserves server order in default mode", () => {
    expect(sortCatalogBooks(books, "default").map((b) => b.id)).toEqual([1, 2, 3, 4]);
  });
  it("sorts titles in Korean alphabetical order", () => {
    expect(sortCatalogBooks(books, "title").map((b) => b.id)).toEqual([3, 2, 4, 1]);
  });
  it("sorts by author and breaks ties by title", () => {
    expect(sortCatalogBooks(books, "author").map((b) => b.id)).toEqual([3, 4, 2, 1]);
  });
  it("does not mutate the incoming book list", () => {
    const frozen = Object.freeze([...books]);
    sortCatalogBooks(frozen, "title");
    expect(frozen.map((b) => b.id)).toEqual([1, 2, 3, 4]);
  });
});
