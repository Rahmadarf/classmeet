import { z } from "zod";
import { uuidSchema } from "./common";

export const phaseSchema = z.enum(["group", "semifinal", "third", "final"]);

/**
 * Buat pertandingan (`admin_futsal_match_create`). `kickoffAt` ISO (opsional), `label` opsional (maks 40), `phase` bawaan fase grup, `grp` huruf grup
 * (hanya untuk fase grup), `matchNo` nomor di jadwal, `slot` jam sesi (mis. "06.30 - 06.42").
 */
export const createMatchSchema = z
  .object({
    teamA: uuidSchema,
    teamB: uuidSchema,
    kickoffAt: z.iso.datetime({ offset: true }).nullable().optional(),
    label: z.string().trim().max(40).nullable().optional(),
    phase: phaseSchema.optional(),
    grp: z
      .string()
      .regex(/^[A-Z]$/)
      .nullable()
      .optional(),
    matchNo: z.number().int().min(1).max(10_000).nullable().optional(),
    slot: z.string().trim().max(20).nullable().optional(),
  })
  .refine((v) => v.teamA !== v.teamB, { message: "Dua tim harus berbeda." });

/** Aksi atas satu pertandingan (hapus, buka ulang, mulai). */
export const matchIdSchema = z.object({ matchId: uuidSchema });

/** Gol +1 / -1 (`futsal_goal`). */
export const goalSchema = z.object({
  matchId: uuidSchema,
  side: z.enum(["a", "b"]),
  delta: z.union([z.literal(1), z.literal(-1)]),
});

/** Selesai (`futsal_match_finish`): hasil harus cocok dengan skor; `wo` = tim yang WO (harus yang kalah). Keduanya diperiksa database. */
export const finishMatchSchema = z.object({
  matchId: uuidSchema,
  result: z.enum(["a", "draw", "b"]),
  wo: z.enum(["a", "b"]).nullable().optional(),
});

/** Impor jadwal dari sheet (`admin_futsal_import_schedule`): maksimal 200 baris. */
export const importScheduleSchema = z.object({
  rows: z
    .array(
      z.object({
        no: z.number().int().min(1).max(10_000),
        slot: z.string().trim().max(20).nullable(),
        stage: z.string().trim().min(1).max(40),
        home: z.string().trim().min(1).max(80),
        away: z.string().trim().min(1).max(80),
      }),
    )
    .min(1)
    .max(200),
});

/** Urutan lempar koin satu tim (1..20), null = hapus. */
export const coinOrderSchema = z.object({ teamId: uuidSchema, order: z.number().int().min(1).max(20).nullable() });

/** Tambah kartu untuk satu pemain (`futsal_card_add`); `memberId` = `team_members.id`. */
export const addCardSchema = z.object({
  matchId: uuidSchema,
  memberId: z.number().int().positive().safe(),
  kind: z.enum(["yellow", "red"]),
});

export const removeCardSchema = z.object({ cardId: z.number().int().positive().safe() });

/** Daftar pemain satu tim untuk pertandingan tertentu (`matchId` menentukan skorsing dan hitungan kuning). */
export const rosterSchema = z.object({ teamId: uuidSchema, matchId: uuidSchema.nullable().optional() });
