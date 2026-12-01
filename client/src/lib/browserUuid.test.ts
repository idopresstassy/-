import { describe, expect, it, vi } from "vitest";
import { browserUuid } from "./browserUuid";

describe("browserUuid on older readers", () => {
  it("preserves the native UUID implementation when available", () => {
    const randomUUID = vi.fn(() => "12345678-1234-4123-8123-123456789012");
    expect(browserUuid({ randomUUID } as unknown as Crypto)).toBe("12345678-1234-4123-8123-123456789012");
    expect(randomUUID).toHaveBeenCalledOnce();
  });
  it("creates a v4 UUID from secure bytes without randomUUID", () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.set(Array.from({ length: 16 }, (_, i) => i));
      return bytes;
    });
    expect(browserUuid({ getRandomValues } as unknown as Crypto)).toBe("00010203-0405-4607-8809-0a0b0c0d0e0f");
    expect(getRandomValues).toHaveBeenCalledOnce();
  });
});
