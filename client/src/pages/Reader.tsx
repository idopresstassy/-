import "@/styles/readingSurfaces.css";
import { browserUuid } from "@/lib/browserUuid";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { useRoute, useLocation } from "wouter";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ChevronLeft,
  ChevronRight,
  Settings,
  Bookmark,
  Type,
  Sun,
  Moon,
  Coffee,
  Loader2,
  Columns,
  Smartphone,
  ArrowLeft,
  Download,
  Check,
  List,
  BookOpen,
  X,
  Volume2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  MessageSquare,
} from "lucide-react";
import { useOfflineCache } from "@/hooks/useOfflineCache";
import { cleanReaderAudioText, collectPageAudioSentences, collectBookAudioSentences, collectFollowingAudioSentences, measureReaderAudioLayout, splitReaderParagraph, type ReaderAudioSentence } from "@/lib/readerAudioText";
import { ReaderAudioPosition } from "@/lib/readerAudioPosition";
import { scheduleReaderAudioPreparation } from "@/lib/readerAudioScheduling";
import { ReaderAudioPlayback, type ReaderAudioBatch } from "@/lib/readerAudioPlayback";
import { NativeReaderAudioPlayback, nativeNarrationBridge } from "@/lib/readerNativeAudio";
import { retrySelectedNarrator } from "@/lib/readerNarratorRetry";

import { readReaderPreferences, saveReaderPreferences, type ReaderTheme as Theme } from "@/lib/readerPreferences";
import { captureReadingAnchor, pageForReadingAnchor, type ReadingAnchor } from "@/lib/readerReadingAnchor";

const THEME_CLASSES = {
  light: "bg-[#fdfbf7] text-gray-900",
  dark: "bg-gray-900 text-gray-100",
  sepia: "bg-[#f4ecd8] text-[#5b4636]",
  eink: "bg-[#FFFFFF] text-[#000000]",
} as const;

