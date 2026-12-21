/**
 * Browsing-only overseas literature groupings.
 * Based on the library's author catalog; no existing book records are changed.
 * Authors whose country cannot be established here remain discoverable under 기타.
 */
export const FOREIGN_REGIONS = [
  { value: "all", label: "전체 해외문학" },
  { value: "germany", label: "독일" },
  { value: "usa", label: "미국" },
  { value: "france", label: "프랑스" },
  { value: "russia", label: "러시아" },
  { value: "britain", label: "영국" },
  { value: "denmark", label: "덴마크" },
  { value: "other", label: "기타 국가" },
] as const;

export type ForeignRegion = (typeof FOREIGN_REGIONS)[number]["value"];
export const CATALOG_PAGE_SIZE = 20;
export const FULL_LIST_PAGE_SIZE = 36;

const authorsByRegion: Record<Exclude<ForeignRegion, "all" | "other">, readonly string[]> = {
  germany: ["그림 형제", "아르투어 쇼펜하우어"],
  usa: [
    "너새니얼 호손", "오 헨리", "워싱턴 어빙", "에드거 앨런 포",
    "헨리 제임스", "샬럿 퍼킨스 길먼", "이디스 워턴", "잭 런던", "허먼 멜빌",
  ],
  france: ["기 드 모파상", "알퐁스 도데", "귀스타브 플로베르", "오노레 드 발자크"],
  russia: [
    "안톤 체호프", "도스토예프스키", "알렉산드르 푸시킨", "푸시킨",
    "톨스토이", "레프 톨스토이", "고골", "이반 투르게네프",
    "레오니드 안드레예프", "막심 고리키", "이반 부닌",
  ],
  britain: [
    "아서 코난 도일", "러디어드 키플링", "조지프 콘래드",
    "로버트 루이스 스티븐슨", "허버트 조지 웰스",
  ],
  denmark: ["한스 크리스티안 안데르센"],
};
const regionMap = new Map<string, ForeignRegion>();
for (const [region, authors] of Object.entries(authorsByRegion)) {
  for (const author of authors) regionMap.set(author, region as ForeignRegion);
}

/** Unknown authors are never omitted; they belong to 기타 국가. */
export function getForeignRegion(author: string): ForeignRegion {
  return regionMap.get(author.trim()) ?? "other";
}

export function isForeignRegion(value: unknown): value is ForeignRegion {
  return FOREIGN_REGIONS.some(region => region.value === value);
}

/** Bounded visible list: even a 683-book catalog renders only one page of cards. */
export function sliceCatalogPage<T>(items: readonly T[], requestedPage: number, size = CATALOG_PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const page = Number.isFinite(requestedPage)
    ? Math.max(0, Math.min(pageCount - 1, Math.floor(requestedPage)))
    : 0;
  const start = page * size;
  return { page, pageCount, total: items.length, start, end: Math.min(start + size, items.length), items: items.slice(start, start + size) };
}
