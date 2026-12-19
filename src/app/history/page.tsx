"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { spaceLabel, useAppData } from "../../client/hooks";
import { BottomNav } from "../../components/ui";
import { formatMD } from "../../lib/date";

const PAGE = 50;

export default function HistoryPage() {
  const data = useAppData();
  const [limit, setLimit] = useState(PAGE);

  const rows = useMemo(() => {
    if (!data) return [];
    const taskById = new Map(data.tasks.map((t) => [t.id, t]));
    return data.completions
      .filter((c) => taskById.has(c.taskId))
      .sort((a, b) => b.doneOn.localeCompare(a.doneOn) || b.createdAt.localeCompare(a.createdAt))
      .map((c) => ({ c, task: taskById.get(c.taskId)! }));
  }, [data]);

  if (!data) return <div className="screen screen-fixed" />;

  let lastMonth = "";
  return (
    <div className="screen screen-fixed">
      <div className="home-head">
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>履歴</h1>
        <p className="help soft" style={{ marginTop: 4 }}>
          誰がいつやったかの記録です。タップするとそのタスクの記録画面を開きます。
        </p>
      </div>
      <div className="list">
        {rows.length === 0 && <div className="empty">まだ記録がありません。</div>}
        {rows.slice(0, limit).map(({ c, task }) => {
          const month = c.doneOn.slice(0, 7);
          const header = month !== lastMonth;
          lastMonth = month;
          return (
            <div key={c.id}>
              {header && <h2 className="group-title">{`${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`}</h2>}
              <Link href={`/task/?id=${task.id}`} className="hist-row" style={{ textDecoration: "none" }}>
                <span className="hist-date">{formatMD(c.doneOn)}</span>
                <span className="hist-body" style={{ color: "var(--text)" }}>
                  {task.title}
                  <span style={{ display: "block", fontSize: 12, color: "var(--muted-2)", marginTop: 2 }}>
                    {[data.memberName(c.doneBy), c.note, c.cost != null ? `${c.cost.toLocaleString()}円` : null].filter(Boolean).join("・")}
                  </span>
                </span>
                <span className="badge">{spaceLabel(task.space)}</span>
              </Link>
            </div>
          );
        })}
        {rows.length > limit && (
          <button type="button" className="link-row" onClick={() => setLimit(limit + PAGE)}>
            もっと見る
          </button>
        )}
      </div>
      <BottomNav />
    </div>
  );
}
