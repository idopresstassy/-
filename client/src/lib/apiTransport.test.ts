import { afterEach, describe, expect, it, vi } from "vitest";
import { createTRPCUntypedClient } from "@trpc/client";
import { API_TIMEOUT_MS, PUBLIC_SESSION_WAIT_MS, PRIVATE_SESSION_WAIT_MS, createApiLinks, fetchApiWithTimeout, sessionHeaders } from "./apiTransport";

const never = () => new Promise<never>(() => {});
const guest = async () => ({ data: { session: null } });
const reply = (value: unknown) => new Response(JSON.stringify({ result: { data: { json: value } } }), { headers: { "content-type": "application/json" } });
afterEach(() => vi.useRealTimers());

describe("public book requests on slow e-reader connections", () => {
  it("loads both the home catalog and a book when session initialization never finishes", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (url: RequestInfo | URL) => reply(String(url).includes("books.list") ? [{ id: 3540038 }] : { id: 3540038, content: "본문" }));
    const client = createTRPCUntypedClient({ links: createApiLinks(never, fetcher) });
    const catalog = client.query("books.list", {});
    const book = client.query("books.getById", { id: 3540038 });
    await vi.advanceTimersByTimeAsync(PUBLIC_SESSION_WAIT_MS + 1);
    await expect(catalog).resolves.toEqual([{ id: 3540038 }]);
    await expect(book).resolves.toEqual({ id: 3540038, content: "본문" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const call of fetcher.mock.calls) expect(String(call[0])).not.toContain("batch=1");
  });

  it("does not release private requests without the pending session", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => reply({}));
    const client = createTRPCUntypedClient({ links: createApiLinks(never, fetcher) });
    const result = client.query("progress.get", { bookId: 3540038 }).catch(error => error);
    await vi.advanceTimersByTimeAsync(PRIVATE_SESSION_WAIT_MS + 10);
    expect((await result).message).toContain("로그인 확인이 지연");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps an available access token for public and private requests", async () => {
    const session = async () => ({ data: { session: { access_token: "test-session" } } });
    expect(await sessionHeaders(session, true)).toEqual({ authorization: "Bearer test-session" });
    expect(await sessionHeaders(session, false)).toEqual({ authorization: "Bearer test-session" });
  });

  it("allows a guest read after session storage fails, but does not downgrade a private request", async () => {
    const failed = async () => { throw new Error("storage unavailable"); };
    expect(await sessionHeaders(failed, true)).toEqual({});
    await expect(sessionHeaders(failed, false)).rejects.toThrow("storage unavailable");
  });

  it("loads a book while an independent Drive request is stalled", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (url: RequestInfo | URL) => String(url).includes("fetchGoogleDriveContent") ? never() : reply({ content: "본문" }));
    const client = createTRPCUntypedClient({ links: createApiLinks(guest, fetcher) });
    const drive = client.query("books.fetchGoogleDriveContent", { url: "https://docs.google.com/document/d/test" }).catch(error => error);
    await expect(client.query("books.getById", { id: 3540038 })).resolves.toEqual({ content: "본문" });
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS + 1);
    expect((await drive).message).toContain("다시 불러오기");
  });

  it("does not apply the book deadline to slow audio generation", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, API_TIMEOUT_MS + 5000));
      return new Response(JSON.stringify([{ result: { data: { json: { url: "/audio/test.mp3" } } } }]));
    });
    const client = createTRPCUntypedClient({ links: createApiLinks(guest, fetcher) });
    const audio = client.mutation("readerAudio.getOrCreate", { bookId: 3540038 });
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS + 6000);
    await expect(audio).resolves.toEqual({ url: "/audio/test.mp3" });
  });
});

describe("bounded API downloads", () => {
  it("rejects and aborts a fetch that never responds", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined | null;
    const pending = fetchApiWithTimeout("/api/trpc/books.list", {}, async (_url, init) => { signal = init?.signal; return never(); }).catch(error => error);
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS);
    expect((await pending).message).toContain("연결이 지연");
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("also times out after headers arrive if the response body stalls", async () => {
    vi.useFakeTimers();
    const response = new Response();
    vi.spyOn(response, "text").mockImplementation(never);
    const pending = fetchApiWithTimeout("/api/trpc/books.getById", {}, async () => response).catch(error => error);
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS);
    expect((await pending).message).toContain("연결이 지연");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves HTTP errors and JSON and clears successful request timers", async () => {
    vi.useFakeTimers();
    const response = await fetchApiWithTimeout("/api/trpc/books.getById", {}, async () => new Response('{"error":"not found"}', { status: 404 }));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not found" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not send an already cancelled request", async () => {
    const controller = new AbortController(); controller.abort();
    const fetcher = vi.fn(never);
    await expect(fetchApiWithTimeout("/api/trpc/books.list", { signal: controller.signal }, fetcher)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
