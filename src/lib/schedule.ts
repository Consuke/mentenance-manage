/**
 * 次回予定の計算。端末とサーバー（Worker）の両方がこの関数を使う。
 */
import { addDays, addMonths, diffDays, maxYmd } from "./date";

export type IntervalUnit = "day" | "week" | "month" | "year";
export type ScheduleMode = "from_last_done" | "fixed";

export interface ScheduleInput {
  intervalValue: number | null;
  intervalUnit: IntervalUnit | null;
  scheduleMode: ScheduleMode;
  /** from_last_done: 記録が無いときの「最後にやった日」。fixed: 予定の基準日 */
  anchorDate: string | null;
  snoozedUntil?: string | null;
}

export function addInterval(ymd: string, value: number, unit: IntervalUnit, times = 1): string {
  const n = value * times;
  switch (unit) {
    case "day":
      return addDays(ymd, n);
    case "week":
      return addDays(ymd, n * 7);
    case "month":
      return addMonths(ymd, n);
    case "year":
      return addMonths(ymd, n * 12);
  }
}

function hasInterval(t: ScheduleInput): t is ScheduleInput & { intervalValue: number; intervalUnit: IntervalUnit } {
  return !!t.intervalUnit && typeof t.intervalValue === "number" && t.intervalValue > 0;
}

/**
 * 次回予定日（延期は含まない）。
 * - from_last_done: 最新の完了日（無ければ anchorDate）＋周期
 * - fixed: anchorDate から周期ごとの日付のうち、最新の完了日より後で一番近い日。記録が無ければ anchorDate
 */
export function computeNextDue(task: ScheduleInput, lastDoneOn: string | null): string | null {
  if (!hasInterval(task)) return null;
  const { intervalValue: v, intervalUnit: u } = task;

  if (task.scheduleMode === "fixed") {
    const anchor = task.anchorDate ?? lastDoneOn;
    if (!anchor) return null;
    if (!lastDoneOn || lastDoneOn < anchor) return anchor;
    // 大まかな回数を見積もってから前後を調整する（毎日×数十年でもループが短く済む）
    const approxDays = { day: 1, week: 7, month: 30.44, year: 365.25 }[u] * v;
    let k = Math.max(0, Math.floor(diffDays(anchor, lastDoneOn) / approxDays) - 1);
    let candidate = addInterval(anchor, v, u, k);
    while (candidate <= lastDoneOn) {
      k += 1;
      candidate = addInterval(anchor, v, u, k);
    }
    return candidate;
  }

  const base = lastDoneOn ?? task.anchorDate;
  if (!base) return null;
  return addInterval(base, v, u);
}

/** 表示上の予定日（延期していれば遅いほう） */
export function effectiveDue(task: ScheduleInput, lastDoneOn: string | null): string | null {
  const next = computeNextDue(task, lastDoneOn);
  if (!next) return task.snoozedUntil ?? null;
  return maxYmd(next, task.snoozedUntil ?? null);
}

export function intervalLabel(value: number | null, unit: IntervalUnit | null): string {
  if (!unit || !value) return "間隔なし";
  if (value === 1) {
    return { day: "毎日", week: "毎週", month: "毎月", year: "毎年" }[unit];
  }
  if (unit === "month" && value === 6) return "半年ごと";
  if (unit === "month" && value % 12 === 0) return `${value / 12}年ごと`;
  return `${value}${{ day: "日", week: "週間", month: "か月", year: "年" }[unit]}ごと`;
}

export type DueGroup = "overdue" | "week" | "month" | "later" | "none";

export function dueGroup(due: string | null, today: string): DueGroup {
  if (!due) return "none";
  const d = diffDays(today, due);
  if (d < 0) return "overdue";
  if (d <= 7) return "week";
  if (d <= 31) return "month";
  return "later";
}
