import { describe, expect, it } from "vitest";
import {
  canSubscribe,
  eventMatches,
  parseClientMessage,
  parseNotifyPayload,
  parseTeamFilter,
} from "./protocol";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";

describe("parseNotifyPayload", () => {
  it("menerima bentuk minimal dan membuang kunci lain", () => {
    expect(parseNotifyPayload('{"t":"assets","e":"UPDATE"}')).toEqual({ t: "assets", e: "UPDATE" });
    expect(parseNotifyPayload(`{"t":"payouts","e":"INSERT","tid":"${T1.toUpperCase()}","cash":999}`)).toEqual(
      { t: "payouts", e: "INSERT", tid: T1 },
    );
    expect(parseNotifyPayload(`{"t":"news_feed","e":"INSERT","nid":"${T2}","title":"rahasia"}`)).toEqual({
      t: "news_feed",
      e: "INSERT",
      nid: T2,
    });
  });
  it("sinyal futsal diterima tanpa isi tambahan (tanpa skor atau nama pemain)", () => {
    expect(parseNotifyPayload('{"t":"futsal","e":"UPDATE","goals":3,"player":"Budi"}')).toEqual({ t: "futsal", e: "UPDATE" });
  });
  it("sinyal pos judi (gamble) diterima tanpa isi tambahan", () => {
    expect(parseNotifyPayload('{"t":"gamble","e":"UPDATE","card":12}')).toEqual({ t: "gamble", e: "UPDATE" });
  });
  it("menolak tabel/jenis tak dikenal, JSON rusak, dan kosong", () => {
    expect(parseNotifyPayload('{"t":"teams","e":"UPDATE"}')).toBeNull();
    expect(parseNotifyPayload('{"t":"assets","e":"SELECT"}')).toBeNull();
    expect(parseNotifyPayload("bukan json")).toBeNull();
    expect(parseNotifyPayload("")).toBeNull();
    expect(parseNotifyPayload(undefined)).toBeNull();
    expect(parseNotifyPayload("[1]")).toBeNull();
  });
  it("id yang bukan uuid dibuang (tidak diteruskan)", () => {
    expect(parseNotifyPayload('{"t":"payouts","e":"INSERT","tid":"x"}')).toEqual({
      t: "payouts",
      e: "INSERT",
    });
  });
});

describe("parseClientMessage", () => {
  it("auth dan sub yang sah", () => {
    expect(parseClientMessage('{"type":"auth","token":"abc"}')).toEqual({ type: "auth", token: "abc" });
    const m = parseClientMessage(
      `{"type":"sub","subs":[{"id":1,"table":"posts","event":"*"},{"id":2,"table":"payouts","event":"INSERT","teamId":"${T1}"}]}`,
    );
    expect(m).toEqual({
      type: "sub",
      subs: [
        { id: 1, table: "posts", event: "*" },
        { id: 2, table: "payouts", event: "INSERT", teamId: T1 },
      ],
    });
  });
  it("menolak token kosong/terlalu panjang, tabel asing, event TRUNCATE, id bukan bilangan, teamId rusak, dan terlalu banyak", () => {
    expect(parseClientMessage('{"type":"auth","token":""}')).toBeNull();
    expect(parseClientMessage(`{"type":"auth","token":"${"x".repeat(9000)}"}`)).toBeNull();
    expect(parseClientMessage('{"type":"sub","subs":[{"id":1,"table":"teams","event":"*"}]}')).toBeNull();
    expect(
      parseClientMessage('{"type":"sub","subs":[{"id":1,"table":"posts","event":"TRUNCATE"}]}'),
    ).toBeNull();
    expect(parseClientMessage('{"type":"sub","subs":[{"id":"1","table":"posts","event":"*"}]}')).toBeNull();
    expect(
      parseClientMessage('{"type":"sub","subs":[{"id":1,"table":"payouts","event":"*","teamId":"x"}]}'),
    ).toBeNull();
    const many = Array.from({ length: 51 }, (_, i) => ({ id: i, table: "posts", event: "*" }));
    expect(parseClientMessage(JSON.stringify({ type: "sub", subs: many }))).toBeNull();
    expect(parseClientMessage("{")).toBeNull();
    expect(parseClientMessage('{"type":"lain"}')).toBeNull();
  });
});

describe("parseTeamFilter", () => {
  it("hanya team_id=eq.<uuid>", () => {
    expect(parseTeamFilter(undefined)).toBeUndefined();
    expect(parseTeamFilter(`team_id=eq.${T1}`)).toBe(T1);
    expect(parseTeamFilter("team_id=eq.abc")).toBe("invalid");
    expect(parseTeamFilter("post_id=eq." + T1)).toBe("invalid");
  });
});

describe("eventMatches", () => {
  it("cocokkan tabel dan jenis event; '*' cocok semua", () => {
    expect(eventMatches({ id: 1, table: "posts", event: "*" }, { t: "posts", e: "DELETE" })).toBe(true);
    expect(eventMatches({ id: 1, table: "posts", event: "UPDATE" }, { t: "posts", e: "INSERT" })).toBe(false);
    expect(eventMatches({ id: 1, table: "posts", event: "*" }, { t: "assets", e: "UPDATE" })).toBe(false);
  });
  it("penyaring tim: hanya tid yang sama; TRUNCATE untuk semua pendengar tabel", () => {
    const s = { id: 1, table: "payouts" as const, event: "INSERT" as const, teamId: T1 };
    expect(eventMatches(s, { t: "payouts", e: "INSERT", tid: T1 })).toBe(true);
    expect(eventMatches(s, { t: "payouts", e: "INSERT", tid: T2 })).toBe(false);
    expect(eventMatches(s, { t: "payouts", e: "INSERT" })).toBe(false);
    expect(eventMatches({ ...s, event: "*" }, { t: "payouts", e: "TRUNCATE" })).toBe(true);
  });
});

describe("canSubscribe", () => {
  const payouts = (teamId?: string) => ({
    id: 1,
    table: "payouts" as const,
    event: "*" as const,
    ...(teamId ? { teamId } : {}),
  });
  it("payouts: tim hanya miliknya sendiri; staf boleh semua", () => {
    expect(canSubscribe("team", T1, payouts(T1))).toBe(true);
    expect(canSubscribe("team", T1, payouts(T2))).toBe(false);
    expect(canSubscribe("team", T1, payouts())).toBe(false);
    expect(canSubscribe("admin", T1, payouts())).toBe(true);
    expect(canSubscribe("guard", T1, payouts())).toBe(true);
    expect(canSubscribe("pic", T1, payouts(T2))).toBe(true);
    expect(canSubscribe("display", T1, payouts())).toBe(false);
  });
  it("tabel lain terbuka untuk semua peran yang sudah masuk, tanpa penyaring tim", () => {
    for (const role of ["admin", "guard", "pic", "team", "display"] as const) {
      expect(canSubscribe(role, T1, { id: 1, table: "posts", event: "*" })).toBe(true);
      expect(canSubscribe(role, T1, { id: 1, table: "news_feed", event: "INSERT" })).toBe(true);
      expect(canSubscribe(role, T1, { id: 1, table: "gamble", event: "*" })).toBe(true);
      expect(canSubscribe(role, T1, { id: 1, table: "futsal", event: "*" })).toBe(true);
    }
    expect(canSubscribe("admin", T1, { id: 1, table: "posts", event: "*", teamId: T1 })).toBe(false);
  });
});
