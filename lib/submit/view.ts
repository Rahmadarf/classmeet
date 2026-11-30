/** Lomba hari pertama yang menerima kiriman karya berupa link (scripts/sql/submissions.sql). */
export const CONTEST_KEYS = ["scratch", "website"] as const;
export type ContestKey = (typeof CONTEST_KEYS)[number];

export type ContestInfo = {
  key: ContestKey;
  /** Nama pendek untuk menu dan tabel. */
  label: string;
  /** Judul halaman. */
  title: string;
  subtitle: string;
};

export const CONTESTS: Record<ContestKey, ContestInfo> = {
  scratch: {
    key: "scratch",
    label: "Scratch",
    title: "Submit Lomba Scratch",
    subtitle:
      "Kumpulkan judul, deskripsi, dan link (boleh lebih dari satu) dari game yang kalian buat dari nol.",
  },
  website: {
    key: "website",
    label: "Website",
    title: "Submit Lomba Website",
    subtitle: "Kumpulkan judul, deskripsi, dan link (boleh lebih dari satu) dari website yang kalian buat.",
  },
};

export function isContestKey(value: unknown): value is ContestKey {
  return typeof value === "string" && (CONTEST_KEYS as readonly string[]).includes(value);
}

/** Batas panjang teks link (seluruh baris) yang sama dengan `team_submit` di database. */
export const MAX_LINK_LENGTH = 2000;

/** Batas yang sama dengan `team_submit` di database (27 Nov: judul dan deskripsi proyek). */
export const TITLE_MIN = 2;
export const TITLE_MAX = 100;
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 1000;

export const INVALID_TITLE_MESSAGE = `Judul ${TITLE_MIN}–${TITLE_MAX} huruf.`;
export const INVALID_DESCRIPTION_MESSAGE = `Deskripsi ${DESCRIPTION_MIN}–${DESCRIPTION_MAX} huruf.`;

/** Judul satu baris: rangkaian spasi (termasuk baris baru) jadi satu spasi, ujung dipangkas. Sama dengan database. */
export function tidyTitle(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Deskripsi boleh beberapa baris: CRLF jadi LF, ujung dipangkas. Sama dengan database. */
export function tidyDescription(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").trim();
}

export const isValidTitle = (raw: string) => {
  const n = tidyTitle(raw).length;
  return n >= TITLE_MIN && n <= TITLE_MAX;
};
export const isValidDescription = (raw: string) => {
  const n = tidyDescription(raw).length;
  return n >= DESCRIPTION_MIN && n <= DESCRIPTION_MAX;
};

/**
 * Link karya: SATU ATAU LEBIH link, satu per baris, TANPA validasi bentuk (30 Nov; tim boleh mengirim beberapa link sekaligus dan
 * tidak harus Google AI Studio). Dirapikan seperti di database: CRLF jadi LF, spasi/tab di ujung tiap baris dipangkas, baris kosong dibuang.
 */
export function normalizeLinks(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/^[ \t]+|[ \t]+$/g, ""))
    .filter((l) => l !== "")
    .join("\n");
}

/** Sah bila tidak kosong dan tidak melebihi batas (aturan yang sama dengan database). */
export function isValidLinks(raw: string): boolean {
  const n = normalizeLinks(raw).length;
  return n >= 1 && n <= MAX_LINK_LENGTH;
}

export const INVALID_LINK_MESSAGE = `Isi minimal satu link (maksimal ${MAX_LINK_LENGTH} karakter).`;

/** Satu baris link untuk ditampilkan: `href` hanya bila berupa http(s) yang sah, sisanya teks biasa (tidak pernah jadi tautan). */
export type LinkLine = { text: string; href: string | null };

export function linkLines(raw: string | null | undefined): LinkLine[] {
  if (!raw) return [];
  return normalizeLinks(raw)
    .split("\n")
    .map((text) => {
      if (!/^https?:\/\//i.test(text) || /\s/.test(text)) return { text, href: null };
      try {
        const u = new URL(text);
        return u.protocol === "http:" || u.protocol === "https:"
          ? { text, href: u.href }
          : { text, href: null };
      } catch {
        return { text, href: null };
      }
    });
}

/** Satu kiriman, bentuk yang dipakai UI (waktu tetap ISO, diformat di komponen). */
export type SubmissionView = {
  /** null = kiriman lama (sebelum judul dan deskripsi ada): tim diminta melengkapinya. */
  title: string | null;
  description: string | null;
  url: string;
  submitCount: number;
  firstSubmittedAt: string;
  updatedAt: string;
};

/** Hasil pemuatan halaman submit satu lomba. */
export type SubmitPageData = {
  isOpen: boolean;
  submission: SubmissionView | null;
};
