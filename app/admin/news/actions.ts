"use server";

import { z } from "zod";
import { mapRpcError } from "@/lib/errors";
import { importNewsSchema, setNewsBankruptcySchema, setNewsEventSchema } from "@/lib/schemas/admin";
import { uuidSchema, type ActionResult } from "@/lib/schemas/common";
import { toPoolNews, type HandNews } from "@/scripts/news-hand-lib";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

/** Tandai siap / keluarkan berita dari kumpulan (`admin_set_news_ready`). Hanya SEBELUM game dibuka; sesudahnya database menolak. */
export async function setNewsReady(input: unknown): Promise<ActionResult> {
  const parsed = z.object({ newsId: uuidSchema, ready: z.boolean() }).safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_news_ready", {
    p_news_id: parsed.data.newsId,
    p_ready: parsed.data.ready,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_set_news_ready] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}

/**
 * Mulai ulang berita (`admin_restart_news`): semua berita terpakai/tayang kembali ke kumpulan, daftar berita tim dan catatan
 * event dikosongkan, jeda dan masa tenang event dimulai lagi. Harga dan saldo tidak berubah. Mengembalikan jumlah berita yang
 * dikembalikan. Ditolak setelah game selesai.
 */
export async function restartNews(): Promise<ActionResult<number>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_restart_news");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_restart_news] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: typeof data === "number" ? data : 0 };
}

/**
 * Lewati berita (`admin_skip_news`, untuk pengujian): efek berita yang sedang tayang diterapkan SEKARANG lewat jalur mesin yang
 * sama, lalu berita berikutnya tayang dengan jeda normal. Mengembalikan judul berita yang dilewati. Hanya saat game `open`.
 */
export async function skipNews(): Promise<ActionResult<string>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_skip_news");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_skip_news] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: typeof data === "string" ? data : "" };
}

/**
 * Pasang/lepas aset bangkrut pada berita draf (`admin_set_news_bankruptcy`). Hanya SEBELUM game dibuka.
 * Mengembalikan jumlah berita LAIN yang masih punya efek harga pada aset itu (berita itu akan gagal terbit).
 */
export async function setNewsBankruptcy(input: unknown): Promise<ActionResult<number>> {
  const parsed = setNewsBankruptcySchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_set_news_bankruptcy", {
    p_news_id: v.newsId,
    p_asset_id: v.assetId as string, // null = lepas (fungsi menerima null)
    p_liquidation_bps: v.liquidationPct * 100,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_set_news_bankruptcy] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: typeof data === "number" ? data : 0 };
}

/**
 * Pasang/lepas event dividen atau suspensi pada berita draf (`admin_set_news_event`). Hanya SEBELUM game dibuka.
 * Dividen dikirim sebagai bps (persen × 100); suspensi dalam menit.
 */
export async function setNewsEvent(input: unknown): Promise<ActionResult> {
  const parsed = setNewsEventSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_news_event", {
    p_news_id: v.newsId,
    p_asset_id: v.assetId,
    p_kind: v.kind,
    p_amount: (v.amount === null ? null : v.kind === "dividend" ? v.amount * 100 : v.amount) as number,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_set_news_event] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}

export type ImportNewsSummary = { added: number; skipped: number; removed: number };

/**
 * Impor satu batch berita dari spreadsheet (`admin_import_news`, maksimal 100 per panggilan; klien memecah berkas besar). Server
 * membuat laporan Analisa Pasar 4 paragraf dari efek yang sebenarnya (kamus sifat aset yang sama dengan berita tulis tangan,
 * `scripts/news-hand-lib.ts`) karena RPC admin tidak bisa menulis `news_analysis`. Database memvalidasi ulang semuanya dan
 * seluruh batch atomik; judul yang sudah ada dilewati, jadi batch yang terputus bisa diulang. `replace` menghapus berita draf dan
 * siap lama lebih dulu (hanya di batch pertama oleh klien). Hanya admin, hanya SEBELUM game dibuka. Isi berita tidak dicatat di
 * audit; yang tercatat hanya jumlah.
 */
export async function importNews(input: unknown): Promise<ActionResult<ImportNewsSummary>> {
  const parsed = importNewsSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const v = parsed.data;

  const hand: HandNews[] = v.items.map((n, i) => ({
    id: `I${i + 1}`,
    kind: n.event ? n.event.kind : "price",
    title: n.title,
    body: n.body,
    effects: n.effects,
    event: n.event ? { symbol: n.event.symbol, amount: n.event.amount } : null,
  }));
  const analysis = toPoolNews(hand).map((p) => p.analysis);
  const items = v.items.map((n, i) => ({ ...n, analysis: analysis[i] }));

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_import_news", {
    p_items: items as unknown as Json,
    p_ready: v.ready,
    p_replace: v.replace,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_import_news] galat tak terduga:", error.message);
    const message =
      mapped.code === "news_invalid_effects"
        ? "Ada berita di batch ini yang tidak memenuhi aturan database (jumlah aset, batas persen, atau event). Muat ulang halaman karena aturan mungkin berubah, lalu periksa pratinjau lagi."
        : mapped.code === "asset_not_found"
          ? "Ada kode aset yang tidak dikenal atau tidak aktif. Muat ulang halaman lalu coba lagi."
          : mapped.message;
    return { ok: false, ...mapped, message };
  }
  const r = (data ?? {}) as { added?: number; skipped?: number; removed?: number };
  return { ok: true, data: { added: r.added ?? 0, skipped: r.skipped ?? 0, removed: r.removed ?? 0 } };
}

/**
 * Hapus satu berita draf atau siap (`admin_delete_news`): hanya SEBELUM game dibuka, tidak untuk berita yang sedang tayang atau
 * sudah terpakai. Efek, event, dan laporan analisa ikut terhapus. Tidak bisa dibatalkan. Audit memuat judul.
 */
export async function deleteNews(input: unknown): Promise<ActionResult> {
  const parsed = z.object({ newsId: uuidSchema }).safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_delete_news", { p_news_id: parsed.data.newsId });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_delete_news] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}

/**
 * Hapus SEMUA berita draf dan siap (`admin_delete_all_news`): hanya SEBELUM game dibuka; berita yang sedang tayang atau sudah
 * terpakai tidak tersentuh. Mengembalikan jumlah yang dihapus. Tidak bisa dibatalkan. Audit memuat jumlah.
 */
export async function deleteAllNews(): Promise<ActionResult<number>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_delete_all_news");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_delete_all_news] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: typeof data === "number" ? data : 0 };
}
