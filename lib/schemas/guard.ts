import { z } from "zod";
import { uuidSchema } from "./common";

/** Token rahasia kartu tim (bagian `qr_token` dari isi QR). Hanya dipakai sekali untuk `resolve_team_qr`. */
export const resolveTeamSchema = z.object({ token: uuidSchema });

/**
 * Hadiah pos (`award_payout`): `requestId` dibuat saat form muncul dan dipakai ulang pada percobaan ulang.
 * Nominal bilangan bulat > 0, tanpa batas atas (diputuskan panitia; docs/04 §3.2). Catatan tidak dikirim dari UI.
 */
export const awardPayoutSchema = z.object({
  requestId: uuidSchema,
  teamId: uuidSchema,
  amount: z.number().int().safe().positive(),
});

/** PIN penjaga: 4–8 angka. */
export const verifyPinSchema = z.object({ pin: z.string().regex(/^\d{4,8}$/) });

/** Aksi ronde pos rally atas satu tim (keluarkan dari lobi, tetapkan juara). */
export const posTeamSchema = z.object({ teamId: uuidSchema });

/** Langganan push HP guard (alarm timer pos): endpoint HTTPS dari layanan push + dua kunci enkripsi (base64url). */
export const pushSubscriptionSchema = z.object({
  endpoint: z.url().max(2000).startsWith("https://"),
  p256dh: z.string().min(10).max(200),
  auth: z.string().min(10).max(100),
});
export const pushEndpointSchema = z.object({ endpoint: z.url().max(2000).startsWith("https://") });
