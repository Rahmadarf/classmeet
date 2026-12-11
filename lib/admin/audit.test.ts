import { describe, expect, it } from "vitest";
import { buildAuditRows, categoryOf } from "./audit";

const lookup = {
  actors: { a1: "guard1 · Alya", ad: "admin1" },
  teams: { t1: "Tim Elang" },
  posts: { p1: "Pos 3 · Merakit" },
};
const row = (action: string, payload: Record<string, unknown>, actorId: string | null = "a1") => ({
  id: 1,
  actorId,
  action,
  payload,
  createdAt: "2026-11-18T01:00:00Z",
});

describe("categoryOf", () => {
  it("memetakan aksi ke kategori", () => {
    expect(categoryOf("payout_awarded")).toBe("hadiah");
    expect(categoryOf("adjust_cash")).toBe("koreksi");
    expect(categoryOf("set_state")).toBe("status");
    expect(categoryOf("freeze_leaderboard")).toBe("status");
    expect(categoryOf("guard_set_post_open")).toBe("pos");
    expect(categoryOf("set_news_ready")).toBe("berita");
    expect(categoryOf("restart_news")).toBe("berita");
    expect(categoryOf("reset_game")).toBe("status");
    expect(categoryOf("kiosk_idle_logout")).toBe("perangkat");
    expect(categoryOf("submission_sent")).toBe("kiriman");
    expect(categoryOf("submission_toggled")).toBe("kiriman");
    expect(categoryOf("futsal_goal")).toBe("futsal");
    expect(categoryOf("admin_futsal_match_create")).toBe("futsal");
    expect(categoryOf("futsal_match_create")).toBe("futsal");
    expect(categoryOf("aneh")).toBe("lainnya");
    expect(categoryOf("delete_team")).toBe("koreksi");
    expect(categoryOf("delete_post")).toBe("pos");
    expect(categoryOf("import_members")).toBe("koreksi");
    expect(categoryOf("upsert_member")).toBe("koreksi");
    expect(categoryOf("delete_member")).toBe("koreksi");
  });
});

describe("buildAuditRows: hapus tim dan pos", () => {
  it("meringkas dari payload (tim/pos sudah tidak ada di daftar nama)", () => {
    const [t, p, p2] = buildAuditRows(
      [
        row("delete_team", { team_id: "x", name: "Tim Elang", username: "tim3" }, "ad"),
        row(
          "delete_post",
          { post_id: "x", name: "Pos 3 · Merakit", guard_deleted: true, guard_username: "guard3" },
          "ad",
        ),
        row(
          "delete_post",
          { post_id: "x", name: "Pos 4 · Lompat", guard_deleted: false, guard_username: "guard4" },
          "ad",
        ),
      ],
      lookup,
    );
    expect(t.summary).toBe("Tim dihapus: Tim Elang (tim3)");
    expect(p.summary).toBe("Pos dihapus: Pos 3 · Merakit + penjaga guard3");
    expect(p2.summary).toBe("Pos dihapus: Pos 4 · Lompat");
    expect(t.actor).toBe("admin1");
  });
  it("pelaku akun yang sudah dihapus dibaca dari payload.actor_deleted, bukan 'sistem'", () => {
    const [a, b, c] = buildAuditRows(
      [
        row("kiosk_login", { actor_deleted: { id: "t1", username: "tim1", name: "Tim Elang" } }, null),
        row("guard_set_post_open", { actor_deleted: { id: "g1", username: "guard1", role: "guard" } }, null),
        row("kiosk_login", {}, null),
      ],
      lookup,
    );
    expect(a.actor).toBe("Tim Elang (akun dihapus)");
    expect(b.actor).toBe("guard1 (akun dihapus)");
    expect(c.actor).toBe("sistem");
  });
});

describe("buildAuditRows", () => {
  it("meringkas hadiah dan koreksi saldo dengan tanda dan nama", () => {
    const [a, b] = buildAuditRows(
      [
        row("payout_awarded", { team_id: "t1", post_id: "p1", amount: 300000 }),
        row("adjust_cash", { team_id: "t1", delta: -100000, reason: "salah ketik" }, "ad"),
      ],
      lookup,
    );
    expect(a.summary).toBe("Tim Elang +Rp 300.000 dari Pos 3 · Merakit");
    expect(a.actor).toBe("guard1 · Alya");
    expect(b.summary).toBe("Tim Elang −Rp 100.000 · alasan: salah ketik");
  });

  it("status, pos, dan perangkat", () => {
    const rows = buildAuditRows(
      [
        row("set_state", { from: "paused", to: "open" }, "ad"),
        row("guard_set_post_open", { post_id: "p1", is_open: false }),
        row("kiosk_login", { device: "laptop-3" }, "a1"),
      ],
      lookup,
    );
    expect(rows.map((r) => r.summary)).toEqual([
      "Game: paused → open",
      "Pos 3 · Merakit jadi Tidak tersedia",
      "guard1 · Alya masuk · laptop-3",
    ]);
  });

  it("pelaku kosong = sistem; aksi tak dikenal memakai nama aksi", () => {
    const [r] = buildAuditRows([row("baru_sekali", {}, null)], lookup);
    expect(r).toMatchObject({ actor: "sistem", summary: "baru_sekali", category: "lainnya" });
  });
});

