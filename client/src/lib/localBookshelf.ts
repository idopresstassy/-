export type LocalBookshelfBook = {
  bookId: number;
  title: string;
  author: string;
  genre?: string;
  coverUrl?: string;
  addedAt: number;
};

export type LocalBookshelfInput = {
  bookId: number;
  title: string;
  author: string;
  genre?: string | null;
  coverUrl?: string | null;
};

export const LOCAL_BOOKSHELF_KEY = "korealib-local-bookshelf-v1";
export const LOCAL_BOOKSHELF_EVENT = "korealib-local-bookshelf-change";

function getStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Storage access can throw in locked-down private browsing modes.
    return null;
  }
}

function sanitizeBook(value: unknown): LocalBookshelfBook | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const bookId = typeof record.bookId === "number" ? record.bookId : Number(record.bookId);
  if (!Number.isSafeInteger(bookId) || bookId <= 0) return null;
  if (typeof record.title !== "string" || !record.title.trim()) return null;
  const author = typeof record.author === "string" ? record.author.slice(0, 120) : "";
  const genre = typeof record.genre === "string" && record.genre.trim() ? record.genre.slice(0, 40) : undefined;
  const coverUrl = typeof record.coverUrl === "string" && record.coverUrl.trim() ? record.coverUrl.slice(0, 2000) : undefined;
  const addedAt = typeof record.addedAt === "number" && Number.isFinite(record.addedAt) ? record.addedAt : Date.now();
  return {
    bookId,
    title: record.title.slice(0, 240),
    author,
    ...(genre ? { genre } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    addedAt,
  };
}

function toEntry(book: LocalBookshelfInput, addedAt: number): LocalBookshelfBook {
  const genre = book.genre && book.genre.trim() ? book.genre.trim().slice(0, 40) : undefined;
  const coverUrl = book.coverUrl && book.coverUrl.trim() ? book.coverUrl.trim().slice(0, 2000) : undefined;
  return {
    bookId: book.bookId,
    title: book.title.slice(0, 240),
    author: book.author ? book.author.slice(0, 120) : "",
    ...(genre ? { genre } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    addedAt,
  };
}

function notifyChange(): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    window.dispatchEvent(new Event(LOCAL_BOOKSHELF_EVENT));
  } catch {
    /* Updating storage is still useful without live listeners. */
  }
}

function persist(books: LocalBookshelfBook[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (books.length === 0) storage.removeItem(LOCAL_BOOKSHELF_KEY);
    else storage.setItem(LOCAL_BOOKSHELF_KEY, JSON.stringify(books));
  } catch {
    /* Storage may be blocked or full: keep the in-memory result for this view. */
  }
  notifyChange();
}

/** Reads the guest bookshelf from localStorage, ignoring corrupt or blocked storage. */
export function listLocalBookshelf(): LocalBookshelfBook[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(LOCAL_BOOKSHELF_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<number>();
    const books: LocalBookshelfBook[] = [];
    for (const item of parsed) {
      const book = sanitizeBook(item);
      if (!book || seen.has(book.bookId)) continue;
      seen.add(book.bookId);
      books.push(book);
    }
    return books;
  } catch {
    return [];
  }
}

export function isInLocalBookshelf(bookId: number): boolean {
  return listLocalBookshelf().some((book) => book.bookId === bookId);
}

export function addToLocalBookshelf(book: LocalBookshelfInput): LocalBookshelfBook[] {
  const books = listLocalBookshelf();
  const existingIndex = books.findIndex((item) => item.bookId === book.bookId);
  if (existingIndex >= 0) {
    books[existingIndex] = toEntry(book, books[existingIndex].addedAt);
  } else {
    books.push(toEntry(book, Date.now()));
  }
  persist(books);
  return books;
}

export function removeFromLocalBookshelf(bookId: number): LocalBookshelfBook[] {
  const books = listLocalBookshelf().filter((book) => book.bookId !== bookId);
  persist(books);
  return books;
}

export function toggleLocalBookshelf(book: LocalBookshelfInput): { saved: boolean; books: LocalBookshelfBook[] } {
  const books = listLocalBookshelf();
  if (books.some((item) => item.bookId === book.bookId)) {
    const next = books.filter((item) => item.bookId !== book.bookId);
    persist(next);
    return { saved: false, books: next };
  }
  const next = [...books, toEntry(book, Date.now())];
  persist(next);
  return { saved: true, books: next };
}

/** Notifies when the local bookshelf changes in this tab or another tab. */
export function subscribeLocalBookshelf(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === LOCAL_BOOKSHELF_KEY) listener();
  };
  window.addEventListener(LOCAL_BOOKSHELF_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(LOCAL_BOOKSHELF_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
