"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { completeTask, deleteCompletion } from "../client/actions";
import { spaceLabel, useAppData, type TaskView } from "../client/hooks";
import { useShell, useUser } from "../components/AppShell";
import { BottomNav } from "../components/ui";
import { diffDays, formatJP, formatMD, todayYmd } from "../lib/date";
import { dueGroup, intervalLabel, type DueGroup } from "../lib/schedule";

const GROUPS: { key: DueGroup; label: string }[] = [
  { key: "overdue", label: "期限切れ" },
  { key: "week", label: "今週" },
  { key: "month", label: "今月" },
  { key: "later", label: "それ以降" },
  { key: "none", label: "予定なし" },
];

function subtitle(t: TaskView, today: string, assigneeName: string): string {
  const parts: string[] = [];
  // 記録が無くても、登録時に入れた「最後にやった日」があればそれを前回とみなす
  const lastOn = t.lastDoneOn ?? (t.scheduleMode === "from_last_done" ? t.anchorDate : null);
  const lastAgo = lastOn ? `前回 ${diffDays(lastOn, today)}日前` : "まだ記録なし";
  if (!t.due) return lastAgo;
  const d = diffDays(today, t.due);
  if (d < 0) return `${-d}日過ぎ・${lastAgo}`;
  parts.push(d === 0 ? "今日" : d === 1 ? `明日 ${formatMD(t.due)}` : formatMD(t.due));
  if (t.snoozedUntil && t.snoozedUntil === t.due) parts.push("延期中");
  if (assigneeName) parts.push(`担当 ${assigneeName}`);
  else parts.push(intervalLabel(t.intervalValue, t.intervalUnit));
  return parts.join("・");
}

export default function HomePage() {
  const data = useAppData();
  const user = useUser();
  const { showToast } = useShell();
  const [filter, setFilter] = useState("all");
  const [expandLater, setExpandLater] = useState(false);
  const [showPaused, setShowPaused] = useState(false);
  const today = todayYmd();

  const { groups, paused } = useMemo(() => {
    const groups = new Map<DueGroup, TaskView[]>();
    const paused: TaskView[] = [];
    if (!data) return { groups, paused };
    const visible = data.tasks.filter((t) => {
      if (filter === "all") return true;
      if (filter === "personal") return t.space?.kind === "personal";
      if (filter === "mine") return t.assigneeUserId === user?.id;
      return t.spaceId === filter;
    });
    for (const t of visible) {
      if (t.archivedAt) {
        paused.push(t);
        continue;
      }
      const g = dueGroup(t.due, today);
      const list = groups.get(g) ?? [];
      list.push(t);
      groups.set(g, list);
    }
    for (const list of groups.values()) {
      list.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title, "ja"));
    }
    paused.sort((a, b) => a.title.localeCompare(b.title, "ja"));
    return { groups, paused };
  }, [data, filter, today, user?.id]);

  if (!data) return <div className="screen screen-fixed" />;

  const shared = data.spaces.filter((s) => s.kind === "shared");
  const total = data.tasks.length;

  async function onComplete(t: TaskView) {
    const id = await completeTask(t.id, today);
    showToast(`「${t.title}」を完了にしました`, () => deleteCompletion(id));
  }

  return (
    <div className="screen screen-fixed">
      <div className="home-head">
        <div className="home-head-row">
          <h1>次にやること</h1>
          <span className="home-date">{formatJP(today)}</span>
        </div>
        <div className="home-tools">
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="filter" style={{ fontSize: 12, color: "var(--text-3)" }}>
              表示するタスク
            </label>
            <select id="filter" className="select sm" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">{shared.length ? `すべて（個人＋${shared.map((s) => s.name).join("・")}）` : "すべて"}</option>
              <option value="personal">個人だけ</option>
              {shared.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}だけ
                </option>
              ))}
              {shared.length > 0 && <option value="mine">自分が担当</option>}
            </select>
          </div>
          <Link href="/edit/" className="add-btn">
            ＋ 追加
          </Link>
        </div>
      </div>

      <div className="list">
        {total === 0 && (
          <div className="empty">
            まだタスクがありません。
            <br />
            「＋ 追加」から、フィルター掃除や交換など
            <br />
            定期的にやることを登録しましょう。
          </div>
        )}
        {GROUPS.map(({ key, label }) => {
          const list = groups.get(key);
          if (!list?.length) return null;
          const collapsed = key === "later" && !expandLater && list.length > 3;
          return (
            <section key={key}>
              <h2 className={`group-title${key === "overdue" ? " overdue" : ""}`}>
                {label}
                {(key === "overdue" || key === "later" || key === "none") && `　${list.length}件`}
              </h2>
              {collapsed ? (
                <button type="button" className="link-row" onClick={() => setExpandLater(true)}>
                  すべて表示
                </button>
              ) : (
                list.map((t) => (
                  <TaskRow key={t.id} task={t} today={today} assignee={data.memberName(t.assigneeUserId)} onComplete={onComplete} />
                ))
              )}
            </section>
          );
        })}
        {paused.length > 0 && (
          <section>
            <h2 className="group-title">一時停止中　{paused.length}件</h2>
            {showPaused ? (
              paused.map((t) => (
                <div className="row" key={t.id}>
                  <Link href={`/edit/?id=${t.id}`} className="row-main">
                    <div className="row-title">{t.title}</div>
                    <div className="row-sub">一時停止中・タップして再開</div>
                  </Link>
                  <span className="badge">{spaceLabel(t.space)}</span>
                </div>
              ))
            ) : (
              <button type="button" className="link-row" onClick={() => setShowPaused(true)}>
                表示する
              </button>
            )}
          </section>
        )}
      </div>

      <BottomNav />
    </div>
  );
}

function TaskRow({
  task: t,
  today,
  assignee,
  onComplete,
}: {
  task: TaskView;
  today: string;
  assignee: string;
  onComplete: (t: TaskView) => void;
}) {
  const overdue = !!t.due && t.due < today;
  return (
    <div className="row">
      <button
        type="button"
        aria-label={`${t.title}を完了にする`}
        className={`done-btn${overdue ? " overdue" : ""}`}
        onClick={() => onComplete(t)}
      >
        完了
      </button>
      <Link href={`/task/?id=${t.id}`} className="row-main">
        <div className="row-title">{t.title}</div>
        <div className={`row-sub${overdue ? " overdue" : ""}`}>{subtitle(t, today, assignee)}</div>
      </Link>
      <span className="badge">{spaceLabel(t.space)}</span>
    </div>
  );
}
