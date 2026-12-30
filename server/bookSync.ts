/**
 * Google Docs remains the editorial source of truth.
 * Only explicitly enrolled books are refreshed; failed exports never overwrite a cached body.
 */
import { createHash } from "node:crypto";
import { getSupabaseAdmin } from "./supabase";

const MAX_BOOK_BYTES = 2_000_000;
const MIN_BOOK_CHARS = 200;
export const MAX_PILOT_BOOKS = 750;
export const BOOK_SYNC_BATCH_SIZE = 40;
// Fetch at most three Google Docs simultaneously to avoid bursts and slow 50-book scans.
export const BOOK_SYNC_CONCURRENCY = 3;
export const BOOK_SYNC_INTERVAL_MS = 5 * 60 * 1000;

export type SyncOutcome = "updated" | "unchanged" | "skipped" | "failed";
export type BookSyncResult = { bookId: number; status: SyncOutcome; message: string; chars?: number };
type BookRow = { id: number; source_url: string | null; content: string | null; updated_at: string };
type SyncStateRow = {
  book_id: number; source_doc_id: string; enabled: boolean;
  last_hash: string | null; last_status: string; last_checked_at: string | null;
  last_synced_at: string | null; last_error: string | null; last_chars: number | null;
};

export function googleDocumentId(source: string | null | undefined) {
  if (!source) return null;
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
    return /^\/document\/d\/([A-Za-z0-9_-]{15,})\/?(?:.*)$/.exec(url.pathname)?.[1] ?? null;
  } catch { return null; }
}

export function normalizeDocumentText(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").normalize("NFC");
}

export function contentHash(content: string) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function validateImportedDocument(text: string, previous?: string | null) {
  const byteLength = Buffer.byteLength(text, "utf8");
  if (byteLength > MAX_BOOK_BYTES) throw new Error("원문이 시험 동기화 허용 크기(2MB)를 초과했습니다.");
  if (text.trim().length < MIN_BOOK_CHARS) throw new Error("문서 길이가 너무 짧습니다. 기존 본문은 유지합니다.");
  const start = text.trimStart().slice(0, 300).toLowerCase();
  if (/^<(?:!doctype|html|head|body)/i.test(start) || /<title>\s*(?:sign in|로그인)/i.test(start)) {
    throw new Error("문서 본문 대신 로그인/HTML 페이지가 반환됐습니다.");
  }
  const previousLength = previous?.trim().length ?? 0;
  if (previousLength >= MIN_BOOK_CHARS && text.trim().length < previousLength * 0.5) {
    throw new Error("새 문서가 이전 본문의 절반 미만입니다. 잘못된 덮어쓰기를 방지했습니다.");
  }
}

/** Uses the same Google Docs public text export as the legacy reader. */
export async function exportGoogleDocument(sourceUrl: string): Promise<string> {
  const docId = googleDocumentId(sourceUrl);
  if (!docId) throw new Error("지원하지 않는 구글 문서 링크입니다.");
  const response = await fetch("https://docs.google.com/document/d/" + docId + "/export?format=txt", {
    signal: AbortSignal.timeout(20_000),
    headers: { Accept: "text/plain,application/octet-stream;q=0.8" },
  });
  if (!response.ok) throw new Error("구글 문서 원본을 가져오지 못했습니다 (HTTP " + response.status + ").");
  const size = response.headers.get("content-length");
  if (size && Number(size) > MAX_BOOK_BYTES) throw new Error("원문이 2MB를 초과했습니다.");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_BOOK_BYTES) throw new Error("원문이 2MB를 초과했습니다.");
  const text = normalizeDocumentText(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  validateImportedDocument(text);
  return text;
}

let active = false;

async function updateState(bookId: number, patch: Record<string, unknown>) {
  const { error } = await getSupabaseAdmin().from("book_sync_state")
    .update(patch).eq("book_id", bookId);
  if (error) throw error;
}

export async function listBookSyncPilot() {
  const db = getSupabaseAdmin();
  const { data: rows, error } = await db.from("book_sync_state")
    .select("book_id,source_doc_id,enabled,last_hash,last_status,last_checked_at,last_synced_at,last_error,last_chars")
    .order("book_id", { ascending: true }).limit(MAX_PILOT_BOOKS + 1);
  if (error) throw error;
  if ((rows?.length ?? 0) > MAX_PILOT_BOOKS) throw new Error("등록된 동기화 도서가 허용 한도를 초과했습니다.");
  const ids = (rows ?? []).map(x => x.book_id);
  const { data: books, error: booksError } = ids.length
    ? await db.from("books").select("id,title,author,source_url").in("id", ids)
    : { data: [], error: null };
  if (booksError) throw booksError;
  const byId = new Map((books ?? []).map(row => [Number(row.id), row]));
  return (rows ?? []).map(row => {
    const book = byId.get(Number(row.book_id));
    return {
      bookId: Number(row.book_id),
      title: book?.title ?? "삭제된 도서",
      author: book?.author ?? "",
      enabled: row.enabled,
      hasCachedContent: Boolean((row.last_chars ?? 0) > 0),
      status: row.last_status,
      checkedAt: row.last_checked_at,
      syncedAt: row.last_synced_at,
      chars: row.last_chars,
      error: row.last_error,
    };
  });
}

