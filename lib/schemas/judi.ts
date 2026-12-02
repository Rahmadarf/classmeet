import { z } from "zod";
import { requestIdSchema, uuidSchema } from "./common";

/**
 * Pos judi (scripts/sql/judi.sql). zod hanya memberi pesan lebih cepat dan menjaga bentuk data; database tetap
 * penegak aturan (batas bid, saldo, status ronde, kepemilikan pos).
 */
export const joinSchema = z.object({
  requestId: requestIdSchema,
  teamId: uuidSchema,
  amount: z.number().int().safe().positive(),
});

export const leaveSchema = z.object({ requestId: requestIdSchema, teamId: uuidSchema });

export const roundIdSchema = z.object({ roundId: uuidSchema });

export const adjustSchema = z.object({
  requestId: requestIdSchema,
  roundId: uuidSchema,
  teamId: uuidSchema,
  delta: z.union([z.literal(1), z.literal(-1)]),
});

/** Tebakan kartu: dua nomor slot 1..52 yang berbeda (database menegakkan sisanya: waktu, kartu terpasang, tim ikut ronde). */
export const pickSchema = z
  .object({
    requestId: requestIdSchema,
    roundId: uuidSchema,
    teamId: uuidSchema,
    slotA: z.number().int().min(1).max(52),
    slotB: z.number().int().min(1).max(52),
  })
  .refine((v) => v.slotA !== v.slotB);

export const undoPickSchema = z.object({ requestId: requestIdSchema, roundId: uuidSchema });

/** Tim pertama (lobi) dan pemindahan giliran (ronde berjalan). */
export const teamTurnSchema = z.object({ roundId: uuidSchema, teamId: uuidSchema });

/** Pencairan: tim memindai kartunya untuk menerima hasil. */
export const claimSchema = z.object({ requestId: requestIdSchema, teamId: uuidSchema });

/** Cairkan paksa (admin): kosong = semua yang belum diambil. */
export const adminClaimSchema = z.object({ roundId: uuidSchema.optional(), teamId: uuidSchema.optional() });

/** Aturan pos judi (admin). Basis poin: 1000 = 10%. */
export const configSchema = z.object({
  targetBenar: z.number().int().min(1).max(100),
  stepBps: z.number().int().min(1).max(10_000),
  maxBps: z.number().int().min(10_000).max(1_000_000),
  minBid: z.number().int().safe().min(1),
  maxBid: z.number().int().safe().min(1).max(1_000_000_000_000),
  mode: z.enum(["manual", "cards"]),
  cardDurationSec: z.number().int().min(10).max(3600),
  maxPlayers: z.number().int().min(1).max(52),
  memorizeSec: z.number().int().min(5).max(600),
});

/** Tunjuk pos Remember Card (admin): `postId` null = lepas penunjukan. */
export const rememberCardPostSchema = z.object({ postId: uuidSchema.nullable() });

export const voidRoundSchema = z.object({
  roundId: uuidSchema,
  reason: z.string().trim().min(3).max(300),
});
