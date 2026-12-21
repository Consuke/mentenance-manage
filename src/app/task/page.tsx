"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { addShoppingItem, completeTask, deleteCompletion, deleteShoppingItems, snoozeTask } from "../../client/actions";
import { spaceLabel, useAppData, type TaskView } from "../../client/hooks";
import { useShell } from "../../components/AppShell";
import { CompletionEditor, parseCost } from "../../components/CompletionEditor";
import { BackLink } from "../../components/ui";
import { addDays, diffDays, formatJP, formatMD, formatShortMD, todayYmd, weekday } from "../../lib/date";
import { effectiveDue, intervalLabel } from "../../lib/schedule";
import type { Completion } from "../../shared/types";

export default function TaskPage() {
  return (
    <Suspense>
      <TaskInner />
    </Suspense>
  );
}

function TaskInner() {
  const id = useSearchParams().get("id") ?? "";
  const data = useAppData();
  if (!data) return <div className="screen" />;
  const task = data.tasks.find((t) => t.id === id);
  if (!task) {
    return (
      <div className="screen">
        <div className="topbar topbar-left">
          <BackLink />
          <span className="title">記録する</span>
        </div>
        <div className="empty">このタスクは見つかりませんでした。削除されたか、共有から外れた可能性があります。</div>
      </div>
    );
  }
  const history = data.completions
    .filter((c) => c.taskId === id)
    .sort((a, b) => b.doneOn.localeCompare(a.doneOn) || b.createdAt.localeCompare(a.createdAt));
  const inList = data.shopping.some((i) => i.taskId === id && !i.checkedAt);
  return <TaskDetail key={task.id} task={task} history={history} memberName={data.memberName} inShoppingList={inList} />;
}

