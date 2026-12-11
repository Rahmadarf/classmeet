import { z } from "zod";
import { uuidSchema } from "./common";

/** Koreksi saldo (`admin_adjust_cash`): selisih bilangan bulat bukan nol (negatif = mengurangi) + alasan wajib. */
export const adjustCashSchema = z.object({
  teamId: uuidSchema,
  delta: z
    .number()
    .int()
    .safe()
    .refine((n) => n !== 0, { message: "Selisih tidak boleh nol." }),
  reason: z.string().trim().min(3).max(300),
});

export type AdjustCashInput = z.infer<typeof adjustCashSchema>;

/** Lihat kartu QR tim (server action `getTeamQr`). */
export const viewTeamQrSchema = z.object({ teamId: uuidSchema });

/** Hapus tim (`admin_delete_team`, hanya saat status `setup`). */
export const deleteTeamSchema = z.object({ teamId: uuidSchema });

/** Hapus pos beserta akun penjaganya (`admin_delete_post`, hanya saat status `setup`). */
export const deletePostSchema = z.object({ postId: uuidSchema });

/** Stok pasar (`admin_set_stock`): bilangan bulat ≥ 0 + alasan wajib. */
export const setStockSchema = z.object({
  assetId: uuidSchema,
  stock: z.number().int().min(0).max(1_000_000),
  reason: z.string().trim().min(3).max(300),
});

/** Tambah/ubah aset (`admin_upsert_asset`, hanya sebelum game dibuka). `assetId` null = aset baru. */
export const upsertAssetSchema = z
  .object({
    assetId: uuidSchema.nullable(),
    symbol: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2,8}$/),
    name: z.string().trim().min(1).max(80),
    sector: z.string().trim().min(1).max(60),
    price: z.number().int().safe().positive(),
    minPrice: z.number().int().safe().positive(),
    maxPrice: z.number().int().safe().positive(),
    stock: z.number().int().min(0).max(1_000_000),
    active: z.boolean(),
  })
  .refine((v) => v.maxPrice >= v.minPrice && v.price >= v.minPrice && v.price <= v.maxPrice, {
    message: "Harga harus di antara rentang minimum dan maksimum.",
    path: ["price"],
  });

/** Aset bangkrut pada berita draf (`admin_set_news_bankruptcy`). `assetId` null = lepas. Likuidasi 0–50 % dari harga acuan. */
export const setNewsBankruptcySchema = z.object({
  newsId: uuidSchema,
  assetId: uuidSchema.nullable(),
  liquidationPct: z.number().int().min(0).max(50),
});

/**
 * Event dividen/suspensi pada berita draf (`admin_set_news_event`). Dividen: 1-10 % harga acuan per unit (dikirim sebagai
 * bps 100-1000); suspensi: 1-30 menit. `amount` null = lepas event itu.
 */
export const setNewsEventSchema = z
  .object({
    newsId: uuidSchema,
    assetId: uuidSchema,
    kind: z.enum(["dividend", "suspend"]),
    amount: z.number().int().nullable(),
  })
  .refine(
    (v) =>
      v.amount === null ||
      (v.kind === "dividend" ? v.amount >= 1 && v.amount <= 10 : v.amount >= 1 && v.amount <= 30),
    { message: "Nilai di luar rentang." },
  );

/** Tim baru (akun tim dibuat di server): hanya nama; username, QR, dan kode cadangan dibuat otomatis. */
export const createTeamSchema = z.object({ name: z.string().trim().min(2).max(40) });

/** Ganti nama tim (`admin_rename_team`): hanya nama; QR, username, dan kode cadangan tidak berubah. */
export const renameTeamSchema = z.object({ teamId: uuidSchema, name: z.string().trim().min(2).max(40) });

/**
 * Impor anggota tim (`admin_import_team_members`): baris datar hasil pengurai (`lib/admin/members.ts`). Hanya pagar bentuk;
 * database memvalidasi ulang (tim ada, nama tidak kembar, batas panjang). Maksimal 2.000 baris.
 */
export const importMembersSchema = z.object({
  rows: z
    .array(
      z.object({
        team: z.string().trim().min(1).max(80),
        name: z.string().trim().min(1).max(80),
        class: z.string().trim().max(40).nullable(),
        captain: z.boolean(),
      }),
    )
    .min(1)
    .max(2000),
  /** true: nama tim di berkas yang belum ada dibuat otomatis (akun, QR, kode cadangan); false: tim tak dikenal menolak impor. */
  createMissing: z.boolean().optional(),
});

/** Satu anggota (`admin_upsert_team_member`): `memberId` null = tambah baru. */
export const saveMemberSchema = z.object({
  memberId: z.number().int().positive().nullable(),
  teamId: uuidSchema,
  name: z.string().trim().min(1).max(80),
  className: z.string().trim().max(40).nullable(),
  captain: z.boolean(),
});

export const deleteMemberSchema = z.object({ memberId: z.number().int().positive() });

/**
 * Aturan ronde pos rally (`admin_set_post_rules`): kuota tim, batas waktu opsional (menit; disimpan sebagai detik), dan hadiah per juara (Rp, urut juara 1..n;
 * jumlah elemen = jumlah juara, 1-4). Database menegakkan ulang batasnya dan mengunci perubahan setelah game keluar dari `setup`.
 */
export const postRulesSchema = z
  .object({
    maxTeams: z.number().int().min(1).max(50),
    /** Batas waktu (menit); null = pos tanpa timer (mis. cepat-cepatan: juara diketuk sesuai urutan finis). */
    durationMinutes: z.number().int().min(1).max(120).nullable(),
    prizes: z.array(z.number().int().safe().positive().max(1_000_000_000_000)).min(1).max(4),
  })
  .refine((v) => v.prizes.length <= v.maxTeams, {
    message: "Jumlah juara tidak boleh melebihi kuota tim.",
    path: ["prizes"],
  });
