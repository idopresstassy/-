type SitemapBook = { id: number; updatedAt: Date };

function escapeXml(value: string): string {
  return value.replace(/[<>&'\"]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[character] ?? character);
}

function formatLastModified(date: Date): string {
  return Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10);
}

/**
 * 검색·AI 크롤러에 알리는 정적 안내 페이지. `client/public/guides/<slug>/index.html`이
 * Express 정적 서빙으로 그대로 내려가며, 각 페이지의 canonical과 같은 주소입니다.
 * lastmod는 페이지에 적힌 수정일(dateModified)과 맞춥니다.
 */
export const GUIDE_PAGES: ReadonlyArray<{ path: string; lastmod: string }> = [
  { path: "/guides/memil-flower/", lastmod: "2026-12-31" },
  { path: "/guides/free-classics/", lastmod: "2026-12-31" },
  { path: "/guides/bedtime-audiobooks/", lastmod: "2026-12-31" },
  { path: "/guides/author-hub/", lastmod: "2026-12-31" },
  { path: "/guides/catalog/", lastmod: "2026-12-31" },
];

/** 공개 홈, 정적 안내 페이지와 도서 읽기 페이지를 검색 엔진에 알리는 XML sitemap을 생성합니다. */
export function buildSitemap(baseUrl: string, books: SitemapBook[]): string {
  const canonicalBase = baseUrl.replace(/\/+$/, "");
  const home = `<url><loc>${escapeXml(`${canonicalBase}/`)}</loc></url>`;
  const guideUrls = GUIDE_PAGES.map((guide) => (
    `<url><loc>${escapeXml(`${canonicalBase}${guide.path}`)}</loc><lastmod>${guide.lastmod}</lastmod></url>`
  )).join("");
  const bookUrls = books.map((book) => (
    `<url><loc>${escapeXml(`${canonicalBase}/read/${book.id}`)}</loc><lastmod>${formatLastModified(book.updatedAt)}</lastmod></url>`
  )).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${home}${guideUrls}${bookUrls}</urlset>`;
}
