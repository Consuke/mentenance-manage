"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { createTask, deleteTask, setArchived, updateTask } from "../../client/actions";
import { useAppData, type AppData, type TaskView } from "../../client/hooks";
import { useShell, useUser } from "../../components/AppShell";
import { diffDays, formatJP, formatMD, isYmd, todayYmd } from "../../lib/date";
import { computeNextDue, type IntervalUnit, type ScheduleMode } from "../../lib/schedule";
import { findPreset, PRESETS } from "../../presets/ja";

export default function EditPage() {
  return (
    <Suspense>
      <EditInner />
    </Suspense>
  );
}

function EditInner() {
  const id = useSearchParams().get("id");
  const data = useAppData();
  if (!data) return <div className="screen" />;
  const task = id ? data.tasks.find((t) => t.id === id) : undefined;
  if (id && !task) {
    return (
      <div className="screen">
        <div className="topbar">
          <Link href="/" className="text-btn muted">
            戻る
          </Link>
          <h1>タスクを編集</h1>
          <span style={{ width: 60 }} />
        </div>
        <div className="empty">このタスクは見つかりませんでした。</div>
      </div>
    );
  }
  return <EditForm key={id ?? "new"} data={data} task={task} />;
}

const UNIT_OPTIONS: { value: IntervalUnit; label: string }[] = [
  { value: "day", label: "日" },
  { value: "week", label: "週間" },
  { value: "month", label: "か月" },
  { value: "year", label: "年" },
];

function toHalfWidth(s: string) {
  return s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).trim();
}

