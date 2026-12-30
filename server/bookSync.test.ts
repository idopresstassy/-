import { describe, expect, it } from "vitest";
import {
  contentHash, googleDocumentId, normalizeDocumentText,
  validateImportedDocument, BOOK_SYNC_INTERVAL_MS, MAX_PILOT_BOOKS, BOOK_SYNC_BATCH_SIZE, BOOK_SYNC_CONCURRENCY,
} from "./bookSync";

describe("Google Docs to Supabase pilot safety", () => {
  it("accepts only a valid HTTPS Google Docs document link", () => {
    expect(googleDocumentId("https://docs.google.com/document/d/1nMlmFTLe3Rsu_9DPdnjkyHTIZq_HujLL_s_xlydAGvo/edit?usp=sharing"))
      .toBe("1nMlmFTLe3Rsu_9DPdnjkyHTIZq_HujLL_s_xlydAGvo");
    expect(googleDocumentId("https://docs.google.com.evil.test/document/d/12345678901234567890/edit")).toBeNull();
    expect(googleDocumentId("http://docs.google.com/document/d/12345678901234567890/edit")).toBeNull();
    expect(googleDocumentId("https://evil.test/document/d/12345678901234567890/edit")).toBeNull();
    expect(googleDocumentId("javascript:alert(1)")).toBeNull();
  });

  it("preserves paragraph separation and removes only BOM/CRLF differences", () => {
    expect(normalizeDocumentText("\uFEFF첫 문단\r\n둘째 문단\r셋째 문단"))
      .toBe("첫 문단\n둘째 문단\n셋째 문단");
  });

  it("uses stable content hashes and preserves non-equivalent edits", () => {
    expect(contentHash("일")).toBe(contentHash("일"));
    expect(contentHash("일")).not.toBe(contentHash("이"));
  });

  it("rejects truncated exports and HTML/login pages", () => {
    const good = "동백꽃이 피었습니다.\n".repeat(120);
    expect(() => validateImportedDocument(good)).not.toThrow();
    expect(() => validateImportedDocument("")).toThrow();
    expect(() => validateImportedDocument("<!doctype html><html>" + good)).toThrow();
    expect(() => validateImportedDocument(good.slice(0, 210), good)).toThrow(/절반/);
  });

  it("limits exported book size and configures a five-minute interval", () => {
    expect(() => validateImportedDocument("한".repeat(800_000))).toThrow(/2MB/);
    expect(BOOK_SYNC_INTERVAL_MS).toBe(300_000);
    expect(MAX_PILOT_BOOKS).toBe(750);
    expect(BOOK_SYNC_BATCH_SIZE).toBe(40);
    expect(BOOK_SYNC_CONCURRENCY).toBe(3);
  });
});
