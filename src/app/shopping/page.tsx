"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import {
  addShoppingItem,
  deleteShoppingItems,
  restoreShoppingItems,
  setShoppingChecked,
  updateShoppingItem,
} from "../../client/actions";
import { spaceLabel, useAppData, type AppData } from "../../client/hooks";
import { useShell } from "../../components/AppShell";
import { BottomNav } from "../../components/ui";
import { formatShortMD, todayYmd } from "../../lib/date";
import type { ShoppingItem } from "../../shared/types";

export default function ShoppingPage() {
  const data = useAppData();
  const { showToast } = useShell();
  const [title, setTitle] = useState("");
  const [spaceChoice, setSpaceChoice] = useState<string | null>(null);
  const [showBought, setShowBought] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const { todo, bought } = useMemo(() => {
    const items = data?.shopping ?? [];
    return {
      todo: items.filter((i) => !i.checkedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      bought: items.filter((i) => i.checkedAt).sort((a, b) => (b.checkedAt ?? "").localeCompare(a.checkedAt ?? "")),
    };
  }, [data]);

  if (!data) return <div className="screen screen-fixed" />;

  // 共有スペースがあれば、そこに入れるのを初期値にする（家族で見られるように）
  const defaultSpace = data.spaces.find((s) => s.kind === "shared")?.id ?? data.spaces[0]?.id ?? "";
  const spaceId = spaceChoice && data.spaceById.has(spaceChoice) ? spaceChoice : defaultSpace;

  async function add(e: FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t || !spaceId) return;
    // 保存を待たずに空にする（続けて入力した文字を消さないように）
    setTitle("");
    await addShoppingItem({ spaceId, title: t });
  }

  async function toggle(item: ShoppingItem) {
    await setShoppingChecked(item.id, !item.checkedAt);
    if (!item.checkedAt) showToast(`「${item.title}」を買ったものにしました`, () => setShoppingChecked(item.id, false));
  }

  async function clearBought() {
    const items = [...bought];
    await deleteShoppingItems(items.map((i) => i.id));
    showToast(`買ったもの${items.length}件を消しました`, () => restoreShoppingItems(items));
  }

  return (
    <div className="screen screen-fixed">
      <div className="home-head">
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>買い物リスト</h1>
        <form onSubmit={add} className="home-tools">
          <div className="field" style={{ flex: 1, minWidth: 0 }}>
            <label htmlFor="new-item" style={{ fontSize: 12, color: "var(--text-3)" }}>
              買うもの
            </label>
            <input
              id="new-item"
              className="input sm"
              placeholder="例: 換気扇フィルター"
              value={title}
              maxLength={100}
              enterKeyHint="done"
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          {data.spaces.length > 1 && (
            <select
              aria-label="入れる場所"
              className="select sm"
              style={{ width: "auto", maxWidth: 110, flex: "none" }}
              value={spaceId}
              onChange={(e) => setSpaceChoice(e.target.value)}
            >
              {data.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.kind === "personal" ? "個人" : s.name}
                </option>
              ))}
            </select>
          )}
          <button type="submit" className="add-btn" style={{ border: "none", fontFamily: "inherit" }} disabled={!title.trim()}>
            追加
          </button>
        </form>
      </div>

      <div className="list">
        <h2 className="group-title">これから買う　{todo.length}件</h2>
        {todo.length === 0 && (
          <div className="empty" style={{ padding: "20px 8px" }}>
            買うものはありません。
            <br />
            タスクの記録画面からも、交換部品などを追加できます。
          </div>
        )}
        {todo.map((i) =>
          editing === i.id ? (
            <ItemEditor key={i.id} item={i} onClose={() => setEditing(null)} />
          ) : (
            <ItemRow key={i.id} item={i} data={data} onToggle={toggle} onEdit={() => setEditing(i.id)} />
          ),
        )}

        {bought.length > 0 && (
          <section>
            <h2 className="group-title">買ったもの　{bought.length}件</h2>
            {showBought ? (
              <>
                {bought.map((i) => (
                  <ItemRow key={i.id} item={i} data={data} onToggle={toggle} onEdit={() => setEditing(i.id)} />
                ))}
                <button type="button" className="link-row danger-link" onClick={clearBought}>
                  買ったものをリストから消す
                </button>
              </>
            ) : (
              <button type="button" className="link-row" onClick={() => setShowBought(true)}>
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

function ItemRow({
  item,
  data,
  onToggle,
  onEdit,
}: {
  item: ShoppingItem;
  data: AppData;
  onToggle: (i: ShoppingItem) => void;
  onEdit: () => void;
}) {
  const task = item.taskId ? data.tasks.find((t) => t.id === item.taskId) : undefined;
  const checked = !!item.checkedAt;
  const sub = checked
    ? [data.memberName(item.checkedBy), item.checkedAt ? `${formatShortMD(todayYmd(new Date(item.checkedAt)))}に購入` : null]
    : [item.note, task ? `${task.title}用` : null];
  const subText = sub.filter(Boolean).join("・");
  return (
    <div className={`row${checked ? " row-checked" : ""}`}>
      <button
        type="button"
        className={`check-btn${checked ? " on" : ""}`}
        aria-label={checked ? `${item.title}をまだ買っていないに戻す` : `${item.title}を買った`}
        aria-pressed={checked}
        onClick={() => onToggle(item)}
      >
        {checked && (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12l5 5 9-10" />
          </svg>
        )}
      </button>
      <button type="button" className="row-main row-main-btn" onClick={onEdit}>
        <div className="row-title">{item.title}</div>
        {subText && <div className="row-sub">{subText}</div>}
      </button>
      {task && !checked ? (
        <Link href={`/task/?id=${task.id}`} className="badge" style={{ textDecoration: "none" }}>
          {spaceLabel(data.spaceById.get(item.spaceId))}
        </Link>
      ) : (
        <span className="badge">{spaceLabel(data.spaceById.get(item.spaceId))}</span>
      )}
    </div>
  );
}

function ItemEditor({ item, onClose }: { item: ShoppingItem; onClose: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note ?? "");
  return (
    <div className="hist-form">
      <div className="field">
        <label className="label" htmlFor={`t-${item.id}`}>
          買うもの
        </label>
        <input id={`t-${item.id}`} className="input sm" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={`n-${item.id}`}>
          メモ（型番・お店など）
        </label>
        <textarea id={`n-${item.id}`} rows={2} className="textarea" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="inline" style={{ justifyContent: "space-between" }}>
        <button
          type="button"
          className="hist-edit danger-link"
          onClick={async () => {
            await deleteShoppingItems([item.id]);
            onClose();
          }}
        >
          リストから消す
        </button>
        <span className="inline">
          <button type="button" className="small-btn" onClick={onClose}>
            やめる
          </button>
          <button
            type="button"
            className="small-btn blue"
            disabled={!title.trim()}
            onClick={async () => {
              await updateShoppingItem(item.id, { title: title.trim(), note: note.trim() || null });
              onClose();
            }}
          >
            保存
          </button>
        </span>
      </div>
    </div>
  );
}
