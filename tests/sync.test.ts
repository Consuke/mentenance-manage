import { beforeEach, describe, expect, it } from "vitest";
import type { Mutation } from "../src/shared/types";
import { handlePull, handlePush } from "../worker/sync";
import { acceptInvite, createInvite, createSpace, removeMember } from "../worker/spaces";
import { addUser, createFakeD1 } from "./fake-d1";

let d1: D1Database;
let raw: ReturnType<typeof createFakeD1>["raw"];
let n = 0;
const mid = () => `m${++n}`;
const pull = (user: string, since = 0, full?: string) =>
  handlePull(d1, user, new URL(`http://x/api/sync/pull?since=${since}${full ? `&full=${full}` : ""}`));
const push = (user: string, mutations: Mutation[]) => handlePush(d1, user, { mutations });

const newTask = (id: string, spaceId: string, extra: Record<string, unknown> = {}): Mutation => ({
  mutationId: mid(),
  table: "tasks",
  rowId: id,
  op: "upsert",
  patch: { spaceId, title: "エアコン", intervalValue: 2, intervalUnit: "week", scheduleMode: "from_last_done", anchorDate: "2026-12-01", ...extra },
});
const complete = (id: string, taskId: string, doneOn: string): Mutation => ({
  mutationId: mid(),
  table: "completions",
  rowId: id,
  op: "upsert",
  patch: { taskId, doneOn },
});

beforeEach(() => {
  ({ d1, raw } = createFakeD1());
  addUser(raw, "yuji", "Yuji");
  addUser(raw, "haruka", "はるか");
  addUser(raw, "other", "他人");
});

describe("pull", () => {
  it("初回は個人スペースが作られて返る", async () => {
    const r = await pull("yuji");
    expect(r.spaceIds).toEqual(["personal-yuji"]);
    expect(r.spaces[0].kind).toBe("personal");
    expect(r.members[0].name).toBe("Yuji");
  });
});

describe("push", () => {
  it("作成と完了で nextDueOn がサーバーで計算される", async () => {
    await pull("yuji");
    const res = await push("yuji", [newTask("t1", "personal-yuji"), complete("c1", "t1", "2026-12-10")]);
    expect(res.results.every((r) => r.status === "ok")).toBe(true);
    const r = await pull("yuji");
    expect(r.tasks[0].nextDueOn).toBe("2026-12-24");
    expect(r.completions[0].doneBy).toBe("yuji");
  });

  it("同じ mutationId の再送は二重にならない", async () => {
    await pull("yuji");
    const m = complete("c1", "t1", "2026-12-10");
    await push("yuji", [newTask("t1", "personal-yuji")]);
    await push("yuji", [m]);
    await push("yuji", [m]);
    const rows = raw.prepare("SELECT COUNT(*) AS n FROM completions").get() as { n: number };
    expect(rows.n).toBe(1);
  });

  it("他人のスペースには書けない", async () => {
    await pull("yuji");
    await pull("other");
    const res = await push("other", [newTask("t1", "personal-yuji")]);
    expect(res.results[0].status).toBe("rejected");
    await push("yuji", [newTask("t2", "personal-yuji")]);
    const res2 = await push("other", [{ mutationId: mid(), table: "tasks", rowId: "t2", op: "upsert", patch: { title: "乗っ取り" } }]);
    expect(res2.results[0].status).toBe("rejected");
  });

  it("別々の項目の編集は両方残り、削除は編集に勝つ", async () => {
    await pull("yuji");
    await push("yuji", [newTask("t1", "personal-yuji")]);
    await push("yuji", [{ mutationId: mid(), table: "tasks", rowId: "t1", op: "upsert", patch: { title: "新しい名前" } }]);
    await push("yuji", [{ mutationId: mid(), table: "tasks", rowId: "t1", op: "upsert", patch: { intervalValue: 3 } }]);
    let t = raw.prepare("SELECT title, intervalValue FROM tasks WHERE id='t1'").get() as { title: string; intervalValue: number };
    expect(t).toEqual({ title: "新しい名前", intervalValue: 3 });
    await push("yuji", [{ mutationId: mid(), table: "tasks", rowId: "t1", op: "delete" }]);
    await push("yuji", [{ mutationId: mid(), table: "tasks", rowId: "t1", op: "upsert", patch: { title: "復活?" } }]);
    t = raw.prepare("SELECT title, deletedAt FROM tasks WHERE id='t1'").get() as never;
    expect((t as { title: string }).title).toBe("新しい名前");
    expect((t as { deletedAt: string | null }).deletedAt).not.toBeNull();
  });

  it("2人が同時に完了しても両方残り、次回は最新から", async () => {
    await pull("yuji");
    const { id: family } = await createSpace(d1, "yuji", { name: "家族" });
    const inv = await createInvite(d1, "yuji", family, "http://x");
    await acceptInvite(d1, "haruka", { token: new URL(inv.url).searchParams.get("t") });
    await push("yuji", [newTask("t1", family)]);
    await push("yuji", [complete("c1", "t1", "2026-12-10")]);
    await push("haruka", [complete("c2", "t1", "2026-12-12")]);
    const r = await pull("haruka");
    expect(r.completions.length).toBe(2);
    expect(r.tasks.find((t) => t.id === "t1")?.nextDueOn).toBe("2026-12-26");
  });

  it("不正な値は拒否", async () => {
    await pull("yuji");
    const res = await push("yuji", [newTask("t1", "personal-yuji", { intervalUnit: "century" })]);
    expect(res.results[0]).toMatchObject({ status: "rejected" });
  });
});

