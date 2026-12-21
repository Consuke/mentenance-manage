"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useSyncExternalStore } from "react";
import { effectiveDue } from "../lib/schedule";
import type { Completion, ShoppingItem, Space, SpaceMember, Task } from "../shared/types";
import { db } from "./db";
import { getSyncState, subscribeSync } from "./sync";

export interface TaskView extends Task {
  lastDoneOn: string | null;
  due: string | null;
  space: Space | undefined;
}

export interface AppData {
  spaces: Space[];
  members: SpaceMember[];
  tasks: TaskView[];
  completions: Completion[];
  shopping: ShoppingItem[];
  spaceById: Map<string, Space>;
  memberName: (userId: string | null | undefined) => string;
}

/** 端末のデータをまとめて読む。書き込むと自動で読み直される */
export function useAppData(): AppData | undefined {
  return useLiveQuery(async () => {
    const [spaces, members, tasks, completions, shopping] = await Promise.all([
      db.spaces.toArray(),
      db.members.toArray(),
      db.tasks.toArray(),
      db.completions.toArray(),
      db.shopping.toArray(),
    ]);
    const spaceById = new Map(spaces.map((s) => [s.id, s]));
    const live = completions.filter((c) => !c.deletedAt);
    const last = new Map<string, string>();
    for (const c of live) {
      const prev = last.get(c.taskId);
      if (!prev || c.doneOn > prev) last.set(c.taskId, c.doneOn);
    }
    const names = new Map<string, string>();
    for (const m of members) if (m.name) names.set(m.userId, m.name);
    // 個人用スペースが先、共有は作成順
    spaces.sort((a, b) => (a.kind === b.kind ? a.createdAt.localeCompare(b.createdAt) : a.kind === "personal" ? -1 : 1));
    const views: TaskView[] = tasks
      .filter((t) => !t.deletedAt && spaceById.has(t.spaceId))
      .map((t) => {
        const lastDoneOn = last.get(t.id) ?? null;
        return { ...t, lastDoneOn, due: effectiveDue(t, lastDoneOn), space: spaceById.get(t.spaceId) };
      });
    return {
      spaces,
      members: members.filter((m) => !m.deletedAt),
      tasks: views,
      completions: live,
      shopping: shopping.filter((i) => !i.deletedAt && spaceById.has(i.spaceId)),
      spaceById,
      memberName: (id) => (id ? (names.get(id) ?? "（退出したメンバー）") : ""),
    };
  }, []);
}

export function useSyncState() {
  return useSyncExternalStore(subscribeSync, getSyncState, getSyncState);
}

export function spaceLabel(space: Space | undefined): string {
  if (!space) return "";
  return space.kind === "personal" ? "個人" : space.name;
}