function EditForm({ data, task }: { data: AppData; task: TaskView | undefined }) {
  const router = useRouter();
  const user = useUser();
  const { showToast } = useShell();
  const today = todayYmd();
  const isNew = !task;

  const defaultSpace = data.spaces.find((s) => s.kind === "shared")?.id ?? data.spaces[0]?.id ?? "";

  const [presetKey, setPresetKey] = useState<string>(task?.presetKey ?? "");
  const [title, setTitle] = useState(task?.title ?? "");
  const [intervalValue, setIntervalValue] = useState(task?.intervalValue != null ? String(task.intervalValue) : "");
  const [intervalUnit, setIntervalUnit] = useState<IntervalUnit>(task?.intervalUnit ?? "month");
  const [mode, setMode] = useState<ScheduleMode>(task?.scheduleMode ?? "from_last_done");
  const [spaceId, setSpaceId] = useState(task?.spaceId ?? defaultSpace);
  const [assignee, setAssignee] = useState(task?.assigneeUserId ?? "");
  const [anchor, setAnchor] = useState(task?.anchorDate ?? (isNew ? today : ""));
  const [remind, setRemind] = useState(task ? (task.remindDaysBefore == null ? "none" : String(task.remindDaysBefore)) : "3");
  const [partInfo, setPartInfo] = useState(task?.partInfo ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const preset = findPreset(presetKey);
  const space = data.spaceById.get(spaceId);
  const spaceMembers = data.members.filter((m) => m.spaceId === spaceId);

  function applyPreset(key: string) {
    setPresetKey(key);
    const p = findPreset(key);
    if (!p) return;
    setTitle(p.title);
    setIntervalValue(p.intervalValue != null ? String(p.intervalValue) : "");
    if (p.intervalUnit) setIntervalUnit(p.intervalUnit);
    setMode(p.scheduleMode);
  }

  function onSpaceChange(id: string) {
    setSpaceId(id);
    // 移動先のメンバーでない人は担当から外す
    if (assignee && !data.members.some((m) => m.spaceId === id && m.userId === assignee)) setAssignee("");
  }

  const ivNum = Number(toHalfWidth(intervalValue));
  const ivValid = Number.isInteger(ivNum) && ivNum >= 1 && ivNum <= 1000;
  const hasHistory = !!task?.lastDoneOn;
  // 「最後にやった日」は記録が無いときだけ使う。記録があれば履歴の最新日から数える
  const showAnchor = mode === "fixed" || !hasHistory;
  const preview =
    ivValid && (anchor || hasHistory)
      ? computeNextDue(
          { intervalValue: ivNum, intervalUnit, scheduleMode: mode, anchorDate: isYmd(anchor) ? anchor : null },
          task?.lastDoneOn ?? null,
        )
      : null;

  async function save() {
    setError("");
    if (!title.trim()) return setError("名前を入れてください");
    if (!ivValid) return setError("間隔を数字で入れてください（説明書の値など）");
    if (!space) return setError("入れる場所を選んでください");
    if (anchor && !isYmd(anchor)) return setError("日付を確かめてください");
    if (mode === "fixed" && !anchor) return setError("決まった日にする場合は、基準の日付を入れてください");
    setSaving(true);
    const values = {
      spaceId,
      title: title.trim(),
      presetKey: presetKey || null,
      intervalValue: ivNum,
      intervalUnit,
      scheduleMode: mode,
      anchorDate: anchor || null,
      assigneeUserId: space.kind === "shared" && assignee ? assignee : null,
      partInfo: partInfo.trim() || null,
      remindDaysBefore: remind === "none" ? null : Number(remind),
    };
    try {
      if (task) {
        await updateTask(task.id, values);
        showToast("保存しました");
        router.push(`/task/?id=${task.id}`);
      } else {
        await createTask(values);
        showToast(`「${values.title}」を追加しました`);
        router.push("/");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  const cancelHref = task ? `/task/?id=${task.id}` : "/";

  return (
    <div className="screen">
      <div className="topbar">
        <Link href={cancelHref} className="text-btn muted">
          やめる
        </Link>
        <h1>{isNew ? "タスクを追加" : "タスクを編集"}</h1>
        <button type="button" className="text-btn bold" onClick={save} disabled={saving}>
          保存
        </button>
      </div>

      <div className="form">
        {isNew && (
          <div className="field">
            <label htmlFor="preset" className="label">
              よくある項目から選ぶ（任意）
            </label>
            <select id="preset" className="select" value={presetKey} onChange={(e) => applyPreset(e.target.value)}>
              <option value="">選ばずに自分で入力</option>
              {PRESETS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.title}
                </option>
              ))}
            </select>
            <p className="help">選ぶと名前と間隔が入ります。あとから変えられます。</p>
          </div>
        )}

        <div className="field">
          <label htmlFor="name" className="label">
            名前
          </label>
          <input id="name" type="text" className="input" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div className="field" style={{ gap: 6 }}>
          <span className="label">間隔</span>
          <div className="inline">
            <input
              type="text"
              inputMode="numeric"
              aria-label="間隔の数"
              className="input"
              style={{ width: 64, textAlign: "right" }}
              value={intervalValue}
              placeholder="?"
              onChange={(e) => setIntervalValue(e.target.value)}
            />
            <select aria-label="間隔の単位" className="select" style={{ width: "auto" }} value={intervalUnit} onChange={(e) => setIntervalUnit(e.target.value as IntervalUnit)}>
              {UNIT_OPTIONS.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </select>
            <span style={{ fontSize: 14, color: "var(--muted)" }}>ごと</span>
          </div>
          {preset && (
            <p className="help soft">
              目安: {preset.note}
              {preset.sourceUrl && (
                <>
                  {"　"}
                  <a href={preset.sourceUrl} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>
                    出典
                  </a>
                </>
              )}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="mode" className="label">
            次の予定の決め方
          </label>
          <select id="mode" className="select" value={mode} onChange={(e) => setMode(e.target.value as ScheduleMode)}>
            <option value="from_last_done">最後にやった日から数える</option>
            <option value="fixed">決まった日に（例: 毎月1日）</option>
          </select>
        </div>

        <div className="grid2">
          <div className="field">
            <label htmlFor="space" className="label">
              どこに入れる
            </label>
            <select id="space" className="select" value={spaceId} onChange={(e) => onSpaceChange(e.target.value)}>
              {data.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.kind === "personal" ? "個人" : `${s.name}（共有）`}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="who" className="label">
              担当
            </label>
            <select id="who" className="select" value={assignee} onChange={(e) => setAssignee(e.target.value)} disabled={space?.kind !== "shared"}>
              <option value="">決めない</option>
              {space?.kind === "shared" &&
                spaceMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name ?? "メンバー"}
                    {m.userId === user?.id ? "（自分）" : ""}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="grid2">
          {showAnchor ? (
            <div className="field">
              <label htmlFor="last" className="label">
                {mode === "fixed" ? "基準の日（初回の予定日）" : "最後にやった日"}
              </label>
              <input id="last" type="date" className="input" value={anchor} max={mode === "fixed" ? undefined : today} onChange={(e) => setAnchor(e.target.value)} />
            </div>
          ) : (
            <div className="field">
              <span className="label">最後にやった日</span>
              <span style={{ height: 44, display: "flex", alignItems: "center", fontSize: 15 }}>{task?.lastDoneOn && formatMD(task.lastDoneOn)}</span>
            </div>
          )}
          <div className="field">
            <label htmlFor="remind" className="label">
              知らせる
            </label>
            <select id="remind" className="select" value={remind} onChange={(e) => setRemind(e.target.value)}>
              <option value="0">当日</option>
              <option value="3">3日前</option>
              <option value="7">7日前</option>
              <option value="none">知らせない</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor="part" className="label">
            型番・買う物のメモ
          </label>
          <textarea
            id="part"
            rows={2}
            className="textarea"
            placeholder="例: 交換フィルター 〇〇-123、ホームセンターで約1,500円"
            value={partInfo}
            onChange={(e) => setPartInfo(e.target.value)}
          />
        </div>

        {preview && (
          <p className="note-box">
            次の予定: {formatJP(preview)}
            {preview < today ? " → もう過ぎています" : preview === today ? " → 今日です" : `（あと${diffDays(today, preview)}日）`}
          </p>
        )}
        {error && <p className="error-text">{error}</p>}

        {task && (
          <div className="stack-sm" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="link-row"
              onClick={async () => {
                await setArchived(task.id, !task.archivedAt);
                showToast(task.archivedAt ? "再開しました" : "一時停止しました（ホームの下にまとまります）");
                router.push("/");
              }}
            >
              {task.archivedAt ? "再開する" : "一時停止する（使わない季節など）"}
            </button>
            <button
              type="button"
              className="link-row danger-link"
              onClick={async () => {
                if (!confirm(`「${task.title}」と、これまでの記録を削除しますか？`)) return;
                await deleteTask(task.id);
                showToast("削除しました");
                router.push("/");
              }}
            >
              このタスクを削除する
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