export async function syncOnePilotBook(bookId: number): Promise<BookSyncResult> {
  const db = getSupabaseAdmin();
  const { data: state, error: stateError } = await db.from("book_sync_state")
    .select("*").eq("book_id", bookId).maybeSingle();
  if (stateError) throw stateError;
  if (!state || !state.enabled) return { bookId, status: "skipped", message: "시험 동기화 대상이 아닙니다." };
  const sync = state as SyncStateRow;
  try {
    const { data: book, error } = await db.from("books")
      .select("id,source_url,content,updated_at").eq("id", bookId).maybeSingle();
    if (error) throw error;
    if (!book) throw new Error("도서를 찾을 수 없습니다.");
    const current = book as BookRow;
    if (googleDocumentId(current.source_url) !== sync.source_doc_id) {
      throw new Error("구글 원문 링크가 바뀌었습니다. 관리자 확인 후 재등록해야 합니다.");
    }
    const fresh = await exportGoogleDocument(current.source_url!);
    validateImportedDocument(fresh, current.content);
    const nextHash = contentHash(fresh);
    const oldBody = current.content ?? "";
    const oldHash = contentHash(normalizeDocumentText(oldBody));
    const checkedAt = new Date().toISOString();
    if (nextHash === oldHash) {
      await updateState(bookId, {
        last_hash: nextHash, last_checked_at: checkedAt,
        last_synced_at: sync.last_synced_at || checkedAt, last_status: "unchanged",
        last_chars: fresh.length, last_error: null,
      });
      return { bookId, status: "unchanged", message: "원문 변경 없음", chars: fresh.length };
    }
    // Version snapshot, compare-and-swap and updated sync state happen in ONE
    // PostgreSQL transaction. Never include a whole book in a URL filter:
    // PostgREST rejects long URLs when the Google source is edited.
    const { data: changed, error: updateError } = await db.rpc("apply_pilot_book_sync", {
      p_book_id: bookId,
      p_expected_updated_at: current.updated_at,
      p_expected_source_url: current.source_url!,
      p_expected_content_md5: createHash("md5").update(oldBody, "utf8").digest("hex"),
      p_old_hash: oldHash,
      p_next_hash: nextHash,
      p_new_content: fresh,
      p_checked_at: checkedAt,
    });
    if (updateError) throw updateError;
    if (changed !== true) throw new Error("원고를 적용하지 못했습니다. 이전 본문을 유지합니다.");
    return { bookId, status: "updated", message: "서버 본문이 업데이트됐습니다.", chars: fresh.length };
  } catch (error) {
    // Supabase/PostgREST errors are plain objects, not always Error instances.
    // Preserve their actual message instead of obscuring diagnostics.
    const e = error && typeof error === "object" ? error as { message?: unknown; code?: unknown; details?: unknown } : null;
    const detail = e?.message && typeof e.message === "string" ? e.message
      : error instanceof Error ? error.message
      : typeof error === "string" ? error
      : "원고 동기화 오류 (서버 로그를 확인해 주세요)";
    const code = typeof e?.code === "string" ? " [" + e.code + "]" : "";
    const message = detail.slice(0, 330) + code;
    try {
      await updateState(bookId, {
        last_checked_at: new Date().toISOString(),
        last_status: "failed", last_error: message.slice(0, 400),
      });
    } catch (stateError) { console.error("[book-sync] status update failed:", stateError); }
    console.warn("[book-sync] skipped book:", bookId, message);
    return { bookId, status: "failed", message };
  }
}

export async function syncPilotBooks() {
  if (active) return { running: true, results: [] as BookSyncResult[] };
  active = true;
  try {
    // Pending documents (NULL checked timestamp) are imported first.
    // Once all are checked, oldest checks rotate across the catalog.
    const { data: due, error: dueError } = await getSupabaseAdmin()
      .from("book_sync_state")
      .select("book_id")
      .eq("enabled", true)
      .order("last_checked_at", { ascending: true, nullsFirst: true })
      .order("book_id", { ascending: true })
      .limit(BOOK_SYNC_BATCH_SIZE);
    if (dueError) throw dueError;
    const targets = (due ?? []).map(row => ({ bookId: Number(row.book_id) }));
    const results: BookSyncResult[] = new Array(targets.length);
    // Bounded concurrency; keep the output in stable book order.
    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const index = cursor++;
        try {
          results[index] = await syncOnePilotBook(targets[index].bookId);
        } catch (error) {
          const message = error instanceof Error ? error.message : "동기화 중 예상치 못한 오류";
          results[index] = { bookId: targets[index].bookId, status: "failed", message };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(BOOK_SYNC_CONCURRENCY, targets.length) }, worker));
    return { running: false, results };
  } finally {
    active = false;
  }
}

/**
 * Render Starter uses one always-on instance. Begin only on explicit opt-in.
 * For multiple instances switch to a durable scheduler with a shared lease.
 */
export function startBookSyncScheduler() {
  if (process.env.BOOK_SYNC_ENABLED !== "true") {
    console.info("[book-sync] five-minute scheduler disabled");
    return;
  }
  console.info("[book-sync] 40-book rotating batches enabled; interval=5min; workers=" + BOOK_SYNC_CONCURRENCY);
  const run = () => {
    void syncPilotBooks().then(result => {
      const counts: Record<string, number> = {};
      for (const row of result.results) counts[row.status] = (counts[row.status] || 0) + 1;
      console.info("[book-sync] check finished", counts);
    }).catch(error => console.error("[book-sync] scheduled check failed:", error));
  };
  // On initial activation, populate only enrolled books without waiting for the
  // first interval. Future checks run every five minutes.
  run();
  const timer = setInterval(run, BOOK_SYNC_INTERVAL_MS);
  timer.unref();
}
