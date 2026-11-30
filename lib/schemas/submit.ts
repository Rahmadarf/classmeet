import { z } from "zod";
import {
  CONTEST_KEYS,
  INVALID_DESCRIPTION_MESSAGE,
  INVALID_LINK_MESSAGE,
  INVALID_TITLE_MESSAGE,
  isValidDescription,
  isValidLinks,
  isValidTitle,
  normalizeLinks,
  tidyDescription,
  tidyTitle,
} from "@/lib/submit/view";

export const contestSchema = z.enum(CONTEST_KEYS);

/** Masukan `team_submit`. Aturan akhir (lomba buka, role tim, link tidak kosong dan maks 2000 karakter, panjang judul/deskripsi) ditegakkan database. */
export const submitSchema = z.object({
  contest: contestSchema,
  title: z.string().transform(tidyTitle).refine(isValidTitle, { message: INVALID_TITLE_MESSAGE }),
  description: z
    .string()
    .transform(tidyDescription)
    .refine(isValidDescription, { message: INVALID_DESCRIPTION_MESSAGE }),
  url: z.string().transform(normalizeLinks).refine(isValidLinks, { message: INVALID_LINK_MESSAGE }),
});
export type SubmitInput = z.infer<typeof submitSchema>;

/** Masukan `admin_set_submissions_open`: satu tombol untuk semua lomba. */
export const setSubmissionsOpenSchema = z.object({ open: z.boolean() });

/** Masukan `admin_set_submission_open`. */
export const setSubmissionOpenSchema = z.object({ contest: contestSchema, open: z.boolean() });
