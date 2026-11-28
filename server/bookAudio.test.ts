import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ book: vi.fn(), rpc: vi.fn(), from: vi.fn(), signedUrl: vi.fn(), upload: vi.fn() }));
vi.mock("./supabase", () => ({ getSupabaseAdmin: () => ({
  rpc: mocks.rpc, from: mocks.from,
  storage: { from: () => ({ createSignedUrl: mocks.signedUrl, upload: mocks.upload }) },
}) }));
vi.mock("./supabaseDb", async (original) => ({
  ...await original<typeof import("./supabaseDb")>(), getBookById: mocks.book,
}));
import { getOrCreateBookSentenceAudio } from "./bookAudio";
import { appRouter } from "./routers";

const input = { bookId: 90003, pageNumber: 1, sentenceNumber: 0, text: "책에 있는 문장입니다." };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GOOGLE_TTS_PILOT_BOOK_ID", "all");
  // Deliberately invalid signing key: tests never authenticate or generate paid audio.
  vi.stubEnv("GOOGLE_TTS_SERVICE_ACCOUNT_JSON", JSON.stringify({ client_email: "test@example.invalid", private_key: "invalid-test-key", project_id: "test" }));
  mocks.book.mockResolvedValue({ id: input.bookId, content: input.text });
  mocks.rpc.mockResolvedValue({ data: { status: "ready", storage_path: "selected-voice.mp3" }, error: null });
  mocks.signedUrl.mockResolvedValue({ data: { signedUrl: "https://audio.example/selected-voice.mp3" }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("selected narrator server policy", () => {
  it("continues to reuse existing selected-voice audio without regeneration", async () => {
    await expect(getOrCreateBookSentenceAudio(input)).resolves.toEqual({
      fallback: false, cached: true, audioUrl: "https://audio.example/selected-voice.mp3",
    });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("rejects a disabled book instead of instructing installed apps to use device speech", async () => {
    vi.stubEnv("GOOGLE_TTS_PILOT_BOOK_ID", "90004");
    await expect(getOrCreateBookSentenceAudio(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects missing Cloud configuration without a fallback response", async () => {
    vi.stubEnv("GOOGLE_TTS_SERVICE_ACCOUNT_JSON", "");
    await expect(getOrCreateBookSentenceAudio(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("preserves the quota rejection through the API so older Android apps do not synthesize or retry forever", async () => {
    mocks.rpc.mockResolvedValue({ data: { status: "quota" }, error: null });
    const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: null });
    await expect(caller.readerAudio.getOrCreate(input)).rejects.toMatchObject({
      code: "FORBIDDEN", message: expect.stringContaining("한도"),
    });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("returns a retryable error when another reader is still generating the same clip", async () => {
    vi.useFakeTimers();
    mocks.rpc.mockResolvedValue({ data: { status: "pending" }, error: null });
    const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(async () => ({ data: { status: "pending" }, error: null })) };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    mocks.from.mockReturnValue(query);
    const result = expect(getOrCreateBookSentenceAudio(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    await vi.advanceTimersByTimeAsync(3100);
    await result;
    expect(query.maybeSingle).toHaveBeenCalledTimes(12);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("releases a failed generation reservation and returns an error instead of device speech", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.rpc.mockResolvedValueOnce({ data: { status: "generate" }, error: null });
    await expect(getOrCreateBookSentenceAudio(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(mocks.rpc).toHaveBeenCalledWith("fail_book_audio", expect.objectContaining({ p_release_usage: true }));
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("does not loop or change voices for text that no longer matches the book", async () => {
    const caller = appRouter.createCaller({ req: {} as any, res: {} as any, user: null });
    await expect(caller.readerAudio.getOrCreate({ ...input, text: "다른 문장" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
