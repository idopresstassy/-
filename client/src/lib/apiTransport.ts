import { httpBatchLink, httpLink, splitLink, type TRPCLink } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../../../server/routers";

type SessionResult = { data: { session: { access_token: string } | null } };
type GetSession = () => Promise<SessionResult>;
export const PUBLIC_SESSION_WAIT_MS = 1000;
export const PRIVATE_SESSION_WAIT_MS = 10000;
export const API_TIMEOUT_MS = 30000;

// Only these read-only procedures may proceed as a guest. Authorization and
// publication checks still run on the server; private operations never use this.
const PUBLIC_READS = new Set([
  "books.list", "books.getById", "books.fetchGoogleDriveContent", "donation.get",
]);
export function isPublicBookRead(op: { type: string; path: string }) {
  return op.type === "query" && PUBLIC_READS.has(op.path);
}

function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

export async function sessionHeaders(getSession: GetSession, allowGuest: boolean) {
  try {
    const { data } = await within(
      Promise.resolve().then(getSession),
      allowGuest ? PUBLIC_SESSION_WAIT_MS : PRIVATE_SESSION_WAIT_MS,
      "로그인 확인이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.",
    );
    return data.session ? { authorization: `Bearer ${data.session.access_token}` } : {};
  } catch (error) {
    if (allowGuest) return {};
    throw error;
  }
}

// Bound both the network request and body download. Some older browsers keep
// fetch pending indefinitely after a connection drops. Avoid AbortSignal.timeout
// and AbortSignal.any, which are unavailable in older e-reader browsers.
export async function fetchApiWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  fetcher: typeof fetch = globalThis.fetch,
  timeoutMs = API_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  init.signal?.addEventListener("abort", abort, { once: true });
  try {
    return await within((async () => {
      const response = await fetcher(input, { ...init, credentials: "include", signal: controller.signal });
      const body = await response.text();
      return new Response(response.status === 204 ? null : body, {
        status: response.status, statusText: response.statusText, headers: response.headers,
      });
    })(), timeoutMs, "연결이 지연되고 있습니다. 다시 불러오기를 눌러 주세요.");
  } finally {
    controller.abort();
    init.signal?.removeEventListener("abort", abort);
  }
}

export function createApiLinks(getSession: GetSession, fetcher: typeof fetch = globalThis.fetch): TRPCLink<AppRouter>[] {
  const common = {
    url: "/api/trpc", transformer: superjson,
  };
  return [splitLink({
    condition: isPublicBookRead,
    // Separate public reads from account requests and from each other: a slow
    // donation/session/Drive request must not hold the catalog or a book hostage.
    true: httpLink({
      ...common,
      headers: () => sessionHeaders(getSession, true),
      fetch: (input, init) => fetchApiWithTimeout(input, init, fetcher),
    }),
    // Audio generation and manuscript mutations may legitimately take longer
    // than a book download. Keep their existing network behavior unchanged.
    false: httpBatchLink({
      ...common,
      headers: () => sessionHeaders(getSession, false),
      fetch: (input, init) => fetcher(input, { ...init, credentials: "include" }),
    }),
  })];
}
