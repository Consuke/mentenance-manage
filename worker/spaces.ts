/**
 * スペース・メンバー・招待のAPI。招待はサーバーでしか作れないので、ここはオンライン時だけ使う。
 * 権限は「そのスペースのメンバーか」「owner か」だけで判定する。
 */
import { assertMember } from "./sync";
import { all, BUMP, first, HttpError, nowIso, randomToken, runBatch, SEQ, sha256Hex } from "./util";

const INVITE_DAYS = 7;

function cleanName(v: unknown): string {
  if (typeof v !== "string") throw new HttpError(400, "name required");
  const t = v.trim();
  if (!t || t.length > 40) throw new HttpError(400, "name must be 1-40 chars");
  return t;
}

async function assertOwner(db: D1Database, userId: string, spaceId: string) {
  const m = await assertMember(db, userId, spaceId);
  if (m.role !== "owner") throw new HttpError(403, "owner only");
  return m;
}

export async function createSpace(db: D1Database, userId: string, body: unknown) {
  const name = cleanName((body as { name?: unknown })?.name);
  const id = crypto.randomUUID();
  const now = nowIso();
  await runBatch(db, [
    BUMP,
    {
      sql: `INSERT INTO spaces (id, name, kind, createdBy, createdAt, updatedAt, seq) VALUES (?, ?, 'shared', ?, ?, ?, ${SEQ})`,
      params: [id, name, userId, now, now],
    },
    BUMP,
    {
      sql: `INSERT INTO space_members (id, spaceId, userId, role, joinedAt, createdAt, updatedAt, seq)
            VALUES (?, ?, ?, 'owner', ?, ?, ?, ${SEQ})`,
      params: [crypto.randomUUID(), id, userId, now, now, now],
    },
  ]);
  return { id };
}

export async function renameSpace(db: D1Database, userId: string, spaceId: string, body: unknown) {
  const name = cleanName((body as { name?: unknown })?.name);
  await assertOwner(db, userId, spaceId);
  await runBatch(db, [
    BUMP,
    { sql: `UPDATE spaces SET name = ?, updatedAt = ?, seq = ${SEQ} WHERE id = ?`, params: [name, nowIso(), spaceId] },
  ]);
  return { ok: true };
}

export async function deleteSpace(db: D1Database, userId: string, spaceId: string) {
  const m = await assertOwner(db, userId, spaceId);
  if (m.kind === "personal") throw new HttpError(400, "personal space cannot be deleted");
  const now = nowIso();
  await runBatch(db, [
    BUMP,
    { sql: `UPDATE spaces SET deletedAt = ?, updatedAt = ?, seq = ${SEQ} WHERE id = ?`, params: [now, now, spaceId] },
    BUMP,
    {
      sql: `UPDATE space_members SET deletedAt = ?, updatedAt = ?, seq = ${SEQ} WHERE spaceId = ? AND deletedAt IS NULL`,
      params: [now, now, spaceId],
    },
    { sql: "UPDATE invites SET revokedAt = ? WHERE spaceId = ? AND revokedAt IS NULL", params: [now, spaceId] },
  ]);
  return { ok: true };
}

/** owner がメンバーを外す、または自分が抜ける */
export async function removeMember(db: D1Database, userId: string, spaceId: string, targetUserId: string) {
  const me = await assertMember(db, userId, spaceId);
  if (me.kind === "personal") throw new HttpError(400, "personal space");
  if (targetUserId !== userId && me.role !== "owner") throw new HttpError(403, "owner only");
  if (targetUserId === userId && me.role === "owner") {
    const owners = await all<{ userId: string }>(
      db,
      "SELECT userId FROM space_members WHERE spaceId = ? AND role = 'owner' AND deletedAt IS NULL",
      [spaceId],
    );
    if (owners.length <= 1) throw new HttpError(400, "the last owner cannot leave");
  }
  const now = nowIso();
  await runBatch(db, [
    BUMP,
    {
      sql: `UPDATE space_members SET deletedAt = ?, updatedAt = ?, seq = ${SEQ}
            WHERE spaceId = ? AND userId = ? AND deletedAt IS NULL`,
      params: [now, now, spaceId, targetUserId],
    },
  ]);
  return { ok: true };
}

export async function listInvites(db: D1Database, userId: string, spaceId: string) {
  await assertOwner(db, userId, spaceId);
  const rows = await all<{ id: string; expiresAt: string; createdAt: string }>(
    db,
    `SELECT id, expiresAt, createdAt FROM invites
     WHERE spaceId = ? AND usedAt IS NULL AND revokedAt IS NULL AND expiresAt > ? ORDER BY createdAt DESC`,
    [spaceId, nowIso()],
  );
  return { invites: rows };
}

