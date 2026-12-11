import { formatRupiah } from "@/lib/money";
import { CONTESTS, isContestKey } from "@/lib/submit/view";

export type AuditRaw = {
  id: number;
  actorId: string | null;
  action: string;
  payload: Record<string, unknown>;
  createdAt: string;
};
export type Lookup = {
  actors: Record<string, string>;
  teams: Record<string, string>;
  posts: Record<string, string>;
  /** Kode aset menurut id (untuk ringkasan stok). */
  assets?: Record<string, string>;
};

export type AuditCategory =
  | "hadiah"
  | "koreksi"
  | "status"
  | "pos"
  | "berita"
  | "aset"
  | "kiriman"
  | "ctf"
  | "judi"
  | "futsal"
  | "perangkat"
  | "lainnya";

export const FILTERS: { key: "semua" | AuditCategory; label: string }[] = [
  { key: "semua", label: "Semua" },
  { key: "hadiah", label: "Hadiah" },
  { key: "koreksi", label: "Koreksi saldo" },
  { key: "status", label: "Status game" },
  { key: "pos", label: "Pos" },
  { key: "berita", label: "Berita" },
  { key: "aset", label: "Aset" },
  { key: "kiriman", label: "Kiriman" },
  { key: "ctf", label: "CTF" },
  { key: "judi", label: "Remember Card" },
  { key: "futsal", label: "Futsal" },
  { key: "perangkat", label: "Perangkat" },
];

/** Kategori menurut nama aksi (aksi yang benar-benar ditulis fungsi database; docs/04). */
export function categoryOf(action: string): AuditCategory {
  if (action === "payout_awarded" || action === "pos_round_claim") return "hadiah";
  if (
    action === "adjust_cash" ||
    action === "rotate_qr" ||
    action === "create_team" ||
    action === "rename_team" ||
    action === "delete_team" ||
    action === "view_team_qr" ||
    action === "import_members" ||
    action === "upsert_member" ||
    action === "delete_member"
  )
    return "koreksi";
  if (
    ["set_state", "reset_game", "leaderboard_visible", "freeze_leaderboard", "unfreeze_leaderboard"].includes(
      action,
    )
  )
    return "status";
  if (
    [
      "guard_set_post_open",
      "set_post_open",
      "upsert_post",
      "create_guard",
      "create_pic",
      "update_post",
      "update_pic_name",
      "reset_post_password",
      "delete_post",
      "set_post_rules",
      "pos_round_start",
      "pos_round_leave",
      "pos_round_cancel",
      "pos_round_end_early",
      "pos_round_close",
    ].includes(action)
  )
    return "pos";
  if (
    [
      "save_news",
      "import_news",
      "delete_news",
      "delete_all_news",
      "set_news_ready",
      "news_launch_failed",
      "set_news_settings",
      "restart_news",
      "skip_news",
      "set_news_bankruptcy",
      "set_news_event",
    ].includes(action)
  )
    return "berita";
  if (
    [
      "upsert_asset",
      "set_stock",
      "set_trade_settings",
      "set_analysis_settings",
      "asset_bankrupt",
      "asset_bankrupt_failed",
      "asset_dividend",
      "asset_suspended",
      "asset_resumed",
      "asset_event_failed",
    ].includes(action)
  )
    return "aset";
  if (action === "submission_sent" || action === "submission_toggled" || action === "submissions_reset")
    return "kiriman";
  if (action.startsWith("ctf_")) return "ctf";
  if (action.startsWith("gamble_")) return "judi";
  if (action.startsWith("futsal_") || action.startsWith("admin_futsal_")) return "futsal";
  if (action.startsWith("kiosk_") || action === "set_qr_paste") return "perangkat";
  return "lainnya";
}

export type AuditRow = {
  id: number;
  at: string;
  action: string;
  category: AuditCategory;
  actor: string;
  summary: string;
};

const num = (v: unknown) => (typeof v === "number" ? v : Number(v));
/** Basis poin → persen dengan koma desimal: 200 → "2", 20 → "0,2". */
const pctText = (bps: number) => String(bps / 100).replace(".", ",");
const str = (v: unknown) => (typeof v === "string" ? v : "");
const contestLabel = (v: unknown) => (isContestKey(v) ? CONTESTS[v].label : "lomba");
const signed = (n: number) => `${n < 0 ? "−" : "+"}${formatRupiah(Math.abs(n))}`;

