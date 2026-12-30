/**
 * Pure, testable KST visitor summary and paginated PostgREST row loading.
 * Visitor "uniques" are browser/session fingerprints, not verified people.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MAX_ROWS = 100_000;

export type VisitEvent = {
  id: number | string;
  session_id: string | null;
  visited_at: string;
};
export type DailyVisitors = { date: string; label: string; visitors: number };

export function kstDateKey(value: Date | string) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) throw new Error("올바르지 않은 방문 날짜입니다.");
  return new Date(timestamp + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function addCalendarDays(date: string, days: number) {
  return new Date(Date.parse(date + "T00:00:00.000Z") + days * DAY_MS).toISOString().slice(0, 10);
}

export function visitorWindowStartUtc(now = new Date(), chartDays = 14) {
  const date = kstDateKey(now);
  const firstChartDay = addCalendarDays(date, -(chartDays - 1));
  const firstYearDay = date.slice(0, 4) + "-01-01";
  const firstDay = firstChartDay < firstYearDay ? firstChartDay : firstYearDay;
  // South Korea has a fixed UTC+9 offset with no DST.
  return new Date(firstDay + "T00:00:00+09:00").toISOString();
}

export function summarizeVisits(rows: readonly VisitEvent[], now = new Date(), chartDays = 14) {
  if (!Number.isInteger(chartDays) || chartDays < 1 || chartDays > 366) {
    throw new Error("올바르지 않은 방문자 통계 기간입니다.");
  }
  const today = kstDateKey(now);
  const weekStart = addCalendarDays(today, -6); // today plus six preceding KST dates
  const monthPrefix = today.slice(0, 7);
  const yearPrefix = today.slice(0, 4);
  const firstChartDay = addCalendarDays(today, -(chartDays - 1));
  const todayIds = new Set<string>();
  const weekIds = new Set<string>();
  const monthIds = new Set<string>();
  const yearIds = new Set<string>();
  const dailySets = new Map<string, Set<string>>();
  for (const row of rows) {
    const date = kstDateKey(row.visited_at);
    if (date > today) continue;
    const id = row.session_id?.trim() || "visit:" + String(row.id);
    if (date === today) todayIds.add(id);
    if (date >= weekStart) weekIds.add(id);
    if (date.slice(0, 7) === monthPrefix) monthIds.add(id);
    if (date.slice(0, 4) === yearPrefix) yearIds.add(id);
    if (date >= firstChartDay) {
      if (!dailySets.has(date)) dailySets.set(date, new Set());
      dailySets.get(date)!.add(id);
    }
  }
  const dailyVisitors: DailyVisitors[] = Array.from({ length: chartDays }, (_, index) => {
    const date = addCalendarDays(firstChartDay, index);
    return { date, label: date.slice(5).replace("-", "/"), visitors: dailySets.get(date)?.size ?? 0 };
  });
  return {
    todayVisitors: todayIds.size,
    weeklyVisitors: weekIds.size,
    monthlyVisitors: monthIds.size,
    yearlyVisitors: yearIds.size,
    dailyVisitors,
  };
}

/**
 * PostgREST can return only 1,000 rows per request. Never silently truncate
 * administrator totals when visits or book views grow beyond that threshold.
 */
export async function fetchAllStatisticsRows<T>(
  fetchPage: (from: number, to: number) => Promise<{ data: T[] | null; error: unknown }>,
  pageSize = 1000,
): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new Error("올바르지 않은 조회 크기");
  const all: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    if (!data) throw new Error("통계 데이터를 불러오지 못했습니다.");
    all.push(...data);
    if (data.length < pageSize) return all;
  }
  throw new Error("통계 집계 한도를 초과했습니다. 서버 집계 기능으로 전환해야 합니다.");
}
