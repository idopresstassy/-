import { describe, expect, it } from "vitest";
import { readReaderPreferences, saveReaderPreferences, READER_PREFERENCES_KEY } from "./readerPreferences";

describe("reader display preferences", () => {
  it("keeps E Ink and typography across a new reader session", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const preferences = { theme: "eink" as const, fontSize: 24, lineHeight: 1.9, readMode: "page" as const };
    saveReaderPreferences(preferences, storage);
    expect(data.has(READER_PREFERENCES_KEY)).toBe(true);
    expect(readReaderPreferences(storage)).toEqual(preferences);
  });
  it("recovers from corrupt, unsupported, and out-of-range settings", () => {
    for (const value of ["{", "null", '"eink"', '{"theme":"unknown","fontSize":900,"lineHeight":-1}']) {
      expect(readReaderPreferences({ getItem: () => value })).toEqual({ theme: "light", fontSize: 18, lineHeight: 1.6, readMode: "page" });
    }
    expect(readReaderPreferences({ getItem: () => '{"theme":"eink","readMode":"scroll"}' }).readMode).toBe("page");
    expect(readReaderPreferences({ getItem: () => '{"theme":"sepia","readMode":"scroll"}' }).readMode).toBe("scroll");
  });
  it("still opens when local storage is unavailable", () => {
    expect(readReaderPreferences({ getItem: () => { throw new Error("blocked"); } }).theme).toBe("light");
    expect(() => saveReaderPreferences(readReaderPreferences({ getItem: () => null }), { setItem: () => { throw new Error("full"); } })).not.toThrow();
  });
});