/** Ringkasan satu baris (dalam Bahasa Indonesia) dari payload log; isi bebas pengguna diperlakukan sebagai teks biasa. */
export function summarize(row: AuditRaw, lookup: Lookup): string {
  const p = row.payload;
  const team = lookup.teams[str(p.team_id)] ?? "tim";
  const post = lookup.posts[str(p.post_id)] ?? "pos";
  const duel = `${lookup.teams[str(p.team_a)] ?? "tim Home"} vs ${lookup.teams[str(p.team_b)] ?? "tim Away"}`;
  switch (row.action) {
    case "payout_awarded":
      return `${team} ${signed(num(p.amount))} dari ${post}`;
    case "adjust_cash":
      return `${team} ${signed(num(p.delta))} · alasan: ${str(p.reason)}`;
    case "create_team":
      return `Tim baru: ${str(p.name)} (${str(p.username)})`;
    case "rename_team":
      return `Tim diganti nama: ${str(p.before)} → ${str(p.after)}`;
    case "update_post": {
      const nameChanged = str(p.name_before) !== str(p.name_after);
      const locChanged = str(p.location_before) !== str(p.location_after);
      const parts = [
        nameChanged ? `${str(p.name_before)} → ${str(p.name_after)}` : str(p.name_after),
        locChanged ? `lokasi ${str(p.location_before)} → ${str(p.location_after)}` : null,
      ].filter(Boolean);
      return `Pos diubah: ${parts.join(", ")}`;
    }
    case "update_pic_name":
      return `Nama PIC ${post}: ${p.from ? str(p.from) : "(kosong)"} → ${str(p.to)}`;
    case "reset_post_password":
      return `Kata sandi akun ${post} diatur ulang`;
    case "create_guard":
      return `Penjaga baru: ${str(p.username)} + ${post}`;
    case "create_pic":
      return `PIC lomba baru: ${str(p.username)} + ${post}`;
    case "delete_team":
      return `Tim dihapus: ${str(p.name)} (${str(p.username)})`;
    case "delete_post":
      return `Pos dihapus: ${str(p.name)}${p.guard_deleted === true ? ` + penjaga ${str(p.guard_username)}` : ""}`;
    case "import_members":
      return `Anggota diimpor: ${num(p.teams)} tim, ${num(p.added)} anggota baru, ${num(p.removed)} anggota lama diganti`;
    case "upsert_member":
      return `${team}: anggota ${p.created === true ? "ditambah" : "diubah"}`;
    case "delete_member":
      return `${team}: satu anggota dihapus`;
    case "view_team_qr":
      return `${team}: kartu QR dilihat`;
    case "rotate_qr":
      return `${team}: kartu QR diganti`;
    case "set_state":
      return `Game: ${str(p.from)} → ${str(p.to)}`;
    case "leaderboard_visible":
      return p.visible === true
        ? "Leaderboard ditampilkan di layar publik"
        : "Leaderboard disembunyikan dari layar publik";
    case "freeze_leaderboard":
      return "Leaderboard dibekukan";
    case "unfreeze_leaderboard":
      return "Pembekuan leaderboard dilepas";
    case "guard_set_post_open":
      return `${post} ${p.is_open === true ? "jadi Tersedia" : "jadi Tidak tersedia"}`;
    case "save_news":
      return "Berita disimpan";
    case "delete_news":
      return `Berita dihapus: ${str(p.title)}`;
    case "delete_all_news":
      return `Semua berita draf dan siap dihapus: ${num(p.removed)} berita`;
    case "import_news":
      return `Berita diimpor: ${num(p.added)} ditambah, ${num(p.skipped)} dilewati${num(p.removed) > 0 ? `, ${num(p.removed)} lama diganti` : ""}${p.ready === true ? " (ditandai siap)" : ""}`;
    case "set_news_ready":
      return p.ready === true ? "Berita ditandai siap" : "Berita dikeluarkan dari kumpulan";
    case "news_launch_failed":
      return "Peluncuran berita gagal (dicatat sistem)";
    case "set_post_open":
      return `${post} ${p.is_open === true ? "jadi Tersedia" : "jadi Tidak tersedia"} oleh admin`;
    case "upsert_post":
      return `${p.created === true ? "Pos baru" : "Pos diubah"}: ${str(p.name)}`;
    case "upsert_asset":
      return `${p.created === true ? "Aset baru" : "Aset diubah"}: ${str(p.symbol)}`;
    case "set_stock":
      return `Stok ${lookup.assets?.[str(p.asset_id)] ?? "aset"} ${num(p.before)} → ${num(p.after)} · alasan: ${str(p.reason)}`;
    case "set_trade_settings":
      return `Pengaturan toko diubah: selisih jual ${pctText(num(p.sell_spread_bps))} %, tekanan ${pctText(num(p.pressure_bps_per_unit))} % per unit, batas pegang ${num(p.hold_cap_pct)} %`;
    case "set_analysis_settings":
      return `Analisa Pasar ${p.enabled === true ? "aktif" : "dimatikan"}, harga ${formatRupiah(num(p.price))}`;
    case "set_qr_paste":
      return p.enabled === true
        ? "Masuk tanpa kamera (tempel QR) dinyalakan"
        : "Masuk tanpa kamera (tempel QR) dimatikan";
    case "set_news_settings":
      return "Pengaturan berita diubah";
    case "reset_game":
      return `Game di-reset: saldo ${num(p.teams)} tim jadi Rp 0, ${num(p.transactions)} transaksi dan ${num(p.payouts)} hadiah pos dihapus, ${num(p.news_ready)} berita kembali ke kumpulan`;
    case "skip_news":
      return `Berita dilewati (efek diterapkan sekarang): ${str(p.title)}`;
    case "restart_news":
      return `Berita dimulai ulang: ${num(p.restored)} berita kembali ke kumpulan`;
    case "set_news_bankruptcy":
      return p.asset_id ? "Berita: aset bangkrut dipasang" : "Berita: aset bangkrut dilepas";
    case "asset_bankrupt": {
      const holders = Array.isArray(p.holders) ? p.holders.length : 0;
      return `${str(p.symbol)} bangkrut: ${num(p.orders_cancelled)} order dibatalkan, ${holders} tim dilikuidasi, total ${formatRupiah(num(p.total_paid))}`;
    }
    case "set_news_event": {
      const kind = str(p.kind) === "dividend" ? "dividen" : "suspensi";
      return p.amount === null || p.amount === undefined
        ? `Berita: event ${kind} dilepas`
        : `Berita: event ${kind} dipasang`;
    }
    case "asset_dividend":
      return `Dividen ${str(p.symbol)} ${formatRupiah(num(p.per_unit))} per unit, total ${formatRupiah(num(p.total_paid))}`;
    case "asset_suspended":
      return `${str(p.symbol)} disuspensi ${num(p.minutes)} menit`;
    case "asset_resumed":
      return `${str(p.symbol)} dibuka kembali`;
    case "asset_event_failed":
      return "Event aset gagal dijalankan (dicatat sistem)";
    case "asset_bankrupt_failed":
      return "Likuidasi aset bangkrut gagal (dicatat sistem)";
    case "kiosk_login":
    case "kiosk_logout":
    case "kiosk_idle_logout": {
      const what =
        row.action === "kiosk_login" ? "masuk" : row.action === "kiosk_logout" ? "keluar" : "keluar otomatis";
      const device = str(p.device);
      return `${lookup.actors[row.actorId ?? ""] ?? "Tim"} ${what}${device ? ` · ${device}` : ""}`;
    }
    case "submission_sent": {
      const n = num(p.submit_count);
      const title = str(p.title);
      const what = title ? `"${title}" untuk ${contestLabel(p.contest)}` : `link ${contestLabel(p.contest)}`;
      return `${lookup.actors[row.actorId ?? ""] ?? "Tim"} mengirim ${what}${n > 1 ? ` (ke-${n})` : ""}`;
    }
    case "submissions_reset":
      return `Semua kiriman dihapus: ${num(p.scratch)} Scratch, ${num(p.website)} Website`;
    case "submission_toggled":
      return `Pengumpulan ${contestLabel(p.contest)} ${p.is_open === true ? "dibuka" : "ditutup"}`;
    case "ctf_state_changed": {
      const verb: Record<string, string> = {
        start: "dimulai",
        pause: "dijeda",
        resume: "dilanjutkan",
        end: "diakhiri",
      };
      return `Kompetisi CTF ${verb[str(p.action)] ?? str(p.action)}`;
    }
    case "ctf_phases_saved":
      return "Fase kompetisi CTF diatur";
    case "ctf_phase_started":
      return `Fase CTF dimulai lebih awal: ${str(p.phase)}${str(p.from_phase) ? ` (dari ${str(p.from_phase)})` : ""}, ${Math.round(num(p.skipped_sec) / 60)} menit dilewati`;
    case "ctf_integrity_saved":
      return `Integritas CTF diatur: mode ${str(p.mode)}${Array.isArray(p.steps) ? `, potongan ${p.steps.map(String).join("/")}` : ""}`;
    case "ctf_violation":
      return `${team} melanggar aturan CTF (${str(p.kind)}), pelanggaran ke-${num(p.n)}${num(p.penalty) > 0 ? `, −${num(p.penalty)} poin` : ""}`;
    case "ctf_violation_voided":
      return `Pelanggaran ke-${num(p.n)} ${team} dibatalkan (${num(p.refund)} poin kembali) · alasan: ${str(p.reason)}`;
    case "ctf_challenge_saved": {
      const changed = Array.isArray(p.changed) ? p.changed.map(String).join(", ") : "";
      const why = str(p.reason) ? ` · alasan: ${str(p.reason)}` : "";
      if (p.created === true) return `Challenge CTF dibuat: ${str(p.title) || "baru"}`;
      return `Challenge CTF diubah: ${str(p.title)}${changed ? ` (${changed})` : ""}${why}`;
    }
    case "ctf_challenges_imported":
      return `Impor challenge CTF dari CSV: ${num(p.created)} dibuat, ${num(p.skipped)} dilewati${num(p.published) > 0 ? `, ${num(p.published)} diterbitkan` : ""}`;
    case "ctf_challenge_status":
      return `Challenge CTF ${str(p.from)} → ${str(p.to)}${str(p.reason) ? ` · alasan: ${str(p.reason)}` : ""}`;
    case "ctf_score_adjusted":
      return `${team} ${num(p.delta) < 0 ? "−" : "+"}${Math.abs(num(p.delta))} poin CTF (${num(p.before)} → ${num(p.after)}) · alasan: ${str(p.reason)}`;
    case "ctf_announcement":
      return `Pengumuman CTF: ${str(p.body)}`;
    case "ctf_reset":
      return "Data CTF direset (latihan)";
    case "gamble_config_saved":
      return `Aturan Remember Card: target ${num(p.target_benar)} benar, naik ${pctText(num(p.step_bps))}% per benar, batas ${pctText(num(p.max_bps))}%, bid ${formatRupiah(num(p.min_bid))}–${formatRupiah(num(p.max_bid))}${str(p.mode) ? `, mode ${str(p.mode) === "cards" ? "kartu" : "manual"}${num(p.card_duration_sec) ? ` (${num(p.card_duration_sec)} dtk)` : ""}` : ""}`;
    case "gamble_round_started":
      return `Ronde Remember Card dimulai di ${post} · ${num(p.teams)} tim${str(p.mode) === "cards" ? " (mode kartu)" : ""}`;
    case "gamble_round_settled":
      return `Ronde Remember Card selesai di ${post} · ${num(p.teams)} tim, bid ${formatRupiah(num(p.total_bid))}, hasil ${formatRupiah(num(p.total_payout))}${str(p.by) === "admin" ? " (diselesaikan admin)" : ""}${p.unclaimed === true ? " · menunggu scan tim" : ""}`;
    case "gamble_cards_shuffled":
      return `Kartu Remember Card diacak di ${post}`;
    case "gamble_first_team_set":
      return `Tim pertama menebak (hasil suit): ${team} di ${post}`;
    case "gamble_turn_set":
      return `Giliran menebak dipindahkan ke ${team} di ${post}`;
    case "gamble_payout_claimed":
      return `Hasil Remember Card diambil · ${str(p.team_id) ? team : `${num(p.teams) || 1} tim`}, ${formatRupiah(num(p.total))}${str(p.by) === "admin" ? " (dicairkan paksa admin)" : " (scan tim)"}`;
    case "gamble_round_voided":
      return `Ronde Remember Card dibatalkan di ${post} · ${num(p.teams)} tim, bid ${formatRupiah(num(p.refunded))} dikembalikan · alasan: ${str(p.reason)}`;
    // Ronde pos rally (scripts/sql/pos-rounds.sql)
    case "set_post_rules": {
      const dur = (v: unknown, unset = "–") => (v === null || v === undefined ? unset : `${Math.round(num(v) / 60)} mnt`);
      const prizes = (v: unknown) =>
        Array.isArray(v) && v.length > 0 ? v.map((x) => formatRupiah(num(x))).join(" / ") : "–";
      return `Aturan ${post}: kuota ${p.max_teams_before ?? "–"} → ${num(p.max_teams_after)} tim, waktu ${dur(p.duration_sec_before, p.configured_before === true ? "tanpa timer" : "–")} → ${dur(p.duration_sec_after, "tanpa timer")}, hadiah ${prizes(p.prizes_before)} → ${prizes(p.prizes_after)}`;
    }
    case "pos_round_start":
      return `Ronde dimulai di ${post} · ${num(p.teams)} tim`;
    case "pos_round_leave":
      return `${team} dikeluarkan dari ronde ${post}`;
    case "pos_round_end_early":
      return `Ronde ${post} diakhiri lebih awal`;
    case "pos_round_cancel":
      return `Ronde ${post} dibatalkan${str(p.by) === "admin" ? " oleh admin" : ""}${num(p.claimed) > 0 ? ` · ${num(p.claimed)} hadiah sudah diklaim` : ""}`;
    case "pos_round_claim":
      return `${team} Juara ${num(p.place)} di ${post} ${signed(num(p.amount))} (scan ulang kartu)`;
    case "pos_round_close": {
      const lost = Array.isArray(p.forfeited) ? p.forfeited.length : 0;
      return `Ronde ${post} ditutup${lost > 0 ? ` · ${lost} hadiah hangus` : ""}`;
    }
    // Futsal (scripts/sql/futsal.sql). Payload hanya memuat id (tim, pertandingan, pemain), tidak pernah nama pemain.
    case "futsal_generate_knockout":
      return str(p.stage) === "final" ? "Final dan perebutan juara 3 dibuat otomatis dari hasil semifinal" : "Semifinal dibuat otomatis dari klasemen fase grup";
    case "futsal_reset":
      return `Futsal di-reset: ${num(p.matches)} hasil pertandingan dikembalikan ke terjadwal, ${num(p.cards)} kartu dan ${num(p.knockout)} babak gugur dihapus (jadwal dan grup tetap)`;
    case "futsal_delete_all":
      return `Semua data futsal dihapus: ${num(p.matches)} pertandingan, ${num(p.cards)} kartu, dan ${num(p.group_teams)} tim di grup`;
    case "futsal_match_create":
      return `Pertandingan futsal dibuat: ${duel}`;
    case "futsal_match_delete":
      return `Pertandingan futsal dihapus: ${duel}`;
    case "futsal_match_start":
      return `Pertandingan futsal dimulai: ${duel}`;
    case "futsal_match_reopen":
      return `Pertandingan futsal dibuka ulang untuk koreksi (${duel})`;
    case "futsal_goal":
      return `Futsal ${duel}: gol ${num(p.delta) > 0 ? "+1" : "−1"} untuk ${str(p.side) === "a" ? "tim Home" : "tim Away"} (jadi ${num(p.goals)})`;
    case "futsal_match_finish": {
      const result = str(p.result);
      return `Futsal selesai ${duel} ${num(p.goals_a)}–${num(p.goals_b)} (${result === "draw" ? "seri" : result === "a" ? "Home menang" : "Away menang"})`;
    }
    case "futsal_card_add":
      return `Futsal ${duel}: kartu ${str(p.kind) === "red" ? (p.second_yellow === true ? "merah (kuning kedua)" : "merah") : "kuning"} untuk pemain ${lookup.teams[str(p.team_id)] ?? "tim"}`;
    case "futsal_card_remove":
      return `Futsal ${duel}: kartu ${str(p.kind) === "red" ? "merah" : "kuning"} dihapus`;
    default:
      return row.action;
  }
}

/** Pelaku baris log. Akun yang sudah dihapus (hapus tim/pos) dilepas dari `actor_id`; identitasnya ada di `payload.actor_deleted`. */
function actorLabel(r: AuditRaw, lookup: Lookup): string {
  if (r.actorId) return lookup.actors[r.actorId] ?? "—";
  const gone = r.payload.actor_deleted;
  if (gone && typeof gone === "object") {
    const g = gone as Record<string, unknown>;
    const who = str(g.name) || str(g.username);
    if (who) return `${who} (akun dihapus)`;
  }
  return "sistem";
}

export function buildAuditRows(rows: AuditRaw[], lookup: Lookup): AuditRow[] {
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt,
    action: r.action,
    category: categoryOf(r.action),
    actor: actorLabel(r, lookup),
    summary: summarize(r, lookup),
  }));
}
