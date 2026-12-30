import "@/styles/premiumLibrary.css";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { booksQueryOptions, getBookCountLabel, shouldShowEmptyBooks } from "@/lib/booksQueryPolicy";
import { getSupabaseLoginRoute } from "@/lib/authNavigation";
import { BRAND_LOGO_URL } from "@/lib/brand";
import { readCatalogState, saveCatalogState } from "@/lib/catalogState";
import { sortCatalogBooks, type CatalogSortOrder } from "@/lib/catalogSort";
import { CATALOG_PAGE_SIZE, FULL_LIST_PAGE_SIZE, FOREIGN_REGIONS, getForeignRegion, sliceCatalogPage, type ForeignRegion } from "@/lib/foreignCatalog";
import { GAME_SITE_URL, SHOPPING_SITE_URL } from "@/lib/externalLinks";
import {
  listLocalBookshelf,
  removeFromLocalBookshelf,
  subscribeLocalBookshelf,
  toggleLocalBookshelf,
} from "@/lib/localBookshelf";
import { CREATIVE_GENRES, CREATIVE_GENRE_LABELS, type CreativeGenre } from "@shared/creative";
import { useState, useEffect, useMemo, useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { BookOpen, Bookmark, BookmarkCheck, Search, Headphones, LogIn, LogOut, Settings, List, X, Library, ShoppingBag, Gamepad2, Palette, PenLine, MessageSquare } from "lucide-react";

const GENRES = [
  { value: undefined, label: "전체" },
  { value: "classic" as const, label: "고전" },
  { value: "modern" as const, label: "현대" },
  { value: "foreign" as const, label: "해외" },
  { value: "creative" as const, label: "창작" },
];

export default function Home() {
  const { user, isAuthenticated, logout } = useAuth();
  const [, navigate] = useLocation();
  const [initialCatalog] = useState(() => readCatalogState(window.location.search));
  const [genre, setGenre] = useState(initialCatalog.genre);
  const [creativeGenre, setCreativeGenre] = useState(initialCatalog.creativeGenre);
  const [search, setSearch] = useState(initialCatalog.search);
  const [searchInput, setSearchInput] = useState(initialCatalog.searchInput);
  const [sortOrder, setSortOrder] = useState<CatalogSortOrder>("default");
  const [foreignRegion, setForeignRegion] = useState<ForeignRegion>(initialCatalog.foreignRegion ?? "all");
  const [foreignAuthor, setForeignAuthor] = useState(initialCatalog.foreignAuthor ?? "");
  const [catalogPage, setCatalogPage] = useState(initialCatalog.page ?? 0);
  const [fullListSearch, setFullListSearch] = useState("");
  const [fullListPage, setFullListPage] = useState(0);
  const fullListScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    saveCatalogState({ genre, creativeGenre, search, searchInput,
      ...(genre === "foreign" ? { foreignRegion, foreignAuthor } : {}), page: catalogPage });
  }, [genre, creativeGenre, search, searchInput, foreignRegion, foreignAuthor, catalogPage]);
  const [showDonation, setShowDonation] = useState(false);
  const [showBookList, setShowBookList] = useState(false);
  // The modal keeps its scroll container mounted when changing pages.
  // Reset it before painting so each page starts at the first book, not at the
  // old page\'s scroll position (also when searching or reopening the dialog).
  useLayoutEffect(() => {
    if (showBookList && fullListScrollRef.current) {
      fullListScrollRef.current.scrollTop = 0;
    }
  }, [showBookList, fullListPage, fullListSearch]);
  useEffect(() => {
    if (!showBookList && !showDonation) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowBookList(false);
        setShowDonation(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showBookList, showDonation]);

  // 전체목록용 데이터 (필터 없이 전체)
  const { data: allBooks, isError: allBooksError, refetch: refetchAllBooks } = trpc.books.list.useQuery({}, booksQueryOptions);

  const { data: books, isLoading, isError: booksError, refetch: refetchBooks } = trpc.books.list.useQuery(
    { genre, creativeGenre: genre === "creative" ? creativeGenre : undefined, search: search || undefined },
    booksQueryOptions,
  );
  const { data: donation } = trpc.donation.get.useQuery();

  // Bookshelf toggle: signed-in readers use the server bookshelf, guests use this device.
  const isLoggedIn = Boolean(user);
  const { data: shelfBooks } = trpc.bookshelf.list.useQuery(undefined, { enabled: isLoggedIn });
  const addToShelfMutation = trpc.bookshelf.add.useMutation();
  const removeFromShelfMutation = trpc.bookshelf.remove.useMutation();
  const utils = trpc.useUtils();
  const serverShelfIds = useMemo(() => new Set((shelfBooks ?? []).map((item) => item.bookId)), [shelfBooks]);
  const [localShelfIds, setLocalShelfIds] = useState<Set<number>>(() => new Set(listLocalBookshelf().map((book) => book.bookId)));
  useEffect(() => subscribeLocalBookshelf(() => {
    setLocalShelfIds(new Set(listLocalBookshelf().map((book) => book.bookId)));
  }), []);
  const [shelfPendingId, setShelfPendingId] = useState<number | null>(null);
  const [shelfNotice, setShelfNotice] = useState("");
  const toggleBookShelf = async (book: { id: number; title: string; author: string; genre?: string | null; coverUrl?: string | null }) => {
    if (shelfPendingId !== null) return;
    setShelfNotice("");
    const localInput = {
      bookId: book.id,
      title: book.title,
      author: book.author,
      genre: book.genre ?? undefined,
      coverUrl: book.coverUrl ?? null,
    };
    if (!isLoggedIn) {
      const result = toggleLocalBookshelf(localInput);
      setLocalShelfIds(new Set(result.books.map((item) => item.bookId)));
      return;
    }
    const inServer = serverShelfIds.has(book.id);
    const inLocal = localShelfIds.has(book.id);
    setShelfPendingId(book.id);
    try {
      if (inServer || inLocal) {
        if (inServer) {
          await removeFromShelfMutation.mutateAsync({ bookId: book.id });
          utils.bookshelf.list.setData(undefined, (prev) => prev?.filter((item) => item.bookId !== book.id));
        }
        if (inLocal) {
          const next = removeFromLocalBookshelf(book.id);
          setLocalShelfIds(new Set(next.map((item) => item.bookId)));
        }
        if (inServer) await utils.bookshelf.list.invalidate();
      } else {
        const added = await addToShelfMutation.mutateAsync({ bookId: book.id });
        utils.bookshelf.list.setData(undefined, (prev) => {
          const current = prev ?? [];
          if (current.some((item) => item.bookId === book.id)) return current;
          return [...current, {
            id: added.id,
            bookId: book.id,
            createdAt: new Date(),
            title: book.title,
            author: book.author,
            genre: book.genre ?? "classic",
          }];
        });
        await utils.bookshelf.list.invalidate();
      }
    } catch {
      setShelfNotice(
        inServer || inLocal
          ? "책을 내 책장에서 빼지 못했습니다. 잠시 후 다시 시도해 주세요."
          : "책을 내 책장에 담지 못했습니다. 잠시 후 다시 시도해 주세요.",
      );
    } finally {
      setShelfPendingId(null);
    }
  };
  const foreignAuthors = useMemo(() => (
    [...new Set((books ?? [])
      .filter(book => book.genre === "foreign" && (foreignRegion === "all" || getForeignRegion(book.author) === foreignRegion))
      .map(book => book.author))].sort((a, b) => a.localeCompare(b, "ko"))
  ), [books, foreignRegion]);
  const effectiveForeignAuthor = foreignAuthors.includes(foreignAuthor) ? foreignAuthor : "";
  const sortedBooks = useMemo(() => {
    const filtered = genre === "foreign"
      ? (books ?? []).filter(book =>
          book.genre === "foreign" &&
          (foreignRegion === "all" || getForeignRegion(book.author) === foreignRegion) &&
          (!effectiveForeignAuthor || book.author === effectiveForeignAuthor))
      : (books ?? []);
    return sortCatalogBooks(filtered, sortOrder);
  }, [books, sortOrder, genre, foreignRegion, effectiveForeignAuthor]);
  const pagedBooks = useMemo(() => sliceCatalogPage(sortedBooks, catalogPage), [sortedBooks, catalogPage]);
  const fullListMatches = useMemo(() => {
    const term = fullListSearch.trim().toLocaleLowerCase("ko");
    if (!term) return allBooks ?? [];
    return (allBooks ?? []).filter(book =>
      book.title.toLocaleLowerCase("ko").includes(term) || book.author.toLocaleLowerCase("ko").includes(term));
  }, [allBooks, fullListSearch]);
  const fullListResults = useMemo(
    () => sliceCatalogPage(fullListMatches, fullListPage, FULL_LIST_PAGE_SIZE),
    [fullListMatches, fullListPage],
  );
  const hasSearch = search.trim().length > 0;
  const changeCatalogPage = (next: number) => {
    setCatalogPage(next);
    requestAnimationFrame(() => document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const chooseGenre = (next: typeof genre) => {
    setGenre(next);
    setForeignRegion("all");
    setForeignAuthor("");
    setCatalogPage(0);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const term = searchInput.trim();
    setSearchInput(term);
    setSearch(term);
    setCatalogPage(0);
    if (term) chooseGenre(undefined); // Search the entire library, not a stale category.
  };
  const clearSearch = () => {
    setSearchInput("");
    setSearch("");
    setCatalogPage(0);
  };

  return (
    <div className="premium-library min-h-screen">
      {/* Keep primary reading destinations together; account/help actions stay secondary. */}
      <header className="library-header">
        <div className="container library-header-inner">
          <Link href="/" className="library-brand">
            <img src={BRAND_LOGO_URL} alt="" />
            <h1 className="library-brand-title">명작무료책방</h1>
          </Link>
          <nav className="library-main-nav" aria-label="책방 주요 메뉴">
            <a href="#catalog" className="library-main-link library-main-link-featured">
              <BookOpen className="h-4 w-4" /> 도서 보기
            </a>
            <Link href="/bookshelf" className="library-main-link">
              <Library className="h-4 w-4" /> 내 책장
            </Link>
            <Link href="/community" className="library-main-link">
              <MessageSquare className="h-4 w-4" /> 독자마당
            </Link>
            <a href={GAME_SITE_URL} target="_blank" rel="noopener noreferrer" className="library-main-link">
              <Gamepad2 className="h-4 w-4" /> 무료게임
            </a>
            <a href={SHOPPING_SITE_URL} target="_blank" rel="noopener noreferrer" className="library-main-link">
              <ShoppingBag className="h-4 w-4" /> 쇼핑
            </a>
          </nav>
          <div className="library-account-nav">
            {isAuthenticated ? (
              <Button variant="ghost" size="sm" onClick={() => logout()}>
                <LogOut className="h-4 w-4" /> 로그아웃
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => navigate(getSupabaseLoginRoute(navigator.userAgent))}>
                <LogIn className="h-4 w-4" /> 로그인 · 가입
              </Button>
            )}
            {isAuthenticated && user?.role === "admin" && (
              <Button variant="ghost" size="sm" asChild>
                <Link href="/admin"><Settings className="h-4 w-4" /> 관리</Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Hero and primary search keep title/author search behavior unchanged. */}
      <section className="container library-hero-wrap" aria-label="명작무료책방 소개와 도서 검색">
        <div className="library-hero">
          <p className="library-kicker">KOREA LITERATURE LIBRARY · FREE TO READ</p>
          <h2>좋은 책을 읽는 즐거움,<br />누구에게나 무료로.</h2>
          <p className="library-hero-intro">
            한국문학과 세계문학의 명작을 읽고, 듣고, 다시 만나는 문학 도서관입니다.<br className="hidden sm:block" />
            회원가입 없이 바로 책을 펼쳐 보세요.
          </p>
          <form onSubmit={handleSearch} role="search" className="library-search-form">
            <div className="library-search-field">
              <Input
                aria-label="제목 또는 작가명 검색"
                maxLength={100}
                placeholder="책 제목이나 작가 이름으로 검색"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
            {(searchInput || hasSearch) && (
              <Button type="button" variant="ghost" size="sm" className="library-clear" onClick={clearSearch} aria-label="검색어 지우기" title="검색어 지우기">
                <X className="h-4 w-4" />
              </Button>
            )}
            <Button type="submit" className="library-search-submit" aria-label="도서 검색">
              <Search className="h-4 w-4" /> 검색
            </Button>
          </form>
          <div className="library-hero-bottom">
            <span>무료 열람 · 다양한 문학 작품 · 모바일 편리한 읽기</span>
            <a href="#catalog">작품 둘러보기 ↓</a>
          </div>
        </div>
      </section>

      {/* Easy-to-recognize category navigation. */}
      <section className="container library-explore" aria-label="도서 분야 선택">
        <div className="library-section-heading">
          <div>
            <p className="library-eyebrow">DISCOVER THE CLASSICS</p>
            <h2 className="library-section-title">읽고 싶은 분야를 골라보세요</h2>
          </div>
          <Button variant="outline" className="min-h-11 border-[#c9d0c4] bg-[#fffdf8] text-[#315c4c] hover:bg-[#edf0e7]" onClick={() => { setFullListSearch(""); setFullListPage(0); setShowBookList(true); }} aria-label="전체 도서 목록 열기">
            <List className="h-4 w-4" />
            전체목록 ({getBookCountLabel(allBooks, allBooksError)})
          </Button>
        </div>
        <div className="library-category-buttons" role="group" aria-label="도서 대분류">
          {GENRES.map((g) => (
            <button type="button" key={g.label} onClick={() => chooseGenre(g.value)} aria-pressed={genre === g.value}>
              {g.label}
            </button>
          ))}
        </div>
        {genre === "foreign" && (
          <div className="library-foreign-filters">
            <p className="library-foreign-help">국가별로 골라보고, 작가를 선택해 작품을 더 쉽게 찾으세요.</p>
            <div className="library-category-buttons library-country-buttons" role="group" aria-label="해외문학 국가 선택">
              {FOREIGN_REGIONS.map(item => {
                const count = item.value === "all"
                  ? (books?.length ?? 0)
                  : (books ?? []).filter(book => getForeignRegion(book.author) === item.value).length;
                return (
                  <button key={item.value} type="button" aria-pressed={foreignRegion === item.value}
                    onClick={() => { setForeignRegion(item.value); setForeignAuthor(""); setCatalogPage(0); }}>
                    {item.label}{books && <span className="library-country-count"> {count}</span>}
                  </button>
                );
              })}
            </div>
            <label className="library-author-picker">
              <span>작가별 찾기</span>
              <select aria-label="해외문학 작가 선택" value={effectiveForeignAuthor}
                onChange={event => { setForeignAuthor(event.target.value); setCatalogPage(0); }}>
                <option value="">모든 작가</option>
                {foreignAuthors.map(author => <option key={author} value={author}>{author}</option>)}
              </select>
            </label>
            <p className="library-foreign-note">국가가 명확하지 않은 작가는 ‘기타 국가’에서 찾을 수 있습니다.</p>
          </div>
        )}
        {genre === "creative" && (
          <div className="library-subgenre">
            <p className="mb-3 text-sm text-[#526c5d]">회원들이 직접 쓴 작품입니다. 누구나 무료로 읽을 수 있습니다.</p>
            <div className="library-category-buttons" role="group" aria-label="창작 작품 장르">
              <button type="button" aria-pressed={creativeGenre === undefined} onClick={() => { setCreativeGenre(undefined); setCatalogPage(0); }}>전체</button>
              {CREATIVE_GENRES.map((item) => (
                <button type="button" key={item.value} aria-pressed={creativeGenre === item.value} onClick={() => { setCreativeGenre(item.value); setCatalogPage(0); }}>
                  {item.label}
                </button>
              ))}
            </div>
            <Button size="sm" className="mt-3 min-h-11 bg-[#315c4c] hover:bg-[#254b3b]" asChild>
              <Link href="/creative"><PenLine className="h-4 w-4" /> 내 작품 올리기 · 내 작품 관리</Link>
            </Button>
          </div>
        )}
      </section>

      <section id="catalog" className="container library-catalog" aria-label="도서 목록">
        <div className="library-catalog-bar">
          <div>
            <p className="library-eyebrow">YOUR READING JOURNEY</p>
            <h2 className="library-section-title">문학 작품 둘러보기</h2>
            <p role="status" aria-live="polite" className="mt-2 text-sm text-[#63736a]">
              {isLoading ? "도서를 불러오는 중입니다." : booksError ? "도서 목록을 불러오지 못했습니다." : sortedBooks.length + "권의 도서" + (hasSearch ? " · “" + search + "” 검색 결과" : "")}
              {!isLoading && !booksError && sortedBooks.length > 0 && " · " + (pagedBooks.start + 1) + "–" + pagedBooks.end + "권 표시"}
            </p>
            <p className="library-listening-guide">책 읽기: 본문과 뷰어 낭독 이용 · 오디오북: 별도 녹음 콘텐츠</p>
          </div>
          <label className="library-sort">
            <span>정렬</span>
            <select aria-label="도서 정렬" value={sortOrder} onChange={(e) => { setSortOrder(e.target.value as CatalogSortOrder); setCatalogPage(0); }}>
              <option value="default">기본순</option>
              <option value="title">제목 가나다순</option>
              <option value="author">작가 가나다순</option>
            </select>
          </label>
        </div>

        {isLoading ? (
          <div className="library-book-grid" role="status" aria-label="도서 목록 불러오는 중">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="aspect-[3/4] animate-pulse rounded-xl bg-[#e9e3d6]" />
            ))}
          </div>
        ) : booksError ? (
          <div className="rounded-xl border border-[#dfd8c9] bg-[#fffdf8] py-16 text-center text-[#63736a]">
            <BookOpen className="mx-auto mb-4 h-10 w-10 opacity-50" />
            <p className="mb-3 font-semibold">도서 목록을 불러오지 못했습니다.</p>
            <p className="mb-5 text-sm">잠시 후 다시 시도해 주세요.</p>
            <Button variant="outline" className="min-h-11" onClick={() => refetchBooks()}>다시 불러오기</Button>
          </div>
        ) : sortedBooks.length > 0 ? (
          <div className="library-paged-results">
            {shelfNotice && (
              <p role="status" aria-live="polite" className="library-shelf-notice">{shelfNotice}</p>
            )}
            <div className="library-book-grid">
            {pagedBooks.items.map((book) => {
              const isSaved = (isLoggedIn && serverShelfIds.has(book.id)) || localShelfIds.has(book.id);
              return (
              <article key={book.id} className="library-book-card">
                <Link href={"/read/" + book.id} className="library-book-cover-link" aria-label={book.title + " 책 읽기"}>
                  <div className="library-book-cover" data-genre={book.genre}>
                    {book.coverUrl ? (
                      <img className="library-cover-art" src={book.coverUrl} alt="" loading="lazy" />
                    ) : (
                      <>
                        <span className="library-cover-kicker" aria-hidden="true">명작무료책방 · {book.genre === "classic" ? "고전" : book.genre === "modern" ? "현대" : book.genre === "creative" ? "창작" : "세계문학"}</span>
                        <span className="library-cover-main" aria-hidden="true">
                          <span className="library-cover-title">{book.title}</span>
                          <span className="library-cover-divider" />
                          <span className="library-cover-author">{book.author}</span>
                        </span>
                        <span className="library-cover-kicker" aria-hidden="true">KOREALIB · FREE BOOKS</span>
                      </>
                    )}
                  </div>
                </Link>
                <div className="library-book-body">
                  <p className="library-book-tag">
                    {book.genre === "classic" ? "고전문학" : book.genre === "modern" ? "한국 현대문학" : book.genre === "creative" ? "회원 창작" : "해외문학"}
                    {book.genre === "creative" && book.creativeGenre ? " · " + CREATIVE_GENRE_LABELS[book.creativeGenre] : ""}
                  </p>
                  <h3 className="library-book-name">{book.title}</h3>
                  <p className="library-book-author">{book.author}</p>
                  {book.description && <p className="library-book-description">{book.description}</p>}
                </div>
                <div
                  className="library-book-actions"
                  data-action-count={2 + Number(Boolean(book.youtubeUrl)) + Number(Boolean(book.webtoonUrl))}
                  aria-label={book.title + " 이용 방법"}
                >
                    <button
                      type="button"
                      className="library-shelf-button"
                      data-saved={isSaved ? "true" : "false"}
                      aria-pressed={isSaved}
                      aria-label={book.title + (isSaved ? " 내 책장에서 빼기" : " 내 책장에 담기")}
                      disabled={shelfPendingId === book.id}
                      onClick={() => void toggleBookShelf(book)}
                    >
                      {isSaved ? <BookmarkCheck className="h-4 w-4" aria-hidden="true" /> : <Bookmark className="h-4 w-4" aria-hidden="true" />}
                      {isSaved ? "담김" : "담기"}
                    </button>
                    <Link href={"/read/" + book.id} className="library-read-button">
                      <BookOpen className="h-4 w-4" /> 책 읽기
                    </Link>
                    {book.youtubeUrl && (
                      <a href={book.youtubeUrl} target="_blank" rel="noopener noreferrer" className="library-audiobook-button" aria-label={book.title + " 외부 오디오북 열기"}>
                        <Headphones className="h-4 w-4" /> 오디오북
                      </a>
                    )}
                    {book.webtoonUrl && (
                      <a href={book.webtoonUrl} target="_blank" rel="noopener noreferrer" aria-label={book.title + " 웹툰 보기"}>
                        <Palette className="h-4 w-4" /> 웹툰
                      </a>
                    )}
                </div>
              </article>
              );
            })}
            </div>
            {pagedBooks.pageCount > 1 && (
              <nav className="library-page-nav" aria-label="도서 목록 페이지 이동">
                <Button type="button" variant="outline" className="min-h-11"
                  disabled={pagedBooks.page === 0}
                  onClick={() => changeCatalogPage(pagedBooks.page - 1)}>
                  이전 목록
                </Button>
                <label className="library-page-chooser">
                  <span>페이지</span>
                  <select aria-label="도서 목록 페이지 선택" value={pagedBooks.page}
                    onChange={e => changeCatalogPage(Number(e.target.value))}>
                    {Array.from({ length: pagedBooks.pageCount }, (_, i) =>
                      <option key={i} value={i}>{i + 1} / {pagedBooks.pageCount}</option>)}
                  </select>
                </label>
                <Button type="button" className="min-h-11 bg-[#315c4c] hover:bg-[#254b3b]"
                  disabled={pagedBooks.page >= pagedBooks.pageCount - 1}
                  onClick={() => changeCatalogPage(pagedBooks.page + 1)}>
                  다음 도서 목록 보기
                </Button>
              </nav>
            )}
            <p className="library-page-note">한 번에 {CATALOG_PAGE_SIZE}권씩 표시합니다. 페이지를 바꿔도 나머지 도서는 그대로 보관됩니다.</p>
          </div>
        ) : shouldShowEmptyBooks(books, booksError) || (books && sortedBooks.length === 0) ? (
          <div role="status" className="rounded-xl border border-[#dfd8c9] bg-[#fffdf8] py-16 text-center text-[#63736a]">
            <BookOpen className="mx-auto mb-4 h-10 w-10 opacity-50" />
            <p className="font-semibold">
              {hasSearch ? "검색 결과가 없습니다." : genre === "foreign" ? "선택한 국가나 작가에 등록된 도서가 없습니다." : genre ? "선택한 분류에 등록된 도서가 없습니다." : "등록된 도서가 없습니다."}
            </p>
            {(hasSearch || genre === "foreign") && (
              <div className="mt-4 space-y-3">
                <p className="text-sm">다른 제목이나 작가를 검색하거나 분류를 바꿔보세요.</p>
                <Button variant="outline" className="min-h-11" onClick={() => {
                  clearSearch(); chooseGenre(undefined);
                }}>전체 도서 보기</Button>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* Donation Modal */}
      {showDonation && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50" onClick={() => setShowDonation(false)}>
          <div role="dialog" aria-label="후원 안내" className="bg-[#fffdf8] rounded-xl p-6 max-w-md w-full mx-4 shadow-xl max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-xl font-bold font-serif mb-4 text-foreground">후원 안내</h3>
            {donation ? (
              <div className="space-y-3 text-sm">
                {donation.description && <p className="text-foreground">{donation.description}</p>}
                {donation.bankName && (
                  <div className="bg-secondary p-3 rounded">
                    <p className="font-medium">입금 정보</p>
                    <p>{donation.bankName} {donation.accountNumber}</p>
                    <p>예금주: {donation.accountHolder}</p>
                  </div>
                )}
                {donation.email && <p className="text-muted-foreground">이메일: {donation.email}</p>}
                {donation.representative && <p className="text-muted-foreground">대표: {donation.representative}</p>}
                {donation.closingMessage && <p className="text-foreground mt-3 italic">{donation.closingMessage}</p>}
                {donation.legalNotice && <p className="text-xs text-muted-foreground mt-3">{donation.legalNotice}</p>}
              </div>
            ) : (
              <p className="text-muted-foreground">후원 정보를 불러오는 중...</p>
            )}
            <Button variant="outline" className="w-full mt-4" onClick={() => setShowDonation(false)}>
              닫기
            </Button>
          </div>
        </div>
      )}

      {/* Book List Modal */}
      {showBookList && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50" onClick={() => setShowBookList(false)}>
          <div role="dialog" aria-label="전체 도서 목록" className="bg-[#fffdf8] rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h3 className="text-lg font-bold font-serif text-foreground">전체 목록 <span className="text-sm font-normal text-muted-foreground">({getBookCountLabel(allBooks, allBooksError)}{allBooksError ? "" : "권"})</span></h3>
              <button onClick={() => setShowBookList(false)} aria-label="전체 도서 목록 닫기" className="p-2 hover:bg-secondary rounded">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 border-b border-[#e6dfd1]">
              <Input aria-label="전체 목록 제목 또는 작가 검색"
                placeholder="전체 목록에서 제목·작가 찾기" value={fullListSearch}
                onChange={e => { setFullListSearch(e.target.value); setFullListPage(0); }}
                className="min-h-11" />
              <p role="status" className="mt-2 text-xs text-[#526c5d]">
                {allBooksError ? "목록을 불러오지 못했습니다." : !allBooks ? "불러오는 중…" :
                  fullListMatches.length + "권 · " + (fullListMatches.length ? (fullListResults.start + 1) + "–" + fullListResults.end + "권 표시" : "결과 없음")}
              </p>
            </div>
            <div ref={fullListScrollRef} data-testid="full-list-scroll" className="overflow-y-auto p-3">
              {allBooksError ? (
                <div className="text-center py-8 text-muted-foreground">
                  <p className="mb-4">전체 목록을 불러오지 못했습니다.</p>
                  <Button variant="outline" size="sm" onClick={() => refetchAllBooks()}>다시 불러오기</Button>
                </div>
              ) : allBooks && allBooks.length > 0 ? (
                fullListMatches.length > 0 ? <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {fullListResults.items.map((book) => {
                    const genreColor = book.genre === "classic"
                      ? "bg-amber-50 border-amber-200 hover:bg-amber-100"
                      : book.genre === "modern"
                      ? "bg-emerald-50 border-emerald-200 hover:bg-emerald-100"
                      : book.genre === "creative"
                      ? "bg-violet-50 border-violet-200 hover:bg-violet-100"
                      : "bg-sky-50 border-sky-200 hover:bg-sky-100";
                    return (
                      <Link
                        key={book.id}
                        href={`/read/${book.id}`}
                        className={`flex flex-col items-center justify-center p-3 rounded-md border text-center transition-colors ${genreColor}`}
                        onClick={() => setShowBookList(false)}
                      >
                        <span className="font-semibold text-foreground text-sm leading-tight line-clamp-2">{book.title}</span>
                        <span className="text-xs text-muted-foreground mt-1">{book.author}</span>
                      </Link>
                    );
                  })}
                </div> : <p className="py-8 text-center text-sm text-[#526c5d]">일치하는 책이 없습니다. 검색어를 바꿔보세요.</p>
              ) : shouldShowEmptyBooks(allBooks, allBooksError) ? (
                <p className="text-center py-8 text-muted-foreground">등록된 도서가 없습니다.</p>
              ) : <p className="text-center py-8 text-muted-foreground">도서 목록을 불러오는 중입니다.</p>}
            </div>
            {fullListResults.pageCount > 1 && !allBooksError && (
              <nav aria-label="전체 도서 목록 페이지 이동" className="library-modal-pages">
                <Button type="button" variant="outline" size="sm" className="min-h-11"
                  disabled={fullListResults.page === 0}
                  onClick={() => setFullListPage(fullListResults.page - 1)}>이전 목록</Button>
                <label className="flex items-center gap-1 text-sm">
                  <span>페이지</span>
                  <select aria-label="전체 목록 페이지 선택" className="min-h-11 rounded-lg border px-2"
                    value={fullListResults.page}
                    onChange={e => setFullListPage(Number(e.target.value))}>
                    {Array.from({ length: fullListResults.pageCount }, (_, i) =>
                      <option key={i} value={i}>{i + 1} / {fullListResults.pageCount}</option>)}
                  </select>
                </label>
                <Button type="button" variant="outline" size="sm" className="min-h-11"
                  disabled={fullListResults.page >= fullListResults.pageCount - 1}
                  onClick={() => setFullListPage(fullListResults.page + 1)}>다음 목록</Button>
              </nav>
            )}
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="library-footer">
        <div className="container flex flex-col items-center gap-1 py-6 text-center text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            <button type="button" className="min-h-11 font-semibold underline hover:text-[#315c4c]" onClick={() => setShowDonation(true)}>책방 후원 안내</button>
            <Link href="/privacy" className="underline hover:text-foreground">개인정보처리방침</Link>
            <Link href="/privacy#account-deletion" className="underline hover:text-foreground">회원 탈퇴·정보 삭제</Link>
            <a href="mailto:idopublishingcompan@gmail.com" className="underline hover:text-foreground">문의 idopublishingcompan@gmail.com</a>
          </div>
          <p>© 이도 출판 · 명작무료책방</p>
        </div>
      </footer>

    </div>
  );
}
