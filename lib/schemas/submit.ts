import { z } from "zod";
import { INVALID_LINK_MESSAGE, CONTEST_KEYS, isAiStudioLink, normalizeLink } from "@/lib/submit/view";

export const contestSchema = z.enum(CONTEST_KEYS);

/** Masukan `team_submit`. Aturan akhir (lomba buka, role tim, bentuk link) ditegakkan database. */
export const submitLinkSchema = z.object({
  contest: contestSchema,
  url: z.string().transform(normalizeLink).refine(isAiStudioLink, { message: INVALID_LINK_MESSAGE }),
});
export type SubmitLinkInput = z.infer<typeof submitLinkSchema>;

/** Masukan `admin_set_submission_open`. */
export const setSubmissionOpenSchema = z.object({ contest: contestSchema, open: z.boolean() });