export default function Reader() {
  // FIXED: route path matches App.tsx "/read/:id"
  const [, params] = useRoute("/read/:id");
  const [, navigate] = useLocation();
  const bookId = params?.id ? Number(params.id) : 0;
  const { user, loading: authLoading } = useAuth();

  // Fetch book data
  const { data: book, isLoading: bookLoading, error: bookError, refetch: refetchBook } = trpc.books.getById.useQuery(
    { id: bookId },
    { enabled: bookId > 0, retry: false, trpc: { abortOnUnmount: true } }
  );

  // Prefer the verified Supabase mirror. Legacy Google Docs fetching remains
  // a fallback for books not yet synchronized (or when no mirror exists).
  const { data: gdriveData, isLoading: gdriveLoading, isError: gdriveError, refetch: retryGdrive } =
    trpc.books.fetchGoogleDriveContent.useQuery(
      { url: book?.googleDriveUrl || "" },
      { enabled: !!book?.googleDriveUrl && !book?.content?.trim(), retry: false, trpc: { abortOnUnmount: true } }
    );

  // Reading progress
  const { data: savedProgress, isLoading: savedProgressLoading } = trpc.progress.get.useQuery(
    { bookId },
    { enabled: bookId > 0 && !!user }
  );
  const saveProgressMutation = trpc.progress.save.useMutation();
  const recordBookViewMutation = trpc.bookViews.record.useMutation();
  const bookViewRecorded = useRef(false);

  // 로그인 여부와 관계없이 도서 열람을 누적 인기 순위에 반영한다.
  // 같은 브라우저가 같은 도서를 새로고침해도 한 번만 기록한다.
  useEffect(() => {
    if (authLoading || !book || !bookId || bookViewRecorded.current) return;

    const viewerKey = "book_reader_id";
    let viewerId = localStorage.getItem(viewerKey);
    if (!viewerId) {
      viewerId = browserUuid();
      localStorage.setItem(viewerKey, viewerId);
    }

    const bookViewKey = `book_view_${bookId}`;
    if (localStorage.getItem(bookViewKey)) {
      bookViewRecorded.current = true;
      return;
    }

    bookViewRecorded.current = true;
    recordBookViewMutation.mutate(
      { bookId, viewerId },
      {
        onSuccess: () => localStorage.setItem(bookViewKey, "1"),
        onError: () => {
          bookViewRecorded.current = false;
        },
      }
    );
  }, [authLoading, book, bookId, recordBookViewMutation]);

  // Bookmarks
  const { data: userBookmarks } = trpc.bookmarks.list.useQuery(
    { bookId },
    { enabled: bookId > 0 && !!user }
  );
  const addBookmarkMutation = trpc.bookmarks.add.useMutation();
  const removeBookmarkMutation = trpc.bookmarks.remove.useMutation();
  const utils = trpc.useUtils();

  const adminRetry = useRef("");
  useEffect(() => {
    const key = user?.id + ":" + bookId;
    if (bookId > 0 && user?.role === "admin" && bookError?.data?.code === "NOT_FOUND" && adminRetry.current !== key) {
      adminRetry.current = key;
      void refetchBook();
    }
  }, [bookId, user?.id, user?.role, bookError?.data?.code, refetchBook]);

  // Determine content (offline fallback handled below after useOfflineCache)
  const [offlineBook, setOfflineBook] = useState<{ content: string; title: string; author: string } | null>(null);

  const content = useMemo(() => {
    if (book?.content?.trim()) return book.content;
    if (gdriveData?.content) return gdriveData.content;
    if (offlineBook?.content) return offlineBook.content;
    return "";
  }, [gdriveData, book, offlineBook]);

  const lines = useMemo(
    () => content.split("\n").filter((l) => l.trim()),
    [content]
  );
  const displaySentences = useMemo(() => {
    let nextId = 0;
    return lines.map((line) => splitReaderParagraph(line).map((displayText) => ({
      id: nextId++, displayText, text: displayText.trim(),
    })));
  }, [lines]);

  // TOC & Study Material
  const [showToc, setShowToc] = useState(false);
  const [showStudyMaterial, setShowStudyMaterial] = useState(false);

  const tocItems = useMemo(() => {
    if (!book?.tableOfContents) return [];
    return book.tableOfContents
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }, [book?.tableOfContents]);

  // 차례 항목에 해당하는 lines 인덱스 매핑
  const tocLineIndices = useMemo(() => {
    if (tocItems.length === 0 || lines.length === 0) return [];
    return tocItems.map((tocItem) => {
      // 차례 제목에서 괄호 안의 한자 등을 제거하고 핵심 키워드 추출
      const cleanItem = tocItem.replace(/\s*\(.*?\)\s*/g, "").trim();
      // lines에서 해당 제목이 포함된 줄을 찾음
      const idx = lines.findIndex((line) => {
        const cleanLine = line.replace(/\s*\(.*?\)\s*/g, "").trim();
        return cleanLine.includes(cleanItem) || cleanItem.includes(cleanLine.slice(0, 5));
      });
      return idx >= 0 ? idx : -1;
    });
  }, [tocItems, lines]);

  // State
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [isReady, setIsReady] = useState(false);

  const [currentPage, setCurrentPage] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [audioRequest, setAudioRequest] = useState<{ page: number; sentenceId: number | null; nonce: number } | null>(null);
  const [audioActiveSentenceId, setAudioActiveSentenceId] = useState<number | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);


  const [isAudioLoading, setIsAudioLoading] = useState(false);
  const [audioSpeed, setAudioSpeed] = useState(0.8);
  const audioElementRef = useRef<HTMLAudioElement>(null);
  const audioPlayerRef = useRef<ReaderAudioPlayback | NativeReaderAudioPlayback | null>(null);
  const [audioPlaybackError, setAudioPlaybackError] = useState<string | null>(null);
  const audioProgressKey = `reader_audio_progress_${bookId}`;
  const audioMutation = trpc.readerAudio.getOrCreate.useMutation();
  const audioRequestCacheRef = useRef(new Map<string, ReturnType<typeof audioMutation.mutateAsync>>());
  const preloadedAudioRef = useRef(new Map<string, HTMLAudioElement>());
  const audioCacheKey = useCallback((item: ReaderAudioSentence) =>
    String(bookId) + ":" + item.pageNumber + ":" + item.sentenceNumber + ":" + item.text, [bookId]);
  const invalidateReaderAudio = useCallback((item: ReaderAudioSentence) => {
    const key = audioCacheKey(item);
    audioRequestCacheRef.current.delete(key);
    const audio = preloadedAudioRef.current.get(key);
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      preloadedAudioRef.current.delete(key);
    }
  }, [audioCacheKey]);
  const requestReaderAudio = useCallback((item: ReaderAudioSentence) => {
    const key = audioCacheKey(item);
    const cache = audioRequestCacheRef.current;
    let request = cache.get(key);
    if (!request) {
      request = audioMutation.mutateAsync({
        bookId, pageNumber: item.pageNumber, sentenceNumber: item.sentenceNumber, text: item.text,
      });
      cache.set(key, request);
      // A temporary service error must be retried on the next listening attempt.
      void request.then((result) => {
        if (result.fallback && cache.get(key) === request) cache.delete(key);
      }, () => { if (cache.get(key) === request) cache.delete(key); });
      while (cache.size > 20) {
        const oldestKey = cache.keys().next().value;
        if (!oldestKey || oldestKey === key) break;
        cache.delete(oldestKey);
        const oldAudio = preloadedAudioRef.current.get(oldestKey);
        if (oldAudio) {
          oldAudio.pause();
          oldAudio.removeAttribute("src");
          oldAudio.load();
          preloadedAudioRef.current.delete(oldestKey);
        }
      }
    }
    return request;
  }, [audioCacheKey, audioMutation.mutateAsync, bookId]);
  const prepareReaderAudio = useCallback(async (item: ReaderAudioSentence) => {
    const key = audioCacheKey(item);
    const result = await requestReaderAudio(item);
    if (!result.fallback && !preloadedAudioRef.current.has(key)) {
      const preload = new Audio();
      preload.preload = "auto";
      preload.src = result.audioUrl;
      preload.load();
      preloadedAudioRef.current.set(key, preload);
    }
    return result;
  }, [audioCacheKey, requestReaderAudio]);
  const [isTwoPageMode, setIsTwoPageMode] = useState(false);
  const [stride, setStride] = useState(0);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);

  const [preferences] = useState(() => readReaderPreferences());
  const [fontSize, setFontSize] = useState(preferences.fontSize);
  const [lineHeight, setLineHeight] = useState(preferences.lineHeight);
  const [theme, setTheme] = useState<Theme>(preferences.theme);
  const [showSettings, setShowSettings] = useState(false);
  const [readMode, setReadMode] = useState<"page" | "scroll">(preferences.readMode);

  // E-ink 모드에서는 애니메이션 비활성화
  const isEinkMode = theme === "eink";

  const [hasRestoredProgress, setHasRestoredProgress] = useState(false);

  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntil = useRef(0);
  const pendingReadingAnchor = useRef<ReadingAnchor | null>(null);
  const captureBeforeResize = useRef(() => {});
  const measuredSize = useRef("");

  useEffect(() => {
    saveReaderPreferences({ theme, fontSize, lineHeight, readMode });
  }, [theme, fontSize, lineHeight, readMode]);

  // Offline cache
  const { cacheBook, isBookCached, removeCachedBook, getCachedBook } = useOfflineCache();

  // Try loading from offline cache if network fails
  useEffect(() => {
    if (bookId > 0 && !bookLoading && !book && !gdriveData) {
      getCachedBook(bookId).then((cached) => {
        if (cached) {
          setOfflineBook({ content: cached.content, title: cached.title, author: cached.author });
        }
      });
    }
  }, [bookId, bookLoading, book, gdriveData, getCachedBook]);
  const [isCached, setIsCached] = useState(false);
  const [isCaching, setIsCaching] = useState(false);

  const GAP_SIZE = 40;

  // Check if book is cached offline
  useEffect(() => {
    if (bookId > 0) {
      isBookCached(bookId).then(setIsCached);
    }
  }, [bookId, isBookCached]);

  const addToShelfMutation = trpc.bookshelf.add.useMutation();
  const removeFromShelfMutation = trpc.bookshelf.remove.useMutation();

  const handleOfflineSave = async () => {
    if ((!book && !offlineBook) || !content) return;
    setIsCaching(true);
    try {
      const title = book?.title || offlineBook?.title || "";
      const author = book?.author || offlineBook?.author || "";
      await cacheBook(bookId, content, title, author);
      // Also add to server bookshelf if logged in
      if (user) {
        try {
          await addToShelfMutation.mutateAsync({ bookId });
        } catch (e) {
          // Server save is optional, don't block offline save
        }
      }
      setIsCached(true);
    } catch (e) {
      console.error("Failed to cache book:", e);
    }
    setIsCaching(false);
  };

  const handleOfflineRemove = async () => {
    setIsCaching(true);
    await removeCachedBook(bookId);
    // Also remove from server bookshelf if logged in
    if (user) {
      try {
        await removeFromShelfMutation.mutateAsync({ bookId });
      } catch (e) {}
    }
    setIsCached(false);
    setIsCaching(false);
  };

  // Content is still loading from server
  const isContentLoading =
    bookLoading || (!!book?.googleDriveUrl && gdriveLoading);

  const missingText = !isContentLoading && !lines.length && !!book;

  // Fully ready to show content (measured + content loaded)
  const isFullyReady = isReady && !isContentLoading && lines.length > 0;

  // Measure container - the key to preventing overflow
  const measure = useCallback(() => {
    if (!containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const clientWidth = Math.floor(rect.width);
    const clientHeight = Math.floor(rect.height);

    if (clientWidth <= 0 || clientHeight <= 0) return;

    const margin = clientWidth > 768 ? 48 : 32;
    let availableWidth = clientWidth - margin * 2;

    const isTwoPage = !isEinkMode && availableWidth > 800;
    setIsTwoPageMode(isTwoPage);

    if (isTwoPage) {
      const colWidth = Math.floor((availableWidth - GAP_SIZE) / 2);
      availableWidth = colWidth * 2 + GAP_SIZE;
    }

    const size = `${availableWidth}:${clientHeight}`;
    if (measuredSize.current && measuredSize.current !== size) captureBeforeResize.current();
    measuredSize.current = size;
    setDimensions(prev => prev.width === availableWidth && prev.height === clientHeight
      ? prev : { width: availableWidth, height: clientHeight });
    setIsReady(true);
  }, [isEinkMode]);

  const [layoutDelayed, setLayoutDelayed] = useState(false);
  useEffect(() => {
    if (isReady || isContentLoading || !lines.length) return;
    // Some e-readers initially report zero size and lack ResizeObserver.
    measure();
    let attempts = 0;
    const timer = setInterval(() => {
      measure();
      if (++attempts >= 20) {
        clearInterval(timer);
        setLayoutDelayed(true);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [measure, isReady, isContentLoading, lines.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let resizeTimer: ReturnType<typeof setTimeout>;
    let previousSize = "";
    const handleResize = () => {
      const rect = container.getBoundingClientRect();
      const size = `${Math.floor(rect.width)}:${Math.floor(rect.height)}`;
      if (size === previousSize) return;
      previousSize = size;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(measure, 100);
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null;
    observer?.observe(container);
    window.addEventListener("resize", handleResize);
    handleResize();
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", handleResize);
      clearTimeout(resizeTimer);
    };
  }, [measure, isReady, readMode, isContentLoading]);

  // Column dimensions - strictly within viewport
  const columnDimensions = useMemo(() => {
    if (!isReady) return { colWidth: 0, colHeight: 0 };

    const availableWidth = dimensions.width;
    const colWidth = isTwoPageMode
      ? Math.floor((availableWidth - GAP_SIZE) / 2)
      : Math.floor(availableWidth);

    // Match original: subtract vertical padding from height
    const verticalPadding = isTwoPageMode ? 80 : 40;
    const colHeight = Math.floor(dimensions.height - verticalPadding - 20);

    return { colWidth, colHeight };
  }, [isReady, dimensions, isTwoPageMode]);

  // Reset containerWidth when layout changes
  useEffect(() => {
    setContainerWidth(null);
  }, [dimensions, fontSize, lineHeight, lines, isTwoPageMode, isEinkMode, readMode]);

  // Calculate columns and pages
  useEffect(() => {
    if (
      !isReady || readMode !== "page" ||
      !contentRef.current ||
      dimensions.width === 0 ||
      lines.length === 0
    )
      return;

    const timer = setTimeout(() => {
      if (contentRef.current) {
        const scrollWidth = contentRef.current.scrollWidth;
        const { colWidth } = columnDimensions;

        const estimatedColumns = Math.round(
          (scrollWidth + GAP_SIZE) / (colWidth + GAP_SIZE)
        );

        if (containerWidth === null) {
          const exactWidth =
            estimatedColumns * colWidth + (estimatedColumns - 1) * GAP_SIZE;
          setContainerWidth(exactWidth);
        }

        const columnsPerView = isTwoPageMode ? 2 : 1;
        const finalStride =
          columnsPerView * colWidth + columnsPerView * GAP_SIZE;

        setStride(finalStride);

        const pages = Math.ceil(estimatedColumns / columnsPerView);
        setTotalPages(Math.max(1, pages));

        // Wait for the final column width before restoring a text position.
        if (containerWidth !== null && pendingReadingAnchor.current) {
          const page = pageForReadingAnchor(contentRef.current, pendingReadingAnchor.current, finalStride);
          pendingReadingAnchor.current = null;
          if (page !== null) setCurrentPage(Math.min(page, Math.max(0, pages - 1)));
        } else {
          setCurrentPage((prev) => Math.min(prev, Math.max(0, pages - 1)));
        }
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [
    isReady,
    lines,
    containerWidth,
    columnDimensions,
    isTwoPageMode,
    GAP_SIZE,
    dimensions.width,
    fontSize,
    lineHeight,
    readMode,
    isEinkMode,
  ]);

  // Save progress on page change
  useEffect(() => {
    if (!user || totalPages <= 1 || stride === 0 || !hasRestoredProgress)
      return;
    const timer = setTimeout(() => {
      saveProgressMutation.mutate({
        bookId,
        currentPage,
        totalPages,
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [currentPage, totalPages, stride, user, bookId, hasRestoredProgress]);

  // Wait for the saved-progress request before deciding whether to restore a page.
  // Otherwise its initial undefined data can be mistaken for "no saved progress".
  useEffect(() => {
    if (
      hasRestoredProgress ||
      authLoading ||
      (user && savedProgressLoading) ||
      !contentRef.current ||
      totalPages <= 1 ||
      stride === 0
    )
      return;

    if (user && savedProgress && savedProgress.currentPage > 0) {
      setCurrentPage(Math.min(savedProgress.currentPage, totalPages - 1));
    }
    setHasRestoredProgress(true);
  }, [savedProgress, savedProgressLoading, user, authLoading, totalPages, stride, hasRestoredProgress]);

  // The controller reads current layout/configuration through refs, but never
  // waits for a React render to advance the media queue.
  const audioRuntimeRef = useRef({ bookId, totalPages, stride, audioSpeed, audioProgressKey, readMode,
    title: book?.title ?? "도서 낭독", requestReaderAudio, prepareReaderAudio, invalidateReaderAudio });
  audioRuntimeRef.current = { bookId, totalPages, stride, audioSpeed, audioProgressKey, readMode,
    title: book?.title ?? "도서 낭독", requestReaderAudio, prepareReaderAudio, invalidateReaderAudio };

  const savedAudioPositionRef = useRef("");
  const audioPosition = useMemo(() => new ReaderAudioPosition(
    (row) => audioRuntimeRef.current.readMode === "page"
      ? measureReaderAudioLayout(contentRef.current, audioRuntimeRef.current.stride, row) : null,
    (row, page) => {
      setCurrentPage(page);
      const value = JSON.stringify({ page, sentenceId: row.id });
      const key = audioRuntimeRef.current.audioProgressKey;
      if (savedAudioPositionRef.current === key + value) return;
      try {
        localStorage.setItem(key, value);
        savedAudioPositionRef.current = key + value;
      } catch { /* Storage can be disabled; narration must continue. */ }
    },
  ), []);

  const preserveReadingPosition = useCallback(() => {
    if (readMode !== "page" || (audioActiveSentenceId !== null && audioPosition.following)) return;
    if (!pendingReadingAnchor.current) {
      pendingReadingAnchor.current = captureReadingAnchor(contentRef.current, currentPage, stride);
    }
  }, [readMode, currentPage, stride, audioActiveSentenceId, audioPosition]);
  captureBeforeResize.current = preserveReadingPosition;

  const changeTheme = (next: Theme) => {
    if (next === theme) return;
    if ((next === "eink") !== isEinkMode) preserveReadingPosition();
    if (next === "eink") { setReadMode("page"); setIsTwoPageMode(false); }
    setTheme(next);
  };

  // CSS columns move the text, not the audio. Remeasure the active clip after
  // each layout commit, including paused audio, without restarting playback.
  useLayoutEffect(() => {
    audioPosition.reflow();
  }, [audioPosition, fontSize, lineHeight, columnDimensions, containerWidth,
    stride, readMode, isEinkMode, lines]);

  const browsePausedAudio = useCallback(() => {
    if (!audioPlayerRef.current?.playing) {
      audioPosition.browse();
      setAudioRequest(null);
    }
  }, [audioPosition]);

  const nextPage = useCallback(() => {
    if (currentPage >= totalPages - 1) return;
    browsePausedAudio();
    setCurrentPage((prev) => Math.min(prev + 1, totalPages - 1));
  }, [currentPage, totalPages, browsePausedAudio]);

  const prevPage = useCallback(() => {
    if (currentPage <= 0) return;
    browsePausedAudio();
    setCurrentPage((prev) => Math.max(0, prev - 1));
  }, [currentPage, browsePausedAudio]);

  const getAudioPlayer = useCallback(() => {
    if (audioPlayerRef.current) return audioPlayerRef.current;
    if (!audioElementRef.current) return null;
    const playbackOptions: ConstructorParameters<typeof ReaderAudioPlayback>[0] = {
      audio: audioElementRef.current,
      request: (row) => audioRuntimeRef.current.requestReaderAudio(row),
      preload: (row) => audioRuntimeRef.current.prepareReaderAudio(row),
      nextBatch: (batch: ReaderAudioBatch) => {
        const lastId = batch.rows.slice(-1)[0]?.id;
        if (lastId === undefined) return null;
        const rows = collectFollowingAudioSentences(contentRef.current, audioRuntimeRef.current.stride, lastId);
        return rows.length ? { page: rows[0].pageNumber - 1, rows } : null;
      },
      invalidate: (row) => audioRuntimeRef.current.invalidateReaderAudio(row),
      onCursor: (batch, index) => {
        const row = batch.rows[index];
        setAudioActiveSentenceId(row.id);
        audioPosition.update(row, 0);
        if (!nativeNarrationBridge() && "mediaSession" in navigator && "MediaMetadata" in window) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: audioRuntimeRef.current.title, artist: "명작무료책방", album: "오디오 낭독",
          });
        }
      },
      onProgress: (row, progress) => {
        audioPosition.update(row, progress);
      },
      onState: (state) => {
        setIsAudioPlaying(state.playing);
        setIsAudioLoading(state.loading);
        setAudioPlaybackError(state.error);
        if (!state.playing && !audioPlayerRef.current?.cursor) {
          setAudioActiveSentenceId(null);
          audioPosition.reset();
        }
        // Keep the OS session active while the next MP3 is loading, too.
        if (!nativeNarrationBridge() && "mediaSession" in navigator) navigator.mediaSession.playbackState = state.playing ? "playing" : "paused";
      },
    };
    const bridge = nativeNarrationBridge();
    const player = bridge ? new NativeReaderAudioPlayback(bridge, {
      bookId: audioRuntimeRef.current.bookId,
      title: () => audioRuntimeRef.current.title,
      allRows: () => collectBookAudioSentences(contentRef.current, audioRuntimeRef.current.stride),
      onCursor: playbackOptions.onCursor,
      onProgress: playbackOptions.onProgress,
      onState: playbackOptions.onState,
      onSpeed: setAudioSpeed,
    }) : new ReaderAudioPlayback(playbackOptions);
    player.setSpeed(audioRuntimeRef.current.audioSpeed);
    audioPlayerRef.current = player;
    return player;
  }, []);

  useEffect(() => {
    if (nativeNarrationBridge() && isReady && stride > 0) getAudioPlayer();
  }, [isReady, stride, bookId, getAudioPlayer]);

  const requestAudioPage = useCallback((page: number, sentenceId: number | null = null) => {
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    audioPlayerRef.current?.pause();
    // Ignore old native snapshots while the chosen page is being prepared.
    audioPosition.browse();
    setReadMode("page");
    setCurrentPage(safePage);
    setAudioPlaybackError(null);
    setAudioRequest({ page: safePage, sentenceId, nonce: Date.now() });
  }, [totalPages, audioPosition]);

  const startAudioFromSentence = useCallback((sentenceId: number) => {
    if (readMode === "scroll") {
      requestAudioPage(0, sentenceId);
      return;
    }
    const spans = Array.from(contentRef.current?.querySelectorAll<HTMLElement>("[data-audio-sentence-id]") ?? []);
    const target = spans.find((span) => Number(span.dataset.audioSentenceId) === sentenceId);
    const paragraph = target?.closest<HTMLElement>("[data-line-index]");
    const page = target && paragraph && contentRef.current && stride > 0
      ? Math.floor(Math.max(0, target.getBoundingClientRect().left - contentRef.current.getBoundingClientRect().left) / stride)
      : currentPage;
    requestAudioPage(page, sentenceId);
  }, [readMode, requestAudioPage, stride, currentPage]);

  const pauseAudio = useCallback(() => {
    setAudioRequest(null);
    audioPlayerRef.current?.pause();
  }, []);

  const retryAudioNarrator = useCallback(() => {
    if (!audioPosition.following) { requestAudioPage(currentPage); return; }
    const player = getAudioPlayer();
    if (!player) return;
    retrySelectedNarrator(player, () => {
      audioRequestCacheRef.current.clear();
      for (const audio of preloadedAudioRef.current.values()) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
      preloadedAudioRef.current.clear();
      setAudioPlaybackError(null);
    });
  }, [getAudioPlayer, audioPosition, requestAudioPage, currentPage]);

  const toggleAudioPlayback = useCallback(() => {
    const player = getAudioPlayer();
    if (player?.playing || audioRequest || isAudioLoading) { pauseAudio(); return; }
    if (!audioPosition.following) { requestAudioPage(currentPage); return; }
    if (player?.cursor) {
      player.resume();
      return;
    }
    let saved: { page?: number; sentenceId?: number } = {};
    try { saved = JSON.parse(localStorage.getItem(audioProgressKey) || "{}"); } catch { /* Start from the current page. */ }
    requestAudioPage(Number.isInteger(saved.page) ? Number(saved.page) : currentPage,
      Number.isInteger(saved.sentenceId) ? Number(saved.sentenceId) : null);
  }, [getAudioPlayer, pauseAudio, audioProgressKey, requestAudioPage, currentPage, audioPosition, audioRequest, isAudioLoading]);

  const skipAudioSentence = useCallback((direction: -1 | 1) => {
    const player = getAudioPlayer();
    const cursor = player?.cursor;
    if (!cursor) { requestAudioPage(currentPage); return; }
    audioPosition.follow();
    if (player?.skip(direction)) return;
    if (cursor.batch.page > 0) requestAudioPage(cursor.batch.page - 1, -1);
  }, [getAudioPlayer, currentPage, requestAudioPage, audioPosition]);

  // Expose narration controls to Android Chrome's lock-screen media session.
  // This lets the browser keep the audio session active while the display is off.
  const audioSessionControlsRef = useRef({
    play: () => {},
    pause: () => {},
    previous: () => {},
    next: () => {},
  });
  audioSessionControlsRef.current = {
    play: () => { if (!audioPlayerRef.current?.playing) toggleAudioPlayback(); },
    pause: pauseAudio,
    previous: () => skipAudioSentence(-1),
    next: () => skipAudioSentence(1),
  };

  useEffect(() => {
    if (nativeNarrationBridge() || !("mediaSession" in navigator) || !navigator.mediaSession) return;
    const session = navigator.mediaSession;
    const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try { session.setActionHandler(action, handler); } catch { /* Ignore unsupported media actions. */ }
    };
    setHandler("play", () => audioSessionControlsRef.current.play());
    setHandler("pause", () => audioSessionControlsRef.current.pause());
    setHandler("previoustrack", () => audioSessionControlsRef.current.previous());
    setHandler("nexttrack", () => audioSessionControlsRef.current.next());
    return () => {
      setHandler("play", null);
      setHandler("pause", null);
      setHandler("previoustrack", null);
      setHandler("nexttrack", null);
    };
  }, []);

  const renderAudioLine = useCallback((line: string, lineIndex: number) => (
    <p key={lineIndex} data-line-index={lineIndex} className="mb-4 sm:mb-6" style={{ textIndent: "1em" }}>
      {displaySentences[lineIndex]?.map((sentence) => (
        <span
          key={sentence.id}
          data-audio-sentence-id={sentence.id}
          data-audio-text={cleanReaderAudioText(sentence.text)}
          onClick={isEinkMode ? undefined : () => startAudioFromSentence(sentence.id)}
          className={`relative rounded-sm ${isEinkMode ? "" : "z-20 cursor-pointer transition-colors"}`}
          style={audioActiveSentenceId === sentence.id ? (isEinkMode ? { textDecoration: "underline", textUnderlineOffset: "0.2em" } : { backgroundColor: "#fde047", color: "#111827", boxShadow: "0 0 0 2px #fde047" }) : undefined}
        >{sentence.displayText}</span>
      )) ?? line}
    </p>
  ), [displaySentences, startAudioFromSentence, audioActiveSentenceId, isEinkMode]);

  // Only the initial user-selected page needs a layout commit. All subsequent
  // clips/pages advance directly inside the controller's media event handlers.
  useEffect(() => {
    if (!audioRequest || audioRequest.page !== currentPage || stride <= 0 || !isReady) return;
    return scheduleReaderAudioPreparation(() => {
      const rows = collectPageAudioSentences(contentRef.current, audioRequest.page, stride);
      const found = audioRequest.sentenceId === null ? 0 : rows.findIndex((row) => row.id === audioRequest.sentenceId);
      const index = audioRequest.sentenceId === -1 ? Math.max(0, rows.length - 1) : Math.max(0, found);
      setAudioRequest(null);
      audioPosition.reset();
      getAudioPlayer()?.start({ page: audioRequest.page, rows }, index);
    });
  }, [audioRequest, currentPage, stride, isReady, getAudioPlayer, audioPosition]);

  useEffect(() => () => {
    audioPosition.reset();
    savedAudioPositionRef.current = "";
    audioPlayerRef.current?.dispose();
    audioPlayerRef.current = null;
    audioRequestCacheRef.current.clear();
    for (const audio of preloadedAudioRef.current.values()) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    preloadedAudioRef.current.clear();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none";
  }, [bookId]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (e.key === "Escape") {
        if (showSettings || showToc || showStudyMaterial) {
          setShowSettings(false); setShowToc(false); setShowStudyMaterial(false);
        } else navigate("/");
        return;
      }
      if (readMode !== "page" || showSettings || showToc || showStudyMaterial ||
          target?.closest("input, select, textarea, button, a, [contenteditable='true']")) return;
      if (["ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); nextPage(); }
      if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); prevPage(); }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [nextPage, prevPage, navigate, readMode, showSettings, showToc, showStudyMaterial]);

  // 차례 항목 클릭 시 정확한 페이지로 이동하는 함수
  const navigateToTocItem = useCallback((tocIdx: number) => {
    browsePausedAudio();
    const lineIdx = tocLineIndices[tocIdx];
    if (lineIdx < 0 || !contentRef.current || stride === 0) {
      // 매칭 실패 시 비율 기반 폴백
      const fallbackPage = Math.floor((tocIdx / tocItems.length) * totalPages);
      setCurrentPage(Math.min(fallbackPage, totalPages - 1));
      return;
    }
    // data-line-index 속성으로 해당 DOM 요소를 찾아 offsetLeft 기반 페이지 계산
    const targetEl = contentRef.current.querySelector(
      `[data-line-index="${lineIdx}"]`
    ) as HTMLElement | null;
    if (targetEl) {
      const targetLeft = targetEl.offsetLeft;
      const page = Math.floor(targetLeft / stride);
      setCurrentPage(Math.min(page, totalPages - 1));
    } else {
      // DOM 요소를 못 찾으면 비율 기반 폴백
      const fallbackPage = Math.floor((lineIdx / lines.length) * totalPages);
      setCurrentPage(Math.min(fallbackPage, totalPages - 1));
    }
  }, [tocLineIndices, tocItems.length, totalPages, stride, lines.length, browsePausedAudio]);

  // Bookmark toggle
  const isCurrentPageBookmarked = useMemo(() => {
    if (!userBookmarks) return false;
    return userBookmarks.some((b) => b.page === currentPage);
  }, [userBookmarks, currentPage]);

  const toggleBookmark = useCallback(() => {
    if (!user) return;
    if (isCurrentPageBookmarked) {
      const bm = userBookmarks?.find((b) => b.page === currentPage);
      if (bm) {
        removeBookmarkMutation.mutate(
          { id: bm.id },
          { onSuccess: () => utils.bookmarks.list.invalidate({ bookId }) }
        );
      }
    } else {
      addBookmarkMutation.mutate(
        { bookId, page: currentPage, label: `${currentPage + 1}페이지` },
        { onSuccess: () => utils.bookmarks.list.invalidate({ bookId }) }
      );
    }
  }, [
    user,
    isCurrentPageBookmarked,
    userBookmarks,
    currentPage,
    bookId,
    utils,
  ]);

  // Keep gestures out of React state; a swipe must not also click a sentence.
  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const touch = e.touches.length === 1 ? e.touches[0] : null;
    touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  }, []);

  const onTouchEnd = useCallback((e: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const end = e.changedTouches[0];
    if (!start || !end) return;
    const dx = start.x - end.clientX, dy = start.y - end.clientY;
    if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
    suppressClickUntil.current = Date.now() + 500;
    if (dx > 0) nextPage(); else prevPage();
  }, [nextPage, prevPage]);

  const onClose = useCallback(() => {
    navigate("/");
  }, [navigate]);

  if (bookLoading) {
    return (
      <div className={`fixed inset-0 z-50 flex flex-col gap-5 items-center justify-center ${THEME_CLASSES[theme]}`}>
        <p role="status">도서를 불러오는 중…</p>
        <button onClick={onClose} className="min-h-11 rounded border px-4">책 목록으로 돌아가기</button>
      </div>
    );
  }

  if (!book && !offlineBook) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#fdfbf7] gap-4">
        <p role="alert" className="text-lg text-center px-5">{bookError && bookError.data?.code !== "NOT_FOUND" ? "도서를 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요." : "도서를 찾을 수 없습니다."}</p>
        {bookId > 0 && <button onClick={() => void refetchBook()} className="min-h-11 rounded border px-5">다시 불러오기</button>}
        <button
          onClick={() => navigate("/")}
          className="flex items-center gap-2 text-amber-600 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          목록으로 돌아가기
        </button>
      </div>
    );
  }

  const displayTitle = book?.title || offlineBook?.title || "";
  const audioPending = audioRequest !== null || isAudioLoading;

  return (
    <div
      data-reader-theme={theme}
      className={`reader-shell reader-premium fixed inset-0 z-50 flex flex-col ${isEinkMode ? "reader-eink" : "transition-colors duration-300"} ${THEME_CLASSES[theme]}`}
    >
      {/* Header */}
      <header
        className={`reader-header shrink-0 flex flex-wrap justify-between items-center gap-x-2 px-2 md:px-6 min-h-14 border-b ${
          theme === "dark"
            ? "border-gray-800 bg-gray-900/90"
            : "border-gray-200 bg-white/80"
        } backdrop-blur-md z-20`}
      >
        <div className="reader-title flex min-w-0 flex-1 items-center gap-1">
          <button
            aria-label="책 목록으로"
            onClick={onClose}
            className="p-2 hover:bg-black/5 rounded-full transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-base font-serif font-bold truncate max-w-[150px] md:max-w-md">
            {displayTitle}
          </h1>
        </div>

        <div className="reader-toolbar flex flex-wrap items-center justify-end gap-1" aria-label="전자책 읽기 도구">
          <button
            onClick={toggleAudioPlayback}
            className={`reader-narration-button flex flex-col items-center justify-center gap-0.5 min-w-[65px] px-1.5 py-1 hover:bg-black/5 rounded-lg transition-colors ${isAudioPlaying ? "text-amber-600" : ""}`}
            title={audioPending ? "낭독 불러오기 취소" : isAudioPlaying ? "낭독 일시정지" : "뷰어 낭독 듣기"}
            aria-label={audioPending ? "낭독 불러오기 취소" : isAudioPlaying ? "낭독 일시정지" : "뷰어 낭독 듣기"}
          >
            {audioPending ? <Loader2 className="w-5 h-5 animate-spin" /> : isAudioPlaying ? <Pause className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            <span className="text-[10px] leading-tight font-semibold">{audioPending ? "불러오는 중" : isAudioPlaying ? "일시정지" : "낭독 듣기"}</span>
          </button>
          {tocItems.length > 0 && (
            <button
              onClick={() => { setShowToc(!showToc); setShowStudyMaterial(false); setShowSettings(false); }}
              aria-label="차례 열기"
              aria-expanded={showToc}
              className={`p-2 hover:bg-black/5 rounded-full transition-colors ${showToc ? "text-amber-500" : ""}`}
              title="차례"
            >
              <List className="w-5 h-5" />
            </button>
          )}
          {book?.studyMaterial && (
            <button
              onClick={() => { setShowStudyMaterial(!showStudyMaterial); setShowToc(false); setShowSettings(false); }}
              aria-label="학습자료 열기"
              aria-expanded={showStudyMaterial}
              className={`p-2 hover:bg-black/5 rounded-full transition-colors ${showStudyMaterial ? "text-amber-500" : ""}`}
              title="학습자료"
            >
              <BookOpen className="w-5 h-5" />
            </button>
          )}
          {user && (
            <button
              aria-label={isCurrentPageBookmarked ? "북마크 해제" : "북마크 추가"}
              aria-pressed={isCurrentPageBookmarked}
              onClick={toggleBookmark}
              className={`p-2 hover:bg-black/5 rounded-full ${
                isCurrentPageBookmarked ? "text-amber-500" : ""
              }`}
            >
              <Bookmark
                className={`w-5 h-5 ${
                  isCurrentPageBookmarked ? "fill-current" : ""
                }`}
              />
            </button>
          )}
          <button
            onClick={isCached ? handleOfflineRemove : handleOfflineSave}
            disabled={isCaching || !content}
            className={`p-2 hover:bg-black/5 rounded-full transition-colors ${
              isCached ? "text-green-600" : ""
            }`}
            title={isCached ? "오프라인 저장됨 (클릭하여 삭제)" : "오프라인 저장"}
            aria-label={isCached ? "오프라인 저장 삭제" : "오프라인 저장"}
            aria-pressed={isCached}
          >
            {isCaching ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : isCached ? (
              <Check className="w-5 h-5" />
            ) : (
              <Download className="w-5 h-5" />
            )}
          </button>
          <button
            onClick={() => { setShowSettings(!showSettings); setShowToc(false); setShowStudyMaterial(false); }}
            aria-label="읽기 설정" aria-expanded={showSettings} aria-controls="reader-settings"
            className="p-2 hover:bg-black/5 rounded-full"
          >
            <Settings className="w-5 h-5" />
          </button>
        </div>
      </header>
      <audio ref={audioElementRef} preload="none" className="hidden" />

      {audioPending && (
        <div className="absolute top-16 inset-x-4 z-50 flex justify-center pointer-events-none">
          <div role="status" aria-live="polite" aria-atomic="true"
            className={`flex items-center gap-3 rounded-xl border px-5 py-3 shadow-lg ${theme === "dark"
              ? "bg-gray-800 border-gray-700 text-gray-100"
              : "bg-white border-amber-200 text-gray-900"}`}>
            <Loader2 aria-hidden="true" className="h-5 w-5 shrink-0 animate-spin text-amber-600" />
            <span className="text-sm font-medium">음성 불러오는 중…</span>
          </div>
        </div>
      )}

      {audioPlaybackError && !audioPending && (
        <div role="status" aria-live="polite" className={`absolute top-16 inset-x-4 z-40 mx-auto max-w-lg rounded-xl border p-4 shadow-lg ${theme === "dark" ? "bg-gray-800 border-amber-700 text-gray-100" : "bg-white border-amber-200 text-gray-900"}`}>
          <p className="text-sm">{audioPlaybackError}</p>
          <button type="button" onClick={retryAudioNarrator}
            className="mt-2 rounded-lg bg-amber-600 px-3 py-2 text-sm text-white">
            성우 음성 다시 듣기
          </button>
        </div>
      )}

      {/* TOC Panel */}
      <AnimatePresence>
        {showToc && (
          <motion.div
            initial={isEinkMode ? false : { opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={isEinkMode ? { opacity: 1, x: 0 } : { opacity: 0, x: -20 }}
            transition={isEinkMode ? { duration: 0 } : undefined}
            className={`absolute top-16 left-4 reader-panel p-5 rounded-xl shadow-2xl border z-30 w-72 max-h-[70vh] overflow-y-auto ${
              theme === "dark"
                ? "bg-gray-800 border-gray-700 text-gray-100"
                : "bg-white border-gray-100 text-gray-900"
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-sm">📋 차례</h3>
              <button onClick={() => setShowToc(false)} className="p-1 hover:bg-black/5 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1">
              {tocItems.map((item, idx) => {
                return (
                  <button
                    key={idx}
                    onClick={() => {
                      navigateToTocItem(idx);
                      setShowToc(false);
                    }}
                    className={`w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-amber-50 hover:text-amber-700 transition-colors ${
                      theme === "dark" ? "hover:bg-gray-700 hover:text-amber-400" : ""
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Study Material Panel */}
      <AnimatePresence>
        {showStudyMaterial && (
          <motion.div
            initial={isEinkMode ? false : { opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={isEinkMode ? { opacity: 1, x: 0 } : { opacity: 0, x: -20 }}
            transition={isEinkMode ? { duration: 0 } : undefined}
            className={`absolute top-16 left-4 reader-panel p-5 rounded-xl shadow-2xl border z-30 w-80 max-h-[70vh] overflow-y-auto ${
              theme === "dark"
                ? "bg-gray-800 border-gray-700 text-gray-100"
                : "bg-white border-gray-100 text-gray-900"
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-sm">📚 학습자료</h3>
              <button onClick={() => setShowStudyMaterial(false)} className="p-1 hover:bg-black/5 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-sm leading-relaxed whitespace-pre-wrap">
              {book?.studyMaterial || "학습자료가 없습니다."}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Settings Panel */}
      <AnimatePresence>
        {showSettings && (
          <motion.div
            id="reader-settings" role="region" aria-label="읽기 설정"
            initial={isEinkMode ? false : { opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={isEinkMode ? { opacity: 1, y: 0 } : { opacity: 0, y: -20 }}
            transition={isEinkMode ? { duration: 0 } : undefined}
            className={`absolute top-16 right-4 reader-panel p-5 rounded-xl shadow-2xl border z-30 w-80 max-h-[70vh] overflow-y-auto ${
              theme === "dark"
                ? "bg-gray-800 border-gray-700"
                : "bg-white border-gray-100"
            }`}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-bold">읽기 설정</h2>
              <button aria-label="읽기 설정 닫기" onClick={() => setShowSettings(false)} className="p-2"><X className="h-5 w-5" /></button>
            </div>
            <div className="space-y-6">
              <button className="flex w-full items-center justify-center gap-2 rounded-lg border border-current/20 px-4 py-3 text-sm font-medium" onClick={() => { pauseAudio(); navigate(`/community/new?book=${bookId}`); }}>
                <MessageSquare className="h-4 w-4" />이 책 문의하기
              </button>
              {/* Theme */}
              <div>
                <p className="text-xs font-bold mb-3 opacity-60 uppercase tracking-wider">
                  테마
                </p>
                <button type="button" onClick={() => changeTheme(isEinkMode ? "light" : "eink")}
                  aria-pressed={isEinkMode}
                  className="reader-eink-option mb-3 flex w-full items-center gap-3 rounded-lg border border-current p-3 text-left">
                  <BookOpen className="h-5 w-5 shrink-0" />
                  <span className="flex-1"><strong className="block text-sm">이북 단말기</strong><span className="block text-xs mt-1">흰 배경 · 검은 글씨 · 움직임 없이 페이지 넘김</span></span>
                  {isEinkMode && <Check aria-label="선택됨" className="h-5 w-5" />}
                </button>
                <p className="mb-3 text-xs">선택한 화면과 글자 설정은 이 기기에 저장됩니다.</p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    aria-pressed={theme === "light"}
                    onClick={() => changeTheme("light")}
                    className={`p-3 rounded-lg border transition-all ${
                      theme === "light"
                        ? "border-amber-500 bg-amber-50 ring-1 ring-amber-500"
                        : "border-gray-200 hover:bg-gray-50"
                    } flex flex-col items-center gap-1`}
                  >
                    <Sun className="w-4 h-4" />
                    <span className="text-[10px]">라이트</span>
                  </button>
                  <button
                    aria-pressed={theme === "sepia"}
                    onClick={() => changeTheme("sepia")}
                    className={`p-3 rounded-lg border transition-all ${
                      theme === "sepia"
                        ? "border-amber-500 bg-[#f4ecd8] ring-1 ring-amber-500"
                        : "border-gray-200 hover:bg-gray-50"
                    } flex flex-col items-center gap-1`}
                  >
                    <Coffee className="w-4 h-4" />
                    <span className="text-[10px]">세피아</span>
                  </button>
                  <button
                    aria-pressed={theme === "dark"}
                    onClick={() => changeTheme("dark")}
                    className={`p-3 rounded-lg border transition-all ${
                      theme === "dark"
                        ? "border-amber-500 bg-gray-700 text-white ring-1 ring-amber-500"
                        : "border-gray-200 hover:bg-gray-50"
                    } flex flex-col items-center gap-1`}
                  >
                    <Moon className="w-4 h-4" />
                    <span className="text-[10px]">다크</span>
                  </button>

                </div>
              </div>

              {/* Read Mode */}
              <div>
                <p className="text-xs font-bold mb-3 opacity-60 uppercase tracking-wider">
                  읽기 방식
                </p>
                <div className="flex gap-2 p-1 bg-gray-100 dark:bg-gray-700 rounded-lg">
                  <button
                    aria-pressed={readMode === "page"}
                    onClick={() => setReadMode("page")}
                    className={`flex-1 py-2 rounded-md text-xs font-medium flex items-center justify-center gap-1 transition-all ${
                      readMode === "page"
                        ? "bg-white dark:bg-gray-600 shadow-sm text-amber-600"
                        : "text-gray-500"
                    }`}
                  >
                    <ChevronLeft className="w-3 h-3" />페이지 넘김<ChevronRight className="w-3 h-3" />
                  </button>
                  <button
                    disabled={isEinkMode}
                    aria-pressed={readMode === "scroll"}
                    onClick={() => { pendingReadingAnchor.current = null; setReadMode("scroll"); }}
                    className={`flex-1 py-2 rounded-md text-xs font-medium flex items-center justify-center gap-1 transition-all ${
                      readMode === "scroll"
                        ? "bg-white dark:bg-gray-600 shadow-sm text-amber-600"
                        : "text-gray-500"
                    }`}
                  >
                    ↕ 스크롤
                  </button>
                </div>
                {isEinkMode && <p className="mt-2 text-xs">단말기 모드에서는 페이지를 넘겨 읽습니다. 본문 양옆이나 아래 버튼을 누르세요. 음성은 위쪽 듣기 버튼으로 시작합니다.</p>}
              </div>

              {/* Audio playback */}
              <div>
                <p className="text-xs font-bold mb-3 opacity-60 uppercase tracking-wider">뷰어 낭독 듣기</p>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border p-2">
                  <button onClick={() => skipAudioSentence(-1)} className="p-2 rounded hover:bg-black/5" title="이전 문단" aria-label="이전 문단">
                    <SkipBack className="w-5 h-5" />
                  </button>
                  <button
                    onClick={toggleAudioPlayback}
                    aria-label={audioPending ? "음성 불러오기 취소" : isAudioPlaying ? "낭독 일시정지" : "낭독 시작"}
                    className="flex flex-1 items-center justify-center gap-2 rounded-full bg-amber-600 px-3 py-2 text-white text-sm disabled:opacity-50"
                  >
                    {audioPending ? <Loader2 className="w-4 h-4 animate-spin" /> : isAudioPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    {audioPending ? "불러오기 취소" : isAudioPlaying ? "일시정지" : "낭독 듣기"}
                  </button>
                  <button onClick={() => skipAudioSentence(1)} className="p-2 rounded hover:bg-black/5" title="다음 문단" aria-label="다음 문단">
                    <SkipForward className="w-5 h-5" />
                  </button>
                </div>
                <label className="mt-3 flex items-center justify-between gap-3 text-sm">
                  <span>읽기 속도</span>
                  <select
                    value={audioSpeed}
                    onChange={(event) => {
                      const speed = Number(event.target.value);
                      setAudioSpeed(speed);
                      audioPlayerRef.current?.setSpeed(speed);
                    }}
                    className="rounded border border-border bg-background px-3 py-2"
                    aria-label="낭독 속도"
                  >
                    {[0.8, 1, 1.2, 1.5].map((speed) => <option key={speed} value={speed}>{speed.toFixed(1)}배</option>)}
                  </select>
                </label>
                {audioPlaybackError && (
                  <div className="mt-3 space-y-2">
                    <button type="button" onClick={retryAudioNarrator} disabled={isAudioLoading || audioActiveSentenceId === null}
                      className="w-full rounded-lg border border-amber-600 px-3 py-2 text-sm text-amber-700 dark:text-amber-400 disabled:opacity-50">
                      {isAudioLoading ? "선택한 성우 확인 중…" : "선택한 성우로 다시 듣기"}
                    </button>
                  </div>
                )}
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">선택한 성우 음성으로만 읽습니다. 음성을 불러오지 못하면 해당 문단에서 멈추며, 다시 듣기를 누르면 재시도합니다.</p>
                {nativeNarrationBridge() && <p className="mt-2 text-xs text-muted-foreground">앱에서 연속 낭독 · 화면을 꺼도 이어듣기</p>}
                {audioPlaybackError && <p role="status" className="mt-2 text-xs text-amber-700">{audioPlaybackError}</p>}
              </div>

              {/* Font Size */}
              <div>
                <div className="flex justify-between mb-3">
                  <p className="text-xs font-bold opacity-60 uppercase tracking-wider">
                    글자 크기
                  </p>
                  <span className="text-xs font-mono bg-gray-100 dark:bg-gray-700 px-2 py-0.5 rounded">
                    {fontSize}px
                  </span>
                </div>
                <div className="flex items-center gap-3 bg-gray-50 dark:bg-gray-700/50 p-3 rounded-lg">
                  <button
                    disabled={fontSize <= 12}
                    onClick={() => { preserveReadingPosition(); setFontSize((s) => Math.max(12, s - 2)); }}
                    className="p-2 rounded-md bg-white dark:bg-gray-600 shadow-sm hover:bg-gray-100 transition-colors"
                    aria-label="글자 작게"
                  >
                    <Type className="w-3 h-3" />
                  </button>
                  <input
                    type="range"
                    min="12"
                    max="32"
                    step="1"
                    value={fontSize}
                    aria-label="글자 크기"
                    onChange={(e) => { preserveReadingPosition(); setFontSize(Number(e.target.value)); }}
                    className="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-amber-500"
                  />
                  <button
                    disabled={fontSize >= 32}
                    onClick={() => { preserveReadingPosition(); setFontSize((s) => Math.min(32, s + 2)); }}
                    className="p-2 rounded-md bg-white dark:bg-gray-600 shadow-sm hover:bg-gray-100 transition-colors"
                    aria-label="글자 크게"
                  >
                    <Type className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Line Height */}
              <div>
                <div className="flex justify-between mb-3">
                  <p className="text-xs font-bold opacity-60 uppercase tracking-wider">
                    줄 간격
                  </p>
                  <span className="text-xs font-mono bg-gray-100 dark:bg-gray-700 px-2 py-0.5 rounded">
                    {lineHeight.toFixed(1)}
                  </span>
                </div>
                <div className="flex items-center gap-3 bg-gray-50 dark:bg-gray-700/50 p-3 rounded-lg">
                  <span className="text-xs opacity-50">좁게</span>
                  <input
                    type="range"
                    min="1.4"
                    max="2.4"
                    step="0.1"
                    value={lineHeight}
                    aria-label="줄 간격"
                    onChange={(e) => { preserveReadingPosition(); setLineHeight(Number(e.target.value)); }}
                    className="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-amber-500"
                  />
                  <span className="text-xs opacity-80">넓게</span>
                </div>
              </div>

              {/* View Mode - only show on larger screens */}
              <div className={isEinkMode ? "hidden" : "hidden md:block"}>
                <p className="text-xs font-bold mb-3 opacity-60 uppercase tracking-wider">
                  보기 모드
                </p>
                <div className="flex gap-2 p-1 bg-gray-100 dark:bg-gray-700 rounded-lg">
                  <button
                    disabled={!isTwoPageMode}
                    onClick={() => { preserveReadingPosition(); setIsTwoPageMode(false); }}
                    className={`flex-1 py-2 rounded-md text-xs font-medium flex items-center justify-center gap-1 transition-all ${
                      !isTwoPageMode
                        ? "bg-white dark:bg-gray-600 shadow-sm text-amber-600"
                        : "text-gray-500"
                    }`}
                  >
                    <Smartphone className="w-3 h-3" />한 페이지
                  </button>
                  <button
                    disabled={isTwoPageMode}
                    onClick={() => { preserveReadingPosition(); setIsTwoPageMode(true); }}
                    className={`flex-1 py-2 rounded-md text-xs font-medium flex items-center justify-center gap-1 transition-all ${
                      isTwoPageMode
                        ? "bg-white dark:bg-gray-600 shadow-sm text-amber-600"
                        : "text-gray-500"
                    }`}
                  >
                    <Columns className="w-3 h-3" />두 페이지
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 relative w-full overflow-hidden flex items-center justify-center">
        {missingText && (
          <div role="alert" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-inherit px-4 text-center">
            <p className="font-semibold">{gdriveError ? "원문을 불러오지 못했습니다." : "표시할 본문이 없습니다."}</p>
            <p className="text-sm opacity-80">잠시 후 다시 시도해 주세요. 이미 저장한 오프라인 도서는 그대로 남아 있습니다.</p>
            <button type="button" className="min-h-11 rounded-lg border px-5 py-2 font-medium" onClick={() => void (book?.googleDriveUrl ? retryGdrive() : refetchBook())}>원문 다시 불러오기</button>
          </div>
        )}
        {!isFullyReady && !missingText && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-inherit">
            <Loader2 className={`w-10 h-10 ${isEinkMode ? '' : 'animate-spin'} text-amber-500`} />
            {layoutDelayed && !isContentLoading && lines.length > 0 ? (
              <button type="button" className="min-h-11 rounded border px-5" onClick={measure}>화면 크기 다시 확인하기</button>
            ) : <p className="font-serif text-sm">문서를 불러오는 중입니다...</p>}
          </div>
        )}

        {readMode === "scroll" ? (
          /* 스크롤 모드 */
          <div
            className={`w-full h-full overflow-y-auto px-4 md:px-8 py-8 max-w-[800px] mx-auto ${
              !isFullyReady ? "opacity-0" : "opacity-100"
            }`}
            ref={containerRef}
          >
            <div className="mb-12 text-center">
              <h2 className="text-2xl font-bold mb-4">{displayTitle}</h2>
              <div className={`w-10 h-1 mx-auto opacity-50 ${isEinkMode ? 'bg-black' : 'bg-amber-500'}`}></div>
            </div>
            <div
              ref={contentRef}
              className="font-serif text-justify select-text"
              style={{
                fontSize: `${fontSize}px`,
                lineHeight: lineHeight,
              }}
            >
              {lines.map((line, idx) => renderAudioLine(line, idx))}
            </div>
            <div className="h-20 flex items-center justify-center opacity-30">
              <p className="text-sm font-sans">- 끝 -</p>
            </div>
          </div>
        ) : (
          /* 페이지 넘김 모드 */
          <div
            ref={containerRef}
            className={`relative w-full h-full max-w-[1200px] mx-auto ${
              isEinkMode ? '' : 'transition-all duration-300'
            } ${
              !isFullyReady ? "opacity-0" : "opacity-100"
            }`}
            style={{
              paddingTop: isTwoPageMode ? "40px" : "20px",
              paddingBottom: isTwoPageMode ? "40px" : "20px",
            }}
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            onTouchCancel={() => { touchStart.current = null; }}
            onClickCapture={(event) => {
              if (Date.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation(); }
            }}
          >
            {/* 좌우 터치 영역 (페이지 넘김) */}
            <div
              className="absolute inset-y-0 left-0 w-1/3 z-10 cursor-pointer"
              onClick={prevPage}
              aria-hidden="true"
            />
            <div
              className="absolute inset-y-0 right-0 w-1/3 z-10 cursor-pointer"
              onClick={nextPage}
              aria-hidden="true"
            />

            {/* Viewport mask */}
            <div
              className="h-full overflow-hidden mx-auto"
              style={{
                width: dimensions.width > 0 ? `${dimensions.width}px` : "100%",
              }}
            >
              {/* Sliding content track */}
              {isEinkMode ? (
                <div
                  className="h-full"
                  style={{
                    display: "flex",
                    width: "max-content",
                    backfaceVisibility: "hidden",
                    transform: `translateX(${-currentPage * stride}px)`,
                  }}
                >
                  <div
                    ref={contentRef}
                    className="font-serif text-justify select-text"
                    style={{
                      columnWidth: `${columnDimensions.colWidth}px`,
                      columnGap: `${GAP_SIZE}px`,
                      columnFill: "auto",
                      height: `${columnDimensions.colHeight}px`,
                      width:
                        containerWidth !== null
                          ? `${containerWidth}px`
                          : "max-content",
                      fontSize: `${fontSize}px`,
                      lineHeight: lineHeight,
                      boxSizing: "border-box",
                      padding: 0,
                      margin: 0,
                    }}
                  >
                    <div className="mb-4 sm:mb-8 text-center">
                      <h2 className="text-xl sm:text-2xl font-bold mb-2 sm:mb-4">{displayTitle}</h2>
                      <div className="w-10 h-1 bg-black mx-auto opacity-30"></div>
                    </div>
                    {lines.map((line, idx) => renderAudioLine(line, idx))}
                    <div className="h-8 w-full flex items-center justify-center opacity-30">
                      <p className="text-sm font-sans">- 끝 -</p>
                    </div>
                  </div>
                </div>
              ) : (
                <motion.div
                  animate={{ x: -currentPage * stride }}
                  transition={{ type: "spring", stiffness: 300, damping: 30 }}
                  className="h-full"
                  style={{
                    display: "flex",
                    width: "max-content",
                    backfaceVisibility: "hidden",
                  }}
                >
                  <div
                    ref={contentRef}
                    className="font-serif text-justify select-text"
                    style={{
                      columnWidth: `${columnDimensions.colWidth}px`,
                      columnGap: `${GAP_SIZE}px`,
                      columnFill: "auto",
                      height: `${columnDimensions.colHeight}px`,
                      width:
                        containerWidth !== null
                          ? `${containerWidth}px`
                          : "max-content",
                      fontSize: `${fontSize}px`,
                      lineHeight: lineHeight,
                      boxSizing: "border-box",
                      padding: 0,
                      margin: 0,
                    }}
                  >
                    <div className="mb-4 sm:mb-8 text-center">
                      <h2 className="text-xl sm:text-2xl font-bold mb-2 sm:mb-4">{displayTitle}</h2>
                      <div className="w-10 h-1 bg-amber-500 mx-auto opacity-50"></div>
                    </div>
                    {lines.map((line, idx) => renderAudioLine(line, idx))}
                    <div className="h-8 w-full flex items-center justify-center opacity-30">
                      <p className="text-sm font-sans">- 끝 -</p>
                    </div>
                  </div>
                </motion.div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer
        className={`reader-footer shrink-0 flex flex-col justify-center px-4 md:px-6 min-h-14 py-1 border-t ${
          theme === "dark" ? "border-gray-800" : "border-gray-100"
        } z-20 bg-inherit`}
      >
        {readMode === "page" ? <div className="flex justify-between items-center max-w-[1200px] mx-auto w-full">
          <div className="flex-1 mr-6 hidden md:block">
            <div className="w-full bg-gray-200/50 h-1 rounded-full overflow-hidden">
              <motion.div
                className={`h-full ${
                  theme === "dark" ? "bg-gray-500" : "bg-gray-800"
                }`}
                initial={isEinkMode ? false : { width: 0 }}
                animate={{
                  width: `${((currentPage + 1) / totalPages) * 100}%`,
                }}
                transition={{ duration: isEinkMode ? 0 : 0.3 }}
              />
            </div>
          </div>

          <div className="flex items-center gap-4 mx-auto md:mx-0">
            <button
              aria-label="이전 페이지"
              onClick={prevPage}
              disabled={currentPage === 0}
              className="flex items-center gap-1 p-2 disabled:opacity-30 hover:text-amber-600 transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />{isEinkMode && <span>이전</span>}
            </button>

            <span aria-label="현재 페이지" className="font-mono text-sm font-medium min-w-[80px] text-center">
              {`${currentPage + 1} / ${totalPages}`}
            </span>

            <button
              aria-label="다음 페이지"
              onClick={nextPage}
              disabled={currentPage >= totalPages - 1}
              className="flex items-center gap-1 p-2 disabled:opacity-30 hover:text-amber-600 transition-colors"
            >
              {isEinkMode && <span>다음</span>}<ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div> : <p className="text-center text-sm">스크롤로 읽는 중</p>}
      </footer>
    </div>
  );
}
