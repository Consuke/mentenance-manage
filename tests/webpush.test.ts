import { describe, expect, it } from "vitest";
import { buildMessage, jstNow, pickDueTasks, type ReminderTask } from "../worker/notify";
import { b64urlToBytes, bytesToB64url, encryptPayload, isAllowedEndpoint, vapidAuthorization } from "../worker/webpush";

const enc = new TextEncoder();

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, len: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8));
}

/** ブラウザ側（受け取る側）の復号を RFC 8291 どおりに再現する */
async function decrypt(body: Uint8Array<ArrayBuffer>, ua: CryptoKeyPair, uaPublic: Uint8Array<ArrayBuffer>, auth: Uint8Array<ArrayBuffer>) {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer).getUint32(16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const ciphertext = body.slice(21 + idlen);
  expect(rs).toBe(4096);
  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ua.privateKey, 256));
  const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(auth, ecdh, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ciphertext));
  expect(plain[plain.length - 1]).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

describe("webpush", () => {
  it("暗号化した本文を、端末の鍵で復号できる", async () => {
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const uaPublic = new Uint8Array((await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const payload = JSON.stringify({ title: "期限が近いタスクが3件あります", body: "エアコン（今日）ほか2件" });
    const body = await encryptPayload({ p256dh: bytesToB64url(uaPublic), auth: bytesToB64url(auth) }, enc.encode(payload));
    expect(await decrypt(body, ua, uaPublic, auth)).toBe(payload);
  });

  it("VAPID の署名が公開鍵で検証できる", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const keys = { publicKey: bytesToB64url(pub), privateKey: jwk.d!, subject: "https://example.com" };
    const header = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, Date.UTC(2026, 11, 21));
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(m[4]).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(m[2])));
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("https://example.com");
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pair.publicKey,
      b64urlToBytes(m[3]),
      enc.encode(`${m[1]}.${m[2]}`),
    );
    expect(ok).toBe(true);
  });

  it("送り先はブラウザのプッシュサービスだけ", () => {
    expect(isAllowedEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(isAllowedEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(isAllowedEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isAllowedEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedEndpoint("https://evil.example.com/fcm.googleapis.com")).toBe(false);
    expect(isAllowedEndpoint("https://fcm.googleapis.com.evil.com/x")).toBe(false);
  });
});

describe("お知らせの対象", () => {
  const base: ReminderTask = { id: "t", title: "x", spaceId: "fam", nextDueOn: null, snoozedUntil: null, remindDaysBefore: 3, assigneeUserId: null };
  const tasks: ReminderTask[] = [
    { ...base, id: "a", title: "エアコン", nextDueOn: "2026-12-21" },
    { ...base, id: "b", title: "浄水器", nextDueOn: "2026-12-10", spaceId: "me" },
    { ...base, id: "c", title: "換気扇", nextDueOn: "2026-12-24", assigneeUserId: "haruka" },
    { ...base, id: "d", title: "まだ先", nextDueOn: "2026-12-25" },
    { ...base, id: "e", title: "知らせない", nextDueOn: "2026-12-20", remindDaysBefore: null },
    { ...base, id: "f", title: "延期中", nextDueOn: "2026-12-20", snoozedUntil: "2027-01-10" },
  ];
  const opts = { userId: "yuji", personalSpaceIds: new Set(["me"]) };

  it("「知らせる」の日数に入ったものと期限切れを、早い順に", () => {
    const r = pickDueTasks(tasks, "2026-12-21", { ...opts, scope: "all" });
    expect(r.map((t) => t.id)).toEqual(["b", "a", "c"]);
    expect(r[0].daysLeft).toBe(-11);
  });
  it("自分が担当のもの（＋個人）だけ / 個人だけ", () => {
    expect(pickDueTasks(tasks, "2026-12-21", { ...opts, scope: "mine" }).map((t) => t.id)).toEqual(["b"]);
    expect(pickDueTasks(tasks, "2026-12-21", { userId: "haruka", personalSpaceIds: new Set(), scope: "mine" }).map((t) => t.id)).toEqual(["c"]);
    expect(pickDueTasks(tasks, "2026-12-21", { ...opts, scope: "personal" }).map((t) => t.id)).toEqual(["b"]);
  });
  it("文面", () => {
    const r = pickDueTasks(tasks, "2026-12-21", { ...opts, scope: "all" });
    expect(buildMessage(r)).toMatchObject({ title: "期限切れのタスクが1件あります", body: "浄水器（11日過ぎ）ほか2件" });
    expect(buildMessage([{ title: "エアコン", daysLeft: 0 }]).body).toBe("エアコン（今日）");
  });
  it("日本時間", () => {
    expect(jstNow(new Date("2026-12-20T22:00:00Z"))).toEqual({ ymd: "2026-12-21", hour: 7 });
  });
});