describe("買い物リスト", () => {
  const item = (id: string, spaceId: string, patch: Record<string, unknown> = {}): Mutation => ({
    mutationId: mid(),
    table: "shopping_items",
    rowId: id,
    op: "upsert",
    patch: { spaceId, title: "交換フィルター", ...patch },
  });

  it("追加・買った印・削除が同期され、買った人が記録される", async () => {
    await pull("yuji");
    const { id: family } = await createSpace(d1, "yuji", { name: "家族" });
    const inv = await createInvite(d1, "yuji", family, "http://x");
    await acceptInvite(d1, "haruka", { token: new URL(inv.url).searchParams.get("t") });
    await push("yuji", [item("s1", family, { note: "〇〇-123" })]);
    await push("haruka", [{ mutationId: mid(), table: "shopping_items", rowId: "s1", op: "upsert", patch: { checkedAt: "2026-12-21T01:00:00Z" } }]);
    let r = await pull("yuji");
    expect(r.shoppingItems[0]).toMatchObject({ title: "交換フィルター", note: "〇〇-123", checkedBy: "haruka", createdBy: "yuji" });
    await push("yuji", [{ mutationId: mid(), table: "shopping_items", rowId: "s1", op: "delete" }]);
    r = await pull("haruka");
    expect(r.shoppingItems[0].deletedAt).not.toBeNull();
  });

  it("他人のスペースには入れられず、スペースの移動もできない", async () => {
    await pull("yuji");
    await pull("other");
    expect((await push("other", [item("s1", "personal-yuji")])).results[0].status).toBe("rejected");
    await push("yuji", [item("s2", "personal-yuji")]);
    await push("yuji", [{ mutationId: mid(), table: "shopping_items", rowId: "s2", op: "upsert", patch: { spaceId: "personal-other", title: "改名" } }]);
    const row = raw.prepare("SELECT spaceId, title FROM shopping_items WHERE id='s2'").get() as { spaceId: string; title: string };
    expect(row).toEqual({ spaceId: "personal-yuji", title: "改名" });
  });
});

describe("共有", () => {
  it("招待で参加すると差分取得では来ない古い行を full で取れる", async () => {
    await pull("yuji");
    const { id: family } = await createSpace(d1, "yuji", { name: "家族" });
    await push("yuji", [newTask("t1", family)]);
    const before = await pull("haruka");
    const inv = await createInvite(d1, "yuji", family, "http://x");
    const token = new URL(inv.url).searchParams.get("t");
    await acceptInvite(d1, "haruka", { token });
    // 2回目は使えない
    await expect(acceptInvite(d1, "other", { token })).rejects.toThrow();
    const diff = await pull("haruka", before.cursor);
    expect(diff.spaceIds).toContain(family);
    const full = await pull("haruka", 0, family);
    expect(full.tasks.map((t) => t.id)).toEqual(["t1"]);
    expect(full.members.map((m) => m.userId).sort()).toEqual(["haruka", "yuji"]);
  });

  it("外されたスペースは spaceIds から消える", async () => {
    await pull("yuji");
    const { id: family } = await createSpace(d1, "yuji", { name: "家族" });
    const inv = await createInvite(d1, "yuji", family, "http://x");
    await acceptInvite(d1, "haruka", { token: new URL(inv.url).searchParams.get("t") });
    expect((await pull("haruka")).spaceIds).toContain(family);
    await removeMember(d1, "yuji", family, "haruka");
    expect((await pull("haruka")).spaceIds).not.toContain(family);
    await expect(removeMember(d1, "yuji", family, "yuji")).rejects.toThrow();
  });

  it("個人→共有へ移動すると、移動元の印と完了記録の付け替えが起きる", async () => {
    const p0 = await pull("yuji");
    const { id: family } = await createSpace(d1, "yuji", { name: "家族" });
    await push("yuji", [newTask("t1", "personal-yuji"), complete("c1", "t1", "2026-12-10")]);
    const mid1 = await pull("yuji", p0.cursor);
    await push("yuji", [{ mutationId: mid(), table: "tasks", rowId: "t1", op: "upsert", patch: { spaceId: family } }]);
    const r = await pull("yuji", mid1.cursor);
    expect(r.tombstones.map((t) => t.rowId).sort()).toEqual(["c1", "t1"]);
    expect(r.tasks[0].spaceId).toBe(family);
    expect(r.completions[0].spaceId).toBe(family);
  });
});
