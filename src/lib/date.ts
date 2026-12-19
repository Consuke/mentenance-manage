/**
 * 「日付だけ」の値は YYYY-MM-DD 文字列で扱う（タイムゾーンによる1日ずれを防ぐ）。
 * 内部の計算は UTC の Date を使い、端末のタイムゾーンに左右されないようにする。
 */

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isYmd(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = YMD_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function toUtc(ymd: string): Date {
  const m = YMD_RE.exec(ymd);
  if (!m) throw new Error(`Invalid date: ${ymd}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

function fromUtc(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 端末のローカル時刻での今日 */
export function todayYmd(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(ymd: string, days: number): string {
  const d = toUtc(ymd);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

/** 月を足す。月末を超える日は月末に丸める（1/31 + 1か月 = 2/28） */
export function addMonths(ymd: string, months: number): string {
  const d = toUtc(ymd);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return fromUtc(target);
}

/** b - a の日数 */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

export function weekday(ymd: string): string {
  return WEEKDAYS[toUtc(ymd).getUTCDay()];
}

/** 12/20（日） */
export function formatMD(ymd: string): string {
  const d = toUtc(ymd);
  return `${d.getUTCMonth() + 1}/${String(d.getUTCDate()).padStart(2, "0")}（${weekday(ymd)}）`;
}

/** 12/20 */
export function formatShortMD(ymd: string): string {
  const d = toUtc(ymd);
  return `${d.getUTCMonth() + 1}/${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** 12月18日（金） */
export function formatJP(ymd: string): string {
  const d = toUtc(ymd);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${weekday(ymd)}）`;
}

/** 2026年12月18日 */
export function formatYearJP(ymd: string): string {
  const d = toUtc(ymd);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

export function maxYmd(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
}