describe("aksi dari fungsi admin baru (scripts/sql/admin-functions-missing.sql)", () => {
  const lk = { ...lookup, assets: { a1: "AP" } };
  it("kategori dan ringkasan", () => {
    expect(categoryOf("set_post_open")).toBe("pos");
    expect(categoryOf("upsert_post")).toBe("pos");
    expect(categoryOf("upsert_asset")).toBe("aset");
    expect(categoryOf("set_stock")).toBe("aset");
    expect(categoryOf("set_news_settings")).toBe("berita");
    const rows = buildAuditRows(
      [
        row("set_stock", { asset_id: "a1", before: 10, after: 7, reason: "koreksi" }, "ad"),
        row("set_post_open", { post_id: "p1", is_open: true }, "ad"),
        row("upsert_asset", { symbol: "AP", created: true }, "ad"),
      ],
      lk,
    );
    expect(rows.map((r) => r.summary)).toEqual([
      "Stok AP 10 → 7 · alasan: koreksi",
      "Pos 3 · Merakit jadi Tersedia oleh admin",
      "Aset baru: AP",
    ]);
  });

  it("lewati berita: kategori berita dan ringkasan", () => {
    expect(categoryOf("skip_news")).toBe("berita");
    const [a] = buildAuditRows([row("skip_news", { news_id: "n1", title: "Harga naik" }, "ad")], lookup);
    expect(a.summary).toBe("Berita dilewati (efek diterapkan sekarang): Harga naik");
  });

  it("lihat QR tim: kategori koreksi dan ringkasan", () => {
    expect(categoryOf("view_team_qr")).toBe("koreksi");
    const [a] = buildAuditRows([row("view_team_qr", { team_id: "t1" }, "ad")], lookup);
    expect(a.summary).toMatch(/kartu QR dilihat$/);
  });

  it("pengaturan Analisa Pasar: kategori aset dan ringkasan", () => {
    expect(categoryOf("set_analysis_settings")).toBe("aset");
    const [a, b] = buildAuditRows(
      [
        row("set_analysis_settings", { price: 200000, enabled: true }, "ad"),
        row("set_analysis_settings", { price: 0, enabled: false }, "ad"),
      ],
      lookup,
    );
    expect([a.summary, b.summary]).toEqual([
      "Analisa Pasar aktif, harga Rp 200.000",
      "Analisa Pasar dimatikan, harga Rp 0",
    ]);
  });

  it("saklar tempel QR: kategori perangkat dan ringkasan", () => {
    expect(categoryOf("set_qr_paste")).toBe("perangkat");
    const [a, b] = buildAuditRows(
      [row("set_qr_paste", { enabled: true }, "ad"), row("set_qr_paste", { enabled: false }, "ad")],
      lookup,
    );
    expect([a.summary, b.summary]).toEqual([
      "Masuk tanpa kamera (tempel QR) dinyalakan",
      "Masuk tanpa kamera (tempel QR) dimatikan",
    ]);
  });

  it("pengaturan toko: kategori aset dan ringkasan", () => {
    expect(categoryOf("set_trade_settings")).toBe("aset");
    const [r] = buildAuditRows(
      [
        row(
          "set_trade_settings",
          {
            sell_spread_bps: 200,
            pressure_bps_per_unit: 20,
            pressure_cap_bps: 1500,
            pressure_decay_minutes: 10,
            hold_cap_pct: 30,
          },
          "ad",
        ),
      ],
      lookup,
    );
    expect(r.summary).toBe(
      "Pengaturan toko diubah: selisih jual 2 %, tekanan 0,2 % per unit, batas pegang 30 %",
    );
  });

  it("event aset bangkrut", () => {
    expect(categoryOf("asset_bankrupt")).toBe("aset");
    expect(categoryOf("set_news_bankruptcy")).toBe("berita");
    const [r] = buildAuditRows(
      [
        row(
          "asset_bankrupt",
          { symbol: "AP", orders_cancelled: 12, total_paid: 216900, holders: [{ team_id: "t1" }] },
          null,
        ),
      ],
      lk,
    );
    expect(r.summary).toBe("AP bangkrut: 12 order dibatalkan, 1 tim dilikuidasi, total Rp 216.900");
  });

  it("event dividen dan suspensi", () => {
    expect(categoryOf("asset_dividend")).toBe("aset");
    expect(categoryOf("asset_suspended")).toBe("aset");
    expect(categoryOf("set_news_event")).toBe("berita");
    const rows = buildAuditRows(
      [
        row("asset_dividend", { symbol: "AP", per_unit: 36170, total_paid: 108510 }, null),
        row("asset_suspended", { symbol: "AD", minutes: 10 }, null),
        row("asset_resumed", { symbol: "AD" }, null),
      ],
      lk,
    );
    expect(rows.map((r) => r.summary)).toEqual([
      "Dividen AP Rp 36.170 per unit, total Rp 108.510",
      "AD disuspensi 10 menit",
      "AD dibuka kembali",
    ]);
  });
});

