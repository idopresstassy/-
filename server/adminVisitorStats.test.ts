import { describe, expect, it } from "vitest";
import { fetchAllStatisticsRows, kstDateKey, summarizeVisits, visitorWindowStartUtc, type VisitEvent } from "./adminVisitorStats";

const visit = (id: number, visited_at: string, session_id: string | null): VisitEvent => ({
  id, visited_at, session_id,
});

describe("관리자 방문자 통계 - 한국 시간", () => {
  it("자정 직후 UTC 전날 기록을 한국 날짜의 오늘에 포함한다", () => {
    const now = new Date("2026-12-21T15:15:00.000Z"); // KST Dec 22, 00:15
    expect(kstDateKey(now)).toBe("2026-12-22");
    const stats = summarizeVisits([
      visit(1, "2026-12-21T14:58:00Z", "same-session"), // Dec 21 23:58 KST
      visit(2, "2026-12-21T15:04:00Z", "same-session"), // Dec 22 00:04 KST
      visit(3, "2026-12-21T15:06:00Z", "new-session"),
      visit(4, "2026-12-21T15:07:00Z", "new-session"),
    ], now);
    expect(stats.todayVisitors).toBe(2);
    expect(stats.weeklyVisitors).toBe(2);
    expect(stats.monthlyVisitors).toBe(2);
    expect(stats.yearlyVisitors).toBe(2);
    expect(stats.dailyVisitors.at(-1)).toEqual({ date: "2026-12-22", label: "12/22", visitors: 2 });
    expect(stats.dailyVisitors.at(-2)).toEqual({ date: "2026-12-21", label: "12/21", visitors: 1 });
  });

  it("한 해가 바뀌어도 14일 그래프와 7일/월/연 집계를 구분한다", () => {
    const now = new Date("2027-01-02T06:00:00Z"); // KST Jan 2
    const stats = summarizeVisits([
      visit(1, "2026-12-31T12:00:00Z", "a"),
      visit(2, "2027-01-01T12:00:00Z", "b"),
      visit(3, "2027-01-01T13:00:00Z", "b"),
      visit(4, "2027-01-02T01:00:00Z", "c"),
    ], now);
    expect(stats.todayVisitors).toBe(1);
    expect(stats.weeklyVisitors).toBe(3);
    expect(stats.monthlyVisitors).toBe(2);
    expect(stats.yearlyVisitors).toBe(2);
    expect(stats.dailyVisitors).toHaveLength(14);
    expect(stats.dailyVisitors.find((d) => d.date === "2026-12-31")?.visitors).toBe(1);
    expect(stats.dailyVisitors.at(-1)?.date).toBe("2027-01-02");
    expect(visitorWindowStartUtc(now)).toBe("2026-12-19T15:00:00.000Z");
  });

  it("누락된 세션 식별값은 서로 다른 방문 기록으로 처리한다", () => {
    const now = new Date("2026-12-22T00:00:00+09:00");
    const stats = summarizeVisits([
      visit(1, "2026-12-21T16:00:00Z", null),
      visit(2, "2026-12-21T16:30:00Z", ""),
    ], now);
    expect(stats.todayVisitors).toBe(2);
  });
});

describe("Supabase 조회 제한 보호", () => {
  it("1,000행 경계를 넘어 다음 페이지까지 모두 읽고 중복 없이 반환한다", async () => {
    const all = Array.from({ length: 2_007 }, (_, i) => i + 1);
    const ranges: Array<[number, number]> = [];
    const read = await fetchAllStatisticsRows(async (from, to) => {
      ranges.push([from, to]);
      return { data: all.slice(from, to + 1), error: null };
    });
    expect(read).toEqual(all);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("조회 오류가 나면 일부 숫자를 정상 통계처럼 보여주지 않는다", async () => {
    const problem = new Error("database unavailable");
    await expect(fetchAllStatisticsRows(async () => ({ data: null, error: problem }))).rejects.toThrow("database unavailable");
  });
});
