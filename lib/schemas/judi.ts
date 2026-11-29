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

/** Aturan pos judi (admin). Basis poin: 1000 = 10%. */
export const configSchema = z.object({
  targetBenar: z.number().int().min(1).max(100),
  stepBps: z.number().int().min(1).max(10_000),
  maxBps: z.number().int().min(10_000).max(1_000_000),
  minBid: z.number().int().safe().min(1),
  maxBid: z.number().int().safe().min(1).max(1_000_000_000_000),
});

export const voidRoundSchema = z.object({
  roundId: uuidSchema,
  reason: z.string().trim().min(3).max(300),
});