describe("ringkasan anggota tim", () => {
  it("impor mencatat jumlah, tanpa nama", () => {
    const [r] = buildAuditRows([row("import_members", { teams: 3, added: 24, removed: 10 }, "ad")], lookup);
    expect(r.category).toBe("koreksi");
    expect(r.summary).toBe("Anggota diimpor: 3 tim, 24 anggota baru, 10 anggota lama diganti");
  });
  it("tambah, ubah, dan hapus satu anggota menyebut tim", () => {
    const rows = buildAuditRows(
      [
        row("upsert_member", { team_id: "t1", member_id: 5, created: true }, "ad"),
        row("upsert_member", { team_id: "t1", member_id: 5, created: false }, "ad"),
        row("delete_member", { team_id: "t1", member_id: 5 }, "ad"),
      ],
      lookup,
    );
    expect(rows.map((x) => x.summary)).toEqual([
      "Tim Elang: anggota ditambah",
      "Tim Elang: anggota diubah",
      "Tim Elang: satu anggota dihapus",
    ]);
  });
});

describe("ubah tim dan pos", () => {
  it("ganti nama tim memuat nama lama dan baru, kategori koreksi", () => {
    const [r] = buildAuditRows(
      [row("rename_team", { team_id: "t1", before: "Elang", after: "Elang Emas" }, "ad")],
      lookup,
    );
    expect(r.category).toBe("koreksi");
    expect(r.summary).toBe("Tim diganti nama: Elang → Elang Emas");
  });
  it("ubah pos menyebut hanya bagian yang berubah", () => {
    const rows = buildAuditRows(
      [
        row(
          "update_post",
          {
            post_id: "p1",
            name_before: "Pos 3 · A",
            name_after: "Pos 3 · B",
            location_before: "Aula",
            location_after: "Aula",
          },
          "ad",
        ),
        row(
          "update_post",
          {
            post_id: "p1",
            name_before: "Pos 3 · A",
            name_after: "Pos 3 · A",
            location_before: "Aula",
            location_after: "Lapangan",
          },
          "ad",
        ),
      ],
      lookup,
    );
    expect(rows.map((x) => x.summary)).toEqual([
      "Pos diubah: Pos 3 · A → Pos 3 · B",
      "Pos diubah: Pos 3 · A, lokasi Aula → Lapangan",
    ]);
    expect(categoryOf("update_post")).toBe("pos");
  });
  it("ubah nama PIC tercatat dengan nama lama dan baru", () => {
    const [r] = buildAuditRows(
      [row("update_pic_name", { post_id: "p1", guard_id: "g1", from: null, to: "Budi" }, "ad")],
      lookup,
    );
    expect(r.category).toBe("pos");
    expect(r.summary).toBe("Nama PIC Pos 3 · Merakit: (kosong) → Budi");
  });
  it("reset kata sandi pos tidak memuat kata sandi", () => {
    const [r] = buildAuditRows([row("reset_post_password", { post_id: "p1", guard_id: "g1" }, "ad")], lookup);
    expect(r.category).toBe("pos");
    expect(r.summary).toBe("Kata sandi akun Pos 3 · Merakit diatur ulang");
  });
});

