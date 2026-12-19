import { describe, expect, it } from "vitest";
import { addMonths, diffDays, formatMD, isYmd } from "../src/lib/date";
import { computeNextDue, dueGroup, effectiveDue, intervalLabel } from "../src/lib/schedule";

describe("date", () => {
  it("月末をまたぐ月の加算は月末に丸める", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  });
  it("日付の検証", () => {
    expect(isYmd("2026-02-29")).toBe(false);
    expect(isYmd("2028-02-29")).toBe(true);
    expect(isYmd("2026/12/01")).toBe(false);
  });
  it("表示", () => {
    expect(formatMD("2026-12-20")).toBe("12/20（日）");
    expect(diffDays("2026-12-18", "2026-12-15")).toBe(-3);
  });
});

describe("computeNextDue: 前回から数える", () => {
  const base = { intervalValue: 2, intervalUnit: "week" as const, scheduleMode: "from_last_done" as const, anchorDate: "2026-11-01" };
  it("最新の完了日＋周期", () => {
    expect(computeNextDue(base, "2026-12-01")).toBe("2026-12-15");
  });
  it("記録が無ければ anchorDate から", () => {
    expect(computeNextDue(base, null)).toBe("2026-11-15");
  });
  it("間隔が無ければ予定なし", () => {
    expect(computeNextDue({ ...base, intervalValue: null }, "2026-12-01")).toBeNull();
  });
});

describe("computeNextDue: 決まった日", () => {
  const monthly = { intervalValue: 1, intervalUnit: "month" as const, scheduleMode: "fixed" as const, anchorDate: "2026-01-01" };
  it("最新の完了日より後で一番近い日", () => {
    expect(computeNextDue(monthly, "2026-12-03")).toBe("2027-01-01");
    expect(computeNextDue(monthly, "2026-11-30")).toBe("2026-12-01");
  });
  it("基準日ちょうどに完了したら次の回", () => {
    expect(computeNextDue(monthly, "2026-12-01")).toBe("2027-01-01");
  });
  it("記録が無ければ基準日", () => {
    expect(computeNextDue(monthly, null)).toBe("2026-01-01");
  });
  it("月末の基準日でもずれない", () => {
    const eom = { ...monthly, anchorDate: "2026-01-31" };
    expect(computeNextDue(eom, "2026-02-28")).toBe("2026-03-31");
  });
  it("毎日×長期間でも正しい", () => {
    const daily = { intervalValue: 1, intervalUnit: "day" as const, scheduleMode: "fixed" as const, anchorDate: "2000-01-01" };
    expect(computeNextDue(daily, "2026-12-18")).toBe("2026-12-19");
  });
});

describe("延期・区分・ラベル", () => {
  it("延期は遅いほう", () => {
    const t = { intervalValue: 1, intervalUnit: "week" as const, scheduleMode: "from_last_done" as const, anchorDate: null, snoozedUntil: "2026-12-25" };
    expect(effectiveDue(t, "2026-12-10")).toBe("2026-12-25");
    expect(effectiveDue({ ...t, snoozedUntil: "2026-12-01" }, "2026-12-10")).toBe("2026-12-17");
  });
  it("区分", () => {
    expect(dueGroup("2026-12-15", "2026-12-18")).toBe("overdue");
    expect(dueGroup("2026-12-18", "2026-12-18")).toBe("week");
    expect(dueGroup("2026-12-28", "2026-12-18")).toBe("month");
    expect(dueGroup("2027-03-01", "2026-12-18")).toBe("later");
  });
  it("ラベル", () => {
    expect(intervalLabel(6, "month")).toBe("半年ごと");
    expect(intervalLabel(2, "week")).toBe("2週間ごと");
    expect(intervalLabel(1, "year")).toBe("毎年");
    expect(intervalLabel(24, "month")).toBe("2年ごと");
  });
});