export async function createInvite(db: D1Database, userId: string, spaceId: string, origin: string) {
  const m = await assertOwner(db, userId, spaceId);
  if (m.kind === "personal") throw new HttpError(400, "personal space cannot be shared");
  const token = randomToken();
  const id = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString();
  await db
    .prepare("INSERT INTO invites (id, spaceId, tokenHash, createdBy, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, spaceId, await sha256Hex(token), userId, now.toISOString(), expiresAt)
    .run();
  return { id, url: `${origin}/invite/?t=${token}`, expiresAt };
}

export async function revokeInvite(db: D1Database, userId: string, inviteId: string) {
  const inv = await first<{ spaceId: string }>(db, "SELECT spaceId FROM invites WHERE id = ?", [inviteId]);
  if (!inv) throw new HttpError(404, "not found");
  await assertOwner(db, userId, inv.spaceId);
  await db.prepare("UPDATE invites SET revokedAt = ? WHERE id = ?").bind(nowIso(), inviteId).run();
  return { ok: true };
}

type InviteRow = {
  id: string;
  spaceId: string;
  createdBy: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
};

async function findInvite(db: D1Database, token: unknown): Promise<InviteRow | null> {
  if (typeof token !== "string" || token.length < 10 || token.length > 100) return null;
  return first<InviteRow>(
    db,
    "SELECT id, spaceId, createdBy, expiresAt, usedAt, revokedAt FROM invites WHERE tokenHash = ?",
    [await sha256Hex(token)],
  );
}

function inviteStatus(inv: InviteRow | null): "ok" | "invalid" | "used" | "expired" {
  if (!inv || inv.revokedAt) return "invalid";
  if (inv.usedAt) return "used";
  if (inv.expiresAt <= nowIso()) return "expired";
  return "ok";
}

/** 招待リンクを開いたときの表示用（ログイン前でも見られる） */
export async function inviteInfo(db: D1Database, token: unknown, userId: string | null) {
  const inv = await findInvite(db, token);
  const status = inviteStatus(inv);
  if (!inv || status === "invalid") return { status };
  const [space, inviter, count, member] = await Promise.all([
    first<{ name: string; deletedAt: string | null }>(db, "SELECT name, deletedAt FROM spaces WHERE id = ?", [inv.spaceId]),
    first<{ name: string }>(db, "SELECT name FROM user WHERE id = ?", [inv.createdBy]),
    first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM tasks WHERE spaceId = ? AND deletedAt IS NULL", [inv.spaceId]),
    userId
      ? first<{ id: string }>(
          db,
          "SELECT id FROM space_members WHERE spaceId = ? AND userId = ? AND deletedAt IS NULL",
          [inv.spaceId, userId],
        )
      : Promise.resolve(null),
  ]);
  if (!space || space.deletedAt) return { status: "invalid" as const };
  return {
    status,
    spaceId: inv.spaceId,
    spaceName: space.name,
    inviterName: inviter?.name ?? "",
    taskCount: count?.n ?? 0,
    expiresAt: inv.expiresAt,
    alreadyMember: !!member,
  };
}

export async function acceptInvite(db: D1Database, userId: string, body: unknown) {
  const inv = await findInvite(db, (body as { token?: unknown })?.token);
  const already = inv
    ? await first<{ id: string }>(
        db,
        "SELECT id FROM space_members WHERE spaceId = ? AND userId = ? AND deletedAt IS NULL",
        [inv.spaceId, userId],
      )
    : null;
  if (inv && already) return { spaceId: inv.spaceId };
  const status = inviteStatus(inv);
  if (!inv || status !== "ok") throw new HttpError(400, `invite ${status}`);

  const now = nowIso();
  const results = await runBatch(db, [
    BUMP,
    // 1回限り：まだ使われていないときだけ使用済みにし、そのときだけメンバーに加える（changes() で判定）
    { sql: "UPDATE invites SET usedAt = ?, usedBy = ? WHERE id = ? AND usedAt IS NULL", params: [now, userId, inv.id] },
    {
      sql: `INSERT INTO space_members (id, spaceId, userId, role, joinedAt, createdAt, updatedAt, seq)
            SELECT ?, ?, ?, 'member', ?, ?, ?, ${SEQ} WHERE changes() > 0
            ON CONFLICT(spaceId, userId) DO UPDATE SET deletedAt = NULL, role = 'member', joinedAt = excluded.joinedAt,
              updatedAt = excluded.updatedAt, seq = excluded.seq`,
      params: [crypto.randomUUID(), inv.spaceId, userId, now, now, now],
    },
  ]);
  if (!results[1].meta.changes) throw new HttpError(400, "invite used");
  return { spaceId: inv.spaceId };
}