export type PostRulesInput = z.infer<typeof postRulesSchema>;

/**
 * Pos/lomba baru + akunnya: nama game, lokasi, dan kata sandi awal (username dibuat otomatis, mis. guard7 atau pic2). Pos `rally` wajib membawa
 * aturan ronde (`rules`); lomba tidak memakainya.
 */
export const createPostSchema = z
  .object({
    /** `rally` = pos dengan akun guard; `lomba` = lomba dengan akun PIC (tanpa alur ronde). Remember Card dipilih di /admin/remember-card. */
    kind: z.enum(["rally", "lomba"]).default("rally"),
    gameName: z.string().trim().min(2).max(60),
    location: z.string().trim().min(2).max(80),
    /** Nama PIC/penjaga yang bertanggung jawab (tampil di daftar pos); kosong = nama bawaan ("Penjaga Pos N" / "PIC Lomba N"). */
    picName: z.string().trim().max(60).optional(),
    password: z.string().min(8).max(72),
    rules: postRulesSchema.optional(),
  })
  .refine((v) => v.kind === "lomba" || v.rules !== undefined, {
    message: "Pos rally wajib punya kuota tim, batas waktu, dan hadiah.",
    path: ["rules"],
  });

/**
 * Ubah nama game dan lokasi satu pos/lomba (`admin_update_post`); nomor, jenis, dan penjaga/PIC tidak berubah. `rules` (hanya pos rally biasa):
 * undefined = tidak diubah; bila dikirim dan berbeda dari yang tersimpan, hanya diterima saat game `setup`.
 */
export const updatePostSchema = z.object({
  postId: uuidSchema,
  gameName: z.string().trim().min(2).max(60),
  location: z.string().trim().min(2).max(80),
  /** Nama PIC/penjaga baru; undefined = tidak diubah. Minimal 2 huruf bila diisi. */
  picName: z.string().trim().min(2).max(60).optional(),
  rules: postRulesSchema.optional(),
});

/** Batalkan ronde pos yang macet (admin; `admin_pos_round_cancel`). */
export const cancelPosRoundSchema = z.object({ postId: uuidSchema });

/** Atur ulang kata sandi akun penjaga/PIC sebuah pos (hanya admin, lewat service role). */
/** Link masuk akun pos/lomba (aksi `getPostLoginLink`, `createPostLoginLink`, `revokePostLoginLink`). */
export const postLoginLinkSchema = z.object({ postId: uuidSchema });

export const resetPostPasswordSchema = z.object({
  postId: uuidSchema,
  password: z.string().min(8).max(72),
});

/**
 * Pengaturan toko (`admin_set_trade_settings`, docs/17): selisih jual, tekanan stok per unit, batas tekanan (basis poin),
 * lama pemulihan (menit), dan batas pegang (% stok awal). Hanya pagar bentuk; database menegakkan rentang dan kunci
 * setelah game dimulai.
 */
export const tradeSettingsSchema = z
  .object({
    sellSpreadBps: z.number().int().min(0).max(2000),
    pressureBpsPerUnit: z.number().int().min(0).max(500),
    pressureCapBps: z.number().int().min(0).max(5000),
    pressureDecayMinutes: z.number().int().min(1).max(240),
    holdCapPct: z.number().int().min(1).max(100),
  })
  .refine((v) => v.sellSpreadBps > v.pressureBpsPerUnit, {
    message: "Selisih jual harus lebih besar dari tekanan per unit.",
    path: ["sellSpreadBps"],
  });

/**
 * Pengaturan Analisa Pasar (pay to win): harga (rupiah bulat, 0 = gratis) dan saklar. Boleh diubah kapan saja, termasuk saat
 * game berjalan (`admin_set_analysis_settings`); berlaku untuk pembelian berikutnya.
 */
export const analysisSettingsSchema = z.object({
  price: z.number().int().min(0).max(100_000_000),
  enabled: z.boolean(),
});

/** Saklar masuk tanpa kamera (`admin_set_qr_paste`): kotak tempel/seret gambar QR di layar masuk tim (/kiosk dan /ctf) dan layar pindai penjaga/PIC. */
export const qrPasteSchema = z.object({ enabled: z.boolean() });

/**
 * Impor berita (`admin_import_news`): satu batch hasil pengurai (`lib/news/import.ts`), maksimal 100 berita. Hanya pagar bentuk;
 * database memvalidasi ulang (jumlah aset, batas persen, aset aktif, event). Persen dalam basis poin; `amount` event: dividen = bps
 * harga, suspensi = menit, bangkrut = bps likuidasi.
 */
export const importNewsSchema = z.object({
  replace: z.boolean(),
  ready: z.boolean(),
  items: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        body: z.string().trim().min(1).max(6000),
        effects: z
          .array(
            z.object({
              symbol: z.string().regex(/^[A-Z]{2,8}$/),
              pct_bps: z.number().int().min(-100000).max(100000),
            }),
          )
          .min(1)
          .max(40),
        event: z
          .object({
            kind: z.enum(["dividend", "suspend", "bankrupt"]),
            symbol: z.string().regex(/^[A-Z]{2,8}$/),
            amount: z.number().int().min(0).max(100000),
          })
          .nullable(),
        /** 4 paragraf laporan Analisa Pasar dari kolom analisa_1..4 spreadsheet (wajib; tidak dibuat otomatis). */
        analysis: z.array(z.string().trim().min(1).max(1500)).length(4),
      }),
    )
    .min(1)
    .max(100),
});
