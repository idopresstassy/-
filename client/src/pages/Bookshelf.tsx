import "@/styles/readingSurfaces.css";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { useLocation, Link } from "wouter";
import { useState, useEffect } from "react";
import { useOfflineCache } from "@/hooks/useOfflineCache";
import {
  BookOpen,
  Bookmark,
  Download,
  Trash2,
  ArrowLeft,
  WifiOff,
  Library,
  Loader2,
} from "lucide-react";
import { loginLink } from "@/lib/authNavigation";
import {
  listLocalBookshelf,
  removeFromLocalBookshelf,
  subscribeLocalBookshelf,
  type LocalBookshelfBook,
} from "@/lib/localBookshelf";

export default function Bookshelf() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const { getAllCachedBooks, removeCachedBook } = useOfflineCache();

  // Server bookshelf (logged-in users)
  const { data: serverBooks, isLoading: serverLoading } =
    trpc.bookshelf.list.useQuery(undefined, { enabled: !!user });
  const removeFromShelfMutation = trpc.bookshelf.remove.useMutation();
  const utils = trpc.useUtils();

  // Guest bookshelf saved from book cards (this device)
  const [localBooks, setLocalBooks] = useState<LocalBookshelfBook[]>(() => listLocalBookshelf());
  useEffect(() => subscribeLocalBookshelf(() => setLocalBooks(listLocalBookshelf())), []);

  // Offline cached books (all users)
  const [cachedBooks, setCachedBooks] = useState<
    Array<{ bookId: number; title: string; author: string; cachedAt: number }>
  >([]);
  const [loadingCached, setLoadingCached] = useState(true);
  const [removingBookId, setRemovingBookId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let active = true;
    getAllCachedBooks()
      .then((books) => { if (active) setCachedBooks(books); })
      .catch(() => { if (active) setActionError("오프라인 저장 목록을 불러오지 못했습니다."); })
      .finally(() => { if (active) setLoadingCached(false); });
    return () => { active = false; };
  }, [getAllCachedBooks]);

  const handleRemoveFromServer = async (bookId: number) => {
    await removeFromShelfMutation.mutateAsync({ bookId });
    utils.bookshelf.list.invalidate();
  };

  const handleRemoveOffline = async (bookId: number) => {
    await removeCachedBook(bookId);
    setCachedBooks((prev) => prev.filter((b) => b.bookId !== bookId));
  };

  const handleRemoveLocal = (bookId: number) => {
    setLocalBooks(removeFromLocalBookshelf(bookId));
  };

  const handleRemoveBook = async (book: {
    bookId: number;
    title: string;
    inCache: boolean;
    inServer: boolean;
    inLocal: boolean;
  }) => {
    if (removingBookId !== null) return;
    const extraNotes = [
      book.inCache ? "이 기기에 저장된 오프라인 파일도 삭제됩니다." : "",
      book.inLocal ? "이 기기의 책장에서도 삭제됩니다." : "",
    ].filter(Boolean);
    if (!window.confirm(`“${book.title}”을(를) 내 책장에서 삭제할까요?${extraNotes.length ? "\n" + extraNotes.join(" ") : ""}`)) return;
    setActionError("");
    setRemovingBookId(book.bookId);
    try {
      if (book.inServer) await handleRemoveFromServer(book.bookId);
      if (book.inCache) await handleRemoveOffline(book.bookId);
      if (book.inLocal) handleRemoveLocal(book.bookId);
    } catch {
      setActionError("책을 삭제하지 못했습니다. 연결 상태를 확인하고 다시 시도해 주세요.");
    } finally {
      setRemovingBookId(null);
    }
  };

  const isLoading = serverLoading || loadingCached;

  // Merge server, offline cached, and this-device books (priority: server > offline > local).
  const allBooks = (() => {
    const merged: Array<{
      bookId: number;
      title: string;
      author: string;
      inServer: boolean;
      inCache: boolean;
      inLocal: boolean;
      genre?: string;
    }> = [];

    // Add server books first
    if (serverBooks) {
      for (const sb of serverBooks) {
        merged.push({
          bookId: sb.bookId,
          title: sb.title,
          author: sb.author,
          genre: sb.genre,
          inServer: true,
          inCache: cachedBooks.some((cb) => cb.bookId === sb.bookId),
          inLocal: localBooks.some((lb) => lb.bookId === sb.bookId),
        });
      }
    }

    // Add cached-only books
    for (const cb of cachedBooks) {
      if (!merged.some((m) => m.bookId === cb.bookId)) {
        merged.push({
          bookId: cb.bookId,
          title: cb.title,
          author: cb.author,
          inServer: false,
          inCache: true,
          inLocal: localBooks.some((lb) => lb.bookId === cb.bookId),
        });
      }
    }

    // Add this-device books that are neither on the server nor offline cached
    for (const lb of localBooks) {
      if (!merged.some((m) => m.bookId === lb.bookId)) {
        merged.push({
          bookId: lb.bookId,
          title: lb.title,
          author: lb.author,
          genre: lb.genre,
          inServer: false,
          inCache: false,
          inLocal: true,
        });
      }
    }

    return merged;
  })();

  return (
    <div className="library-bookshelf">
      <header className="bookshelf-header">
        <div className="container bookshelf-header-inner">
          <button onClick={() => navigate("/")} aria-label="도서 목록으로 돌아가기" className="bookshelf-back">
            <ArrowLeft className="h-4 w-4" />
            <span>도서 목록</span>
          </button>
          <Library className="h-5 w-5 text-[#315c4c]" aria-hidden="true" />
          <h1 className="bookshelf-header-title">내 책장</h1>
        </div>
      </header>

      <main className="container px-4">
        <div className="bookshelf-page-heading">
          <span className="bookshelf-eyebrow">MY READING LIBRARY</span>
          <h2 className="mt-1 text-xl font-bold text-[#243f34]">내가 저장한 책</h2>
          <p>저장한 책을 열고, 읽던 이야기를 이어가세요.</p>
        </div>
        {actionError && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{actionError}</div>}
        {/* Not logged in notice */}
        {!user && (
          <div className="bookshelf-notice">
            <p>
              로그인하면 여러 기기에서 내 책장을 동기화할 수 있습니다. 로그인하지 않아도 이 기기에 담은 책과 오프라인 저장을 사용할 수 있습니다.
            </p>
            <a
              href={loginLink("/bookshelf")}
              className="inline-block mt-2"
            >
              로그인 · 무료 가입
            </a>
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-[#315c4c]" />
          </div>
        ) : allBooks.length === 0 ? (
          <div className="bookshelf-empty">
            <BookOpen className="w-12 h-12 text-[#8da596] mb-4 mx-auto" />
            <h2 className="text-lg font-medium text-[#315c4c] mb-2">
              아직 저장한 책이 없습니다
            </h2>
            <p className="text-sm text-[#63736a] mb-4">
              도서 카드의 담기 버튼이나 뷰어의 오프라인 저장 버튼(↓)을 눌러 책을 추가하세요.
            </p>
            <Link
              href="/"
              className="bookshelf-find-books"
            >
              도서 목록으로
            </Link>
          </div>
        ) : (
          <div className="bookshelf-list">
            {allBooks.map((book) => (
              <article key={book.bookId} className="bookshelf-book">
                <Link
                  href={"/read/" + book.bookId}
                  className="bookshelf-cover"
                  data-genre={book.genre ?? "classic"}
                  aria-label={book.title + " 책 읽기"}
                >
                  <span className="bookshelf-cover-tag">명작무료책방</span>
                  <span className="bookshelf-cover-title">{book.title}</span>
                  <span className="bookshelf-cover-tag">{book.author}</span>
                </Link>
                <div className="bookshelf-book-content">
                  <h3>{book.title}</h3>
                  <p className="bookshelf-author">{book.author}</p>
                  <div className="bookshelf-tags">
                    {book.inCache && (
                      <span className="bookshelf-tag"><WifiOff className="inline h-3 w-3" aria-hidden="true" /> 오프라인 저장</span>
                    )}
                    {book.inServer && (
                      <span className="bookshelf-tag"><Download className="inline h-3 w-3" aria-hidden="true" /> 내 책장 저장</span>
                    )}
                    {book.inLocal && !book.inServer && (
                      <span className="bookshelf-tag bookshelf-tag-local"><Bookmark className="inline h-3 w-3" aria-hidden="true" /> 이 기기 책장</span>
                    )}
                  </div>
                </div>
                <div className="bookshelf-book-actions">
                  <Link href={"/read/" + book.bookId} aria-label={book.title + " 읽기"}>
                    <BookOpen className="h-4 w-4" /> 책 읽기
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleRemoveBook(book)}
                    disabled={removingBookId !== null}
                    aria-label={book.title + " 내 책장에서 삭제"}
                  >
                    {removingBookId === book.bookId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    내 책장에서 삭제
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {/* Info section */}
        <div className="bookshelf-help">
          <h3>오프라인 읽기 안내</h3>
          <ul>
            <li>도서 카드의 담기 버튼으로 읽고 싶은 책을 내 책장에 담을 수 있습니다</li>
            <li>이북 뷰어에서 ↓ 버튼을 누르면 오프라인 저장됩니다</li>
            <li>오프라인 저장된 책은 인터넷 없이도 읽을 수 있습니다</li>
            <li>브라우저 캐시를 삭제하면 이 기기에 담은 책과 저장된 데이터도 사라집니다</li>
            {user && (
              <li>
                • 로그인 상태에서는 서버에도 책장이 저장되어 다른 기기에서도
                확인 가능합니다
              </li>
            )}
          </ul>
        </div>
      </main>
    </div>
  );
}