describe("ringkasan kiriman lomba", () => {
  const sent = (n: number) =>
    buildAuditRows([row("submission_sent", { contest: "scratch", submit_count: n }, "a1")], lookup)[0]
      .summary;
  it("kiriman pertama dan kiriman ulang", () => {
    expect(sent(1)).toBe("guard1 · Alya mengirim link Scratch");
    expect(sent(3)).toBe("guard1 · Alya mengirim link Scratch (ke-3)");
  });
  it("saklar buka/tutup", () => {
    const [open] = buildAuditRows(
      [row("submission_toggled", { contest: "website", is_open: true }, "ad")],
      lookup,
    );
    const [shut] = buildAuditRows(
      [row("submission_toggled", { contest: "website", is_open: false }, "ad")],
      lookup,
    );
    expect(open.summary).toBe("Pengumpulan Website dibuka");
    expect(shut.summary).toBe("Pengumpulan Website ditutup");
  });
  it("reset semua kiriman", () => {
    const [r] = buildAuditRows([row("submissions_reset", { scratch: 4, website: 3 }, "ad")], lookup);
    expect(r.summary).toBe("Semua kiriman dihapus: 4 Scratch, 3 Website");
    expect(r.category).toBe("kiriman");
  });
});

describe("ringkasan CTF", () => {
  const one = (action: string, payload: Record<string, unknown>) =>
    buildAuditRows([row(action, payload, "ad")], lookup)[0];
  it("semua aksi ctf_ masuk kategori ctf", () => {
    expect(categoryOf("ctf_state_changed")).toBe("ctf");
    expect(categoryOf("ctf_score_adjusted")).toBe("ctf");
    expect(categoryOf("ctf_reset")).toBe("ctf");
  });
  it("status kompetisi", () => {
    expect(one("ctf_state_changed", { action: "pause" }).summary).toBe("Kompetisi CTF dijeda");
  });
  it("koreksi skor memuat selisih, sebelum/sesudah, alasan", () => {
    expect(
      one("ctf_score_adjusted", { team_id: "t1", delta: -50, before: 390, after: 340, reason: "aturan hint" })
        .summary,
    ).toBe("Tim Elang −50 poin CTF (390 → 340) · alasan: aturan hint");
  });
  it("perubahan challenge menyebut bagian yang berubah dan alasan, tanpa nilai flag", () => {
    const s = one("ctf_challenge_saved", {
      title: "Pola",
      changed: ["points", "flags"],
      reason: "bobot",
    }).summary;
    expect(s).toBe("Challenge CTF diubah: Pola (points, flags) · alasan: bobot");
  });
  it("impor CSV menyebut jumlah dibuat, dilewati, dan diterbitkan", () => {
    expect(one("ctf_challenges_imported", { created: 18, skipped: 2, published: 0 }).summary).toBe(
      "Impor challenge CTF dari CSV: 18 dibuat, 2 dilewati",
    );
    expect(one("ctf_challenges_imported", { created: 3, skipped: 0, published: 3 }).summary).toBe(
      "Impor challenge CTF dari CSV: 3 dibuat, 0 dilewati, 3 diterbitkan",
    );
    expect(categoryOf("ctf_challenges_imported")).toBe("ctf");
  });
});

describe("hapus berita", () => {
  it("kategori berita; ringkasan memuat judul atau jumlah", () => {
    expect(categoryOf("delete_news")).toBe("berita");
    expect(categoryOf("delete_all_news")).toBe("berita");
    const [a, b] = buildAuditRows(
      [
        row("delete_news", { news_id: "n1", title: "Harga batu bara melemah" }, "ad"),
        row("delete_all_news", { removed: 650 }, "ad"),
      ],
      lookup,
    );
    expect(a.summary).toBe("Berita dihapus: Harga batu bara melemah");
    expect(b.summary).toBe("Semua berita draf dan siap dihapus: 650 berita");
  });
});

