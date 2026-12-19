"use client";

import { useState } from "react";
import { deleteCompletion, updateCompletion } from "../client/actions";
import { todayYmd } from "../lib/date";
import type { Completion } from "../shared/types";

export function parseCost(v: string): number | null | "invalid" {
  const t = v.replace(/[,，円\s]/g, "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!t) return null;
  if (!/^\d+$/.test(t)) return "invalid";
  return Number(t);
}


export function CompletionEditor({ c, onClose }: { c: Completion; onClose: () => void }) {
  const today = todayYmd();
  const [day, setDay] = useState(c.doneOn);
  const [note, setNote] = useState(c.note ?? "");
  const [cost, setCost] = useState(c.cost != null ? String(c.cost) : "");
  const [error, setError] = useState("");
  return (
    <div className="hist-form">
      <div className="grid2">
        <div className="field">
          <label className="label" htmlFor={`d-${c.id}`}>
            やった日
          </label>
          <input id={`d-${c.id}`} type="date" className="input sm" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor={`c-${c.id}`}>
            費用（円）
          </label>
          <input id={`c-${c.id}`} type="text" inputMode="numeric" className="input sm" value={cost} onChange={(e) => setCost(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label className="label" htmlFor={`n-${c.id}`}>
          メモ
        </label>
        <textarea id={`n-${c.id}`} rows={2} className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {error && <p className="error-text">{error}</p>}
      <div className="inline" style={{ justifyContent: "space-between" }}>
        <button
          type="button"
          className="hist-edit danger-link"
          onClick={async () => {
            if (!confirm("この記録を消しますか？")) return;
            await deleteCompletion(c.id);
            onClose();
          }}
        >
          この記録を消す
        </button>
        <span className="inline">
          <button type="button" className="small-btn" onClick={onClose}>
            やめる
          </button>
          <button
            type="button"
            className="small-btn blue"
            onClick={async () => {
              const parsed = parseCost(cost);
              if (parsed === "invalid") return setError("費用は数字で入れてください");
              if (!day || day > today) return setError("日付を確かめてください");
              await updateCompletion(c.id, { doneOn: day, note: note.trim() || null, cost: parsed });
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
