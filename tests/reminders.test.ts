import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../worker/env";
import { putPrefs, runReminders, subscribe } from "../worker/notify";
import { handlePull, handlePush } from "../worker/sync";
import { bytesToB64url } from "../worker/webpush";
import { addUser, createFakeD1 } from "./fake-d1";

async function deviceKeys() {
  const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer);
  return { p256dh: bytesToB64url(pub), auth: bytesToB64url(crypto.getRandomValues(new Uint8Array(16))) };
}

async function vapid() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  return { VAPID_PUBLIC_KEY: bytesToB64url(pub), VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d! };
}

afterEach(() => vi.unstubAllGlobals());

describe("runReminders", () => {
  it("設定した時刻に1日1回だけ送り、消えた宛先は削除する", async () => {
    const { d1, raw } = createFakeD1();
    addUser(raw, "yuji", "Yuji");
    const env = { DB: d1, BETTER_AUTH_URL: "https://app.example.com", ...(await vapid()) } as unknown as Env;
    await handlePull(d1, "yuji", new URL("http://x/api/sync/pull?since=0"));
    await handlePush(d1, "yuji", {
      mutations: [
        {
          mutationId: "m1",
          table: "tasks",
          rowId: "t1",
          op: "upsert",
          patch: { spaceId: "personal-yuji", title: "エアコン", intervalValue: 2, intervalUnit: "week", anchorDate: "2026-12-07", remindDaysBefore: 3 },
        },
      ],
    });
    await subscribe(d1, "yuji", { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: await deviceKeys() });
    await subscribe(d1, "yuji", { endpoint: "https://fcm.googleapis.com/fcm/send/b", keys: await deviceKeys() });
    await putPrefs(d1, "yuji", { hour: 7, scope: "all" });

    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(url);
      expect((init.headers as Record<string, string>)["Content-Encoding"]).toBe("aes128gcm");
      return new Response(null, { status: url.endsWith("/b") ? 410 : 201 });
    });

    // 日本時間 6時：まだ送らない
    expect(await runReminders(env, new Date("2026-12-20T21:00:00Z"))).toEqual({ users: 0, sent: 0 });
    // 日本時間 7時：送る（期限は 12/21、3日前から）
    expect(await runReminders(env, new Date("2026-12-20T22:00:00Z"))).toEqual({ users: 1, sent: 1 });
    expect(calls.sort()).toEqual(["https://fcm.googleapis.com/fcm/send/a", "https://fcm.googleapis.com/fcm/send/b"]);
    const subs = raw.prepare("SELECT endpoint FROM push_subscriptions").all() as { endpoint: string }[];
    expect(subs.map((s) => s.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/a"]);
    // 同じ日にもう一度起きても送らない
    expect(await runReminders(env, new Date("2026-12-20T22:30:00Z"))).toEqual({ users: 0, sent: 0 });
  });
});