describe("impor berita", () => {
  it("kategori berita; ringkasan memuat jumlah saja", () => {
    expect(categoryOf("import_news")).toBe("berita");
    const [a, b] = buildAuditRows(
      [
        row("import_news", { added: 24, skipped: 1, removed: 0, ready: true, replace: false }, "ad"),
        row("import_news", { added: 650, skipped: 0, removed: 650, ready: false, replace: true }, "ad"),
      ],
      lookup,
    );
    expect(a.summary).toBe("Berita diimpor: 24 ditambah, 1 dilewati (ditandai siap)");
    expect(b.summary).toBe("Berita diimpor: 650 ditambah, 0 dilewati, 650 lama diganti");
  });

  it("ronde pos rally: kategori dan ringkasan", () => {
    expect(categoryOf("pos_round_start")).toBe("pos");
    expect(categoryOf("pos_round_close")).toBe("pos");
    expect(categoryOf("set_post_rules")).toBe("pos");
    expect(categoryOf("pos_round_claim")).toBe("hadiah");
    const lookup = { teams: { t1: "Tim Elang" }, posts: { p1: "Pos 3 · Lempar" }, actors: {} };
    const sum = (action: string, payload: Record<string, unknown>) =>
      buildAuditRows([row(action, payload)], lookup)[0].summary;
    expect(sum("pos_round_start", { post_id: "p1", teams: 3 })).toBe("Ronde dimulai di Pos 3 · Lempar · 3 tim");
    expect(sum("pos_round_leave", { post_id: "p1", team_id: "t1" })).toBe("Tim Elang dikeluarkan dari ronde Pos 3 · Lempar");
    expect(sum("pos_round_claim", { post_id: "p1", team_id: "t1", place: 1, amount: 50000 })).toContain("Tim Elang Juara 1 di Pos 3 · Lempar");
    expect(sum("pos_round_close", { post_id: "p1", forfeited: [{ team_id: "t1", place: 2 }] })).toBe("Ronde Pos 3 · Lempar ditutup · 1 hadiah hangus");
    expect(sum("pos_round_cancel", { post_id: "p1", by: "admin", claimed: 0 })).toBe("Ronde Pos 3 · Lempar dibatalkan oleh admin");
    expect(
      sum("set_post_rules", {
        post_id: "p1",
        max_teams_before: null,
        max_teams_after: 3,
        duration_sec_before: null,
        duration_sec_after: 300,
        prizes_before: null,
        prizes_after: [50000, 20000],
      }),
    ).toContain("kuota – → 3 tim, waktu – → 5 mnt");
  });
});

describe("buildAuditRows: futsal", () => {
  const futLookup = { ...lookup, teams: { ta: "Kelas A", tb: "Kelas B" } };
  const duelPayload = { match_id: "m1", team_a: "ta", team_b: "tb" };
  const one = (action: string, payload: Record<string, unknown>) =>
    buildAuditRows([row(action, { ...duelPayload, ...payload })], futLookup)[0];

  it("meringkas gol, hasil, dan kartu dengan nama tim", () => {
    expect(one("futsal_goal", { side: "a", delta: 1, goals: 3 }).summary).toBe("Futsal Kelas A vs Kelas B: gol +1 untuk tim Home (jadi 3)");
    expect(one("futsal_goal", { side: "b", delta: -1, goals: 1 }).summary).toContain("gol −1 untuk tim Away");
    expect(one("futsal_match_finish", { result: "draw", goals_a: 2, goals_b: 2 }).summary).toBe("Futsal selesai Kelas A vs Kelas B 2–2 (seri)");
    expect(one("futsal_match_finish", { result: "b", goals_a: 0, goals_b: 1 }).summary).toContain("Away menang");
    expect(one("futsal_card_add", { kind: "red", team_id: "ta", member_id: 5 }).summary).toContain("kartu merah untuk pemain Kelas A");
    expect(one("futsal_card_add", { kind: "red", second_yellow: true, team_id: "ta", member_id: 5 }).summary).toContain("merah (kuning kedua) untuk pemain Kelas A");
    expect(one("futsal_reset", { matches: 12, cards: 3, knockout: 2 }).summary).toBe("Futsal di-reset: 12 hasil pertandingan dikembalikan ke terjadwal, 3 kartu dan 2 babak gugur dihapus (jadwal dan grup tetap)");
    expect(one("futsal_delete_all", { matches: 21, cards: 3, group_teams: 10 }).summary).toBe("Semua data futsal dihapus: 21 pertandingan, 3 kartu, dan 10 tim di grup");
    expect(one("futsal_delete_all", { matches: 0 }).category).toBe("futsal");
    expect(one("futsal_generate_knockout", { stage: "semifinal", created: 2 }).summary).toBe("Semifinal dibuat otomatis dari klasemen fase grup");
    expect(one("futsal_generate_knockout", { stage: "final", created: 2 }).summary).toContain("Final dan perebutan juara 3");
    expect(one("futsal_reset", { matches: 0 }).category).toBe("futsal");
    expect(one("futsal_match_start", {}).summary).toBe("Pertandingan futsal dimulai: Kelas A vs Kelas B");
    expect(one("futsal_card_add", { kind: "yellow", team_id: "ta", member_id: 5 }).category).toBe("futsal");
  });
  it("tidak memuat nama pemain", () => {
    const r = one("futsal_card_add", { kind: "yellow", team_id: "ta", member_id: 5, player: "Budi" });
    expect(r.summary).not.toContain("Budi");
  });
});
