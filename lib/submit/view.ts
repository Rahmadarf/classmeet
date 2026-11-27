/** Lomba hari pertama yang menerima kiriman link (scripts/sql/submissions.sql). */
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
    subtitle: "Kumpulkan link Google AI Studio dari game yang kalian buat dari nol.",
  },
  website: {
    key: "website",
    label: "Website",
    title: "Submit Lomba Website",
    subtitle: "Kumpulkan link Google AI Studio dari website yang kalian buat.",
  },
};

export function isContestKey(value: unknown): value is ContestKey {
  return typeof value === "string" && (CONTEST_KEYS as readonly string[]).includes(value);
}

/** Batas panjang yang sama dengan `team_submit` di database. */
export const MAX_LINK_LENGTH = 500;

/** Host Google AI Studio yang diterima: halaman utama dan tautan pendek. Sama dengan regex di `team_submit`. */
export const AI_STUDIO_HOSTS = ["aistudio.google.com", "ai.studio"] as const;

/** Pangkas spasi di ujung (hasil tempel dari chat sering membawa spasi atau baris baru). */
export function normalizeLink(raw: string): string {
  return raw.trim();
}

/**
 * Link sah: https, host tepat `aistudio.google.com` atau `ai.studio`, tanpa userinfo dan port, tanpa spasi,
 * maksimal 500 karakter. Aturan ini juga ditegakkan database; di sini hanya agar tim langsung tahu salahnya.
 */
export function isAiStudioLink(raw: string): boolean {
  const link = normalizeLink(raw);
  if (link.length === 0 || link.length > MAX_LINK_LENGTH || /\s/.test(link)) return false;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    (AI_STUDIO_HOSTS as readonly string[]).includes(url.hostname) &&
    url.username === "" &&
    url.password === "" &&
    url.port === ""
  );
}

export const INVALID_LINK_MESSAGE =
  "Link harus diawali https:// dan berasal dari Google AI Studio (aistudio.google.com atau ai.studio).";

/** Satu kiriman, bentuk yang dipakai UI (waktu tetap ISO, diformat di komponen). */
export type SubmissionView = {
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
