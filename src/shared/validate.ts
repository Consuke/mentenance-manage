/** 同期で受け取った変更の検証（サーバー側で使う） */
import { isYmd } from "../lib/date";
import { COMPLETION_PATCH_FIELDS, SHOPPING_PATCH_FIELDS, TASK_PATCH_FIELDS } from "./types";

type Result = { ok: true; value: Record<string, unknown> } | { ok: false; reason: string };

const UNITS = new Set(["day", "week", "month", "year"]);
const MODES = new Set(["from_last_done", "fixed"]);

function str(v: unknown, max: number, nullable = true): string | null | undefined {
  if (v === null) return nullable ? null : undefined;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (t.length > max) return undefined;
  if (t === "") return nullable ? null : undefined;
  return t;
}

function dateOrNull(v: unknown): string | null | undefined {
  if (v === null) return null;
  return isYmd(v) ? v : undefined;
}

function intOrNull(v: unknown, min: number, max: number): number | null | undefined {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return undefined;
  return v;
}

export function sanitizeTaskPatch(patch: Record<string, unknown>): Result {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    if (!(TASK_PATCH_FIELDS as readonly string[]).includes(key)) continue;
    const v = patch[key];
    let parsed: unknown;
    switch (key) {
      case "spaceId":
        parsed = str(v, 100, false);
        break;
      case "title":
        parsed = str(v, 100, false);
        break;
      case "place":
      case "category":
      case "presetKey":
      case "assigneeUserId":
        parsed = str(v, 100);
        break;
      case "note":
      case "partInfo":
        parsed = str(v, 2000);
        break;
      case "intervalValue":
        parsed = intOrNull(v, 1, 1000);
        break;
      case "intervalUnit":
        parsed = v === null ? null : typeof v === "string" && UNITS.has(v) ? v : undefined;
        break;
      case "scheduleMode":
        parsed = typeof v === "string" && MODES.has(v) ? v : undefined;
        break;
      case "anchorDate":
      case "snoozedUntil":
        parsed = dateOrNull(v);
        break;
      case "remindDaysBefore":
        parsed = intOrNull(v, 0, 365);
        break;
      case "archivedAt":
        parsed = v === null ? null : typeof v === "string" && v.length <= 40 ? v : undefined;
        break;
    }
    if (parsed === undefined) return { ok: false, reason: `invalid ${key}` };
    out[key] = parsed;
  }
  return { ok: true, value: out };
}

export function sanitizeCompletionPatch(patch: Record<string, unknown>): Result {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    if (!(COMPLETION_PATCH_FIELDS as readonly string[]).includes(key)) continue;
    const v = patch[key];
    let parsed: unknown;
    switch (key) {
      case "taskId":
        parsed = str(v, 100, false);
        break;
      case "doneOn":
        parsed = isYmd(v) ? v : undefined;
        break;
      case "note":
        parsed = str(v, 2000);
        break;
      case "cost":
        parsed = intOrNull(v, 0, 100_000_000);
        break;
    }
    if (parsed === undefined) return { ok: false, reason: `invalid ${key}` };
    out[key] = parsed;
  }
  return { ok: true, value: out };
}

export function sanitizeShoppingPatch(patch: Record<string, unknown>): Result {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    if (!(SHOPPING_PATCH_FIELDS as readonly string[]).includes(key)) continue;
    const v = patch[key];
    let parsed: unknown;
    switch (key) {
      case "spaceId":
      case "title":
        parsed = str(v, 100, false);
        break;
      case "note":
        parsed = str(v, 500);
        break;
      case "taskId":
        parsed = str(v, 100);
        break;
      case "checkedAt":
        parsed = v === null ? null : typeof v === "string" && v.length <= 40 ? v : undefined;
        break;
    }
    if (parsed === undefined) return { ok: false, reason: `invalid ${key}` };
    out[key] = parsed;
  }
  return { ok: true, value: out };
}
