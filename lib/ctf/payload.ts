import type { SaveChallengeInput } from "@/lib/schemas/ctf";

/**
 * Bentuk JSON yang diterima `admin_ctf_save_challenge` (dan tiap elemen `admin_ctf_import_challenges`), dari masukan yang sudah
 * divalidasi. Dipakai bersama oleh simpan satu challenge dan impor CSV supaya keduanya mengirim bentuk yang sama.
 */
export function challengePayload(v: SaveChallengeInput) {
  return {
    ...(v.id ? { id: v.id } : {}),
    title: v.title,
    category: v.category,
    difficulty: v.difficulty,
    points: v.points,
    description: v.description,
    instructions: v.instructions,
    kind: v.kind,
    config: v.kind === "choice" ? { options: v.options } : {},
    attachments: v.attachments,
    phase_id: v.phaseId,
    position: v.position,
    unlock_mode: v.unlockMode,
    flags: v.flags,
    hints: v.hints,
    ...(v.requires ? { requires: v.requires } : {}),
    ...(v.kind === "terminal" && v.terminal
      ? {
          terminal: {
            intro: v.terminal.intro,
            start_dir: v.terminal.startDir,
            user: v.terminal.user,
            host: v.terminal.host,
            allowed: v.terminal.allowed,
            files: v.terminal.files.map((f) => ({ path: f.path, is_dir: f.isDir, content: f.content })),
            scripts: v.terminal.scripts,
          },
        }
      : {}),
    ...(v.reason ? { reason: v.reason } : {}),
  };
}

/** Baris impor CSV: payload builder + judul prasyarat (diselesaikan `admin_ctf_import_challenges` pada tahap kedua). */
export function importPayload(v: SaveChallengeInput & { requiresTitles?: string[] }) {
  return { ...challengePayload(v), requires_titles: v.requiresTitles ?? [] };
}
