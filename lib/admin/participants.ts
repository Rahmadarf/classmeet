import { nameKey } from "@/lib/admin/members";

/** Fungsi murni untuk halaman Peserta (/admin/participants): menyaring daftar peserta lintas tim di klien. */

export type RoleFilter = "all" | "captain" | "member";

export type ParticipantFilter = {
  /** Cari di nama, kelas, dan nama tim; tanpa membedakan huruf besar kecil dan spasi ganda. */
  query: string;
  role: RoleFilter;
  /** `all` atau id tim. */
  teamId: string;
};

export const NO_FILTER: ParticipantFilter = { query: "", role: "all", teamId: "all" };

type Filterable = { name: string; className: string | null; captain: boolean; teamId: string; teamName: string };

export function filterParticipants<T extends Filterable>(rows: T[], f: ParticipantFilter): T[] {
  const q = nameKey(f.query);
  return rows.filter((r) => {
    if (f.teamId !== "all" && r.teamId !== f.teamId) return false;
    if (f.role === "captain" && !r.captain) return false;
    if (f.role === "member" && r.captain) return false;
    if (q === "") return true;
    return [r.name, r.className ?? "", r.teamName].some((s) => nameKey(s).includes(q));
  });
}

export const isFiltered = (f: ParticipantFilter) => f.query.trim() !== "" || f.role !== "all" || f.teamId !== "all";