function TaskDetail({
  task,
  history,
  memberName,
  inShoppingList,
}: {
  task: TaskView;
  history: Completion[];
  memberName: (id: string | null | undefined) => string;
  inShoppingList: boolean;
}) {
  const router = useRouter();
  const { showToast } = useShell();
  const today = todayYmd();
  const [dayChoice, setDayChoice] = useState("0");
  const [customDay, setCustomDay] = useState(today);
  const [memo, setMemo] = useState("");
  const [cost, setCost] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const doneOn = dayChoice === "custom" ? customDay : addDays(today, -Number(dayChoice));
  const nextAfter = effectiveDue({ ...task, snoozedUntil: null }, doneOn > (task.lastDoneOn ?? "") ? doneOn : task.lastDoneOn);
  const assignee = memberName(task.assigneeUserId);
  const modeLabel = task.scheduleMode === "fixed" ? "決まった日に" : "最後にやった日から";

  let dueLine: { text: string; overdue: boolean } | null = null;
  if (task.archivedAt) dueLine = { text: "一時停止中です（編集から再開できます）", overdue: false };
  else if (task.due) {
    const d = diffDays(today, task.due);
    if (d < 0) dueLine = { text: `予定は${formatShortMD(task.due)}でした（${-d}日過ぎ）`, overdue: true };
    else if (d === 0) dueLine = { text: "予定は今日です", overdue: false };
    else dueLine = { text: `次の予定は${formatMD(task.due)}（あと${d}日）${task.snoozedUntil === task.due ? "・延期中" : ""}`, overdue: false };
  }

  async function submit() {
    const c = parseCost(cost);
    if (c === "invalid") {
      setError("費用は数字で入れてください");
      return;
    }
    if (!doneOn || doneOn > today) {
      setError("やった日は今日より前の日付にしてください");
      return;
    }
    const cid = await completeTask(task.id, doneOn, { note: memo.trim() || null, cost: c });
    showToast(`「${task.title}」を完了にしました`, () => deleteCompletion(cid));
    router.push("/");
  }

  /** 型番メモがあればその1行目を、無ければタスク名から「交換」などを除いた名前を買い物リストに入れる */
  async function addToShopping() {
    const fromTitle = task.title.replace(/の?(交換|掃除|点検|テスト|手入れ)$/, "").trim() || task.title;
    const title = task.partInfo?.split("\n")[0].trim().slice(0, 100) || fromTitle;
    const note = task.partInfo && task.partInfo.trim() !== title ? task.partInfo.trim().slice(0, 500) : null;
    const id = await addShoppingItem({ spaceId: task.spaceId, title, note, taskId: task.id });
    showToast(`買い物リストに「${title}」を入れました`, () => deleteShoppingItems([id]));
  }

  async function snooze() {
    const base = task.due && task.due > today ? task.due : today;
    const until = addDays(base, 7);
    await snoozeTask(task.id, until);
    showToast(`「${task.title}」を${formatMD(until)}に延ばしました`, () => snoozeTask(task.id, task.snoozedUntil));
    router.push("/");
  }

  return (
    <div className="screen">
      <div className="topbar">
        <BackLink />
        <span className="title">記録する</span>
        <Link href={`/edit/?id=${task.id}`} className="text-btn">
          編集
        </Link>
      </div>

      <div className="panel">
        <div>
          <h1 className="task-title">{task.title}</h1>
          <p className="meta-line">
            {spaceLabel(task.space)}・{intervalLabel(task.intervalValue, task.intervalUnit)}（{modeLabel}）
            {assignee && `・担当 ${assignee}`}
          </p>
          {dueLine && <p className={`meta-line${dueLine.overdue ? " overdue" : ""}`} style={dueLine.overdue ? undefined : { marginTop: 4 }}>{dueLine.text}</p>}
          {task.partInfo && <p className="meta-line" style={{ marginTop: 4 }}>メモ: {task.partInfo}</p>}
        </div>

        <div className="field">
          <label htmlFor="day" className="label">
            やった日
          </label>
          <select id="day" className="select" value={dayChoice} onChange={(e) => setDayChoice(e.target.value)}>
            <option value="0">今日（{formatShortMD(today)} {weekday(today)}）</option>
            <option value="1">昨日（{formatShortMD(addDays(today, -1))} {weekday(addDays(today, -1))}）</option>
            <option value="2">おととい（{formatShortMD(addDays(today, -2))} {weekday(addDays(today, -2))}）</option>
            <option value="custom">日付を選ぶ…</option>
          </select>
          {dayChoice === "custom" && (
            <input
              type="date"
              className="input"
              aria-label="やった日を選ぶ"
              value={customDay}
              max={today}
              onChange={(e) => setCustomDay(e.target.value)}
            />
          )}
        </div>

        <div className="field" style={{ gap: 6 }}>
          <label htmlFor="memo" className="label">
            メモ（なくてもOK）
          </label>
          <textarea id="memo" rows={2} className="textarea" value={memo} onChange={(e) => setMemo(e.target.value)} />
        </div>

        <div className="inline" style={{ gap: 10 }}>
          <label htmlFor="cost" className="label" style={{ flex: "none" }}>
            かかった費用
          </label>
          <input
            id="cost"
            type="text"
            inputMode="numeric"
            placeholder="例: 1200"
            className="input sm"
            style={{ flex: 1 }}
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
          <span style={{ fontSize: 13, color: "var(--muted)" }}>円</span>
        </div>

        {error && <p className="error-text">{error}</p>}
        <button type="button" className="primary-btn" onClick={submit}>
          完了にする
        </button>
        {nextAfter && (
          <p className="help soft" style={{ marginTop: -8, textAlign: "center" }}>
            次の予定は {formatJP(nextAfter)} になります
          </p>
        )}
        {!task.archivedAt && task.due && (
          <button type="button" className="link-row" style={{ textAlign: "center", marginTop: -8, fontSize: 13 }} onClick={snooze}>
            今回は見送って1週間延ばす
          </button>
        )}
        {inShoppingList ? (
          <Link href="/shopping/" className="link-row" style={{ textAlign: "center", marginTop: -8, fontSize: 13 }}>
            買い物リストに入っています
          </Link>
        ) : (
          <button type="button" className="link-row" style={{ textAlign: "center", marginTop: -8, fontSize: 13 }} onClick={addToShopping}>
            ＋ 買い物リストに入れる{task.partInfo ? "（型番メモから）" : ""}
          </button>
        )}
      </div>

      <div className="section">
        <h2>これまでの記録</h2>
        {history.length === 0 && <p className="help soft" style={{ padding: "10px 0" }}>まだ記録がありません</p>}
        {history.map((c) =>
          editing === c.id ? (
            <CompletionEditor key={c.id} c={c} onClose={() => setEditing(null)} />
          ) : (
            <div className="hist-row" key={c.id}>
              <span className="hist-date">{formatMD(c.doneOn)}</span>
              <span className="hist-body">
                {[memberName(c.doneBy), c.note, c.cost != null ? `${c.cost.toLocaleString()}円` : null].filter(Boolean).join("・")}
              </span>
              <button type="button" className="hist-edit" onClick={() => setEditing(c.id)}>
                直す
              </button>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

