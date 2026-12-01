/**
 * Definisi pose maskot (data murni, tanpa React supaya bisa dites). Tiap sendi punya satu atau lebih "jalur" (track) berulang:
 * `values` = nilai kunci, `times` (opsional, 0..1) = posisi tiap nilai pada satu siklus, `duration` = lama satu siklus (detik),
 * `repeatDelay` = jeda sebelum siklus berikutnya. Nilai pertama = pose dasar (dipakai langsung saat `prefers-reduced-motion`).
 *
 * Satuan: `rotate` derajat (searah jarum jam = positif), `y` persen tinggi kanvas (negatif = naik), `scaleY` skala.
 * Arah rotasi: lengan KIRI (sisi kiri layar) menjulur ke kiri dari bahu, jadi putaran POSITIF mengangkatnya; lengan KANAN menjulur
 * ke kanan, jadi putaran NEGATIF mengangkatnya. Siku memakai arah yang sama dengan bahunya (positif = ke atas untuk kiri).
 */
export type MascotPose = "wave" | "present" | "rest" | "celebrate";
export const MASCOT_POSES: readonly MascotPose[] = ["wave", "present", "rest", "celebrate"];

export type Joint = "root" | "cloak" | "head" | "lShoulder" | "lElbow" | "rShoulder" | "rElbow";
export type Prop = "rotate" | "y" | "scaleY";

export type Track = {
  prop: Prop;
  values: number[];
  duration: number;
  times?: number[];
  repeatDelay?: number;
};

/** Batas sudut (derajat) supaya sambungan tidak pernah terlepas dan gerak tetap anatomis. */
export const LIMITS: Record<Exclude<Joint, "root">, [number, number]> = {
  head: [-8, 8],
  cloak: [-4, 4],
  lShoulder: [-12, 64],
  lElbow: [-24, 24],
  rShoulder: [-64, 16],
  rElbow: [-24, 24],
};

/** Satu siklus napas/goyang badan; `period` = lama napas (detik), `lift` = seberapa naik (persen kanvas). */
const breath = (period: number, lift: number, sway = 0.4): Track[] => [
  { prop: "y", values: [0, -lift, 0], duration: period },
  { prop: "scaleY", values: [1, 1 + lift / 100, 1], duration: period },
  { prop: "rotate", values: [-sway, sway, -sway], duration: period * 2 },
];

const sway = (deg: number, duration: number): Track[] => [
  { prop: "rotate", values: [-deg, deg, -deg], duration },
];
const hold = (a: number, b: number, duration: number): Track[] => [
  { prop: "rotate", values: [a, b, a], duration },
];

export const POSE_TRACKS: Record<MascotPose, Partial<Record<Joint, Track[]>>> = {
  // Game belum dimulai: napas 3,5 dtk, kepala miring-angguk, tangan kiri melambai 3 kali lalu jeda.
  wave: {
    root: breath(3.5, 0.6),
    cloak: sway(1.6, 4),
    head: [
      { prop: "rotate", values: [-3, 4, -3], duration: 5 },
      { prop: "y", values: [0, 0.35, 0], duration: 1.9 },
    ],
    lShoulder: hold(36, 40, 3.5),
    lElbow: [
      {
        prop: "rotate",
        values: [0, 20, -12, 19, -12, 17, 0, 0],
        times: [0, 0.09, 0.19, 0.29, 0.39, 0.49, 0.58, 1],
        duration: 4.8,
      },
    ],
    rShoulder: hold(8, 11, 3.8),
    rElbow: hold(4, 9, 3.8),
  },
  // Game berjalan: napas 3 dtk, kepala menoleh halus ke papan, tangan kanan terangkat mempresentasikan.
  present: {
    root: breath(3, 0.85, 0.5),
    cloak: sway(2, 3.4),
    head: [
      { prop: "rotate", values: [0, -4, -4, 2, 0], times: [0, 0.3, 0.5, 0.8, 1], duration: 7 },
      { prop: "y", values: [0, 0.4, 0], duration: 3 },
    ],
    lShoulder: hold(4, 6, 3),
    lElbow: hold(2, 5, 3),
    rShoulder: hold(-24, -28, 3),
    rElbow: [
      { prop: "rotate", values: [-10, -18, -10, -16, -10], times: [0, 0.25, 0.5, 0.75, 1], duration: 5 },
    ],
  },
  // Dijeda: napas pelan 4,5 dtk, kepala miring santai, lengan turun rileks.
  rest: {
    root: breath(4.5, 0.45, 0.3),
    cloak: sway(1.1, 6),
    head: [{ prop: "rotate", values: [5, 6.5, 5], duration: 4.5 }],
    lShoulder: hold(-8, -6, 4.5),
    lElbow: hold(-4, -2, 4.5),
    rShoulder: hold(10, 12, 4.5),
    rElbow: hold(6, 8, 4.5),
  },
  // Selesai: pantulan ceria, kedua lengan terangkat, kepala bergoyang.
  celebrate: {
    root: [
      { prop: "y", values: [0, -3.2, 0], duration: 0.8 },
      { prop: "scaleY", values: [1, 1.018, 1], duration: 0.8 },
      { prop: "rotate", values: [-1.2, 1.2, -1.2], duration: 1.6 },
    ],
    cloak: sway(3, 0.8),
    head: [{ prop: "rotate", values: [-6, 6, -6], duration: 0.8 }],
    lShoulder: hold(50, 58, 0.8),
    lElbow: [{ prop: "rotate", values: [10, -14, 10], duration: 0.8 }],
    rShoulder: hold(-50, -58, 0.8),
    rElbow: [{ prop: "rotate", values: [-10, 14, -10], duration: 0.8 }],
  },
};

/** Pose maskot menurut status game (halaman /display). */
export function poseForGameState(state: "setup" | "open" | "paused" | "finished"): MascotPose {
  return state === "setup"
    ? "wave"
    : state === "open"
      ? "present"
      : state === "paused"
        ? "rest"
        : "celebrate";
}

/** Status game yang dipaksakan oleh `?mascot=` (pratinjau tanpa mengubah database); null bila bukan nama pose. */
export function parseMascotParam(raw: string | string[] | undefined): MascotPose | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return MASCOT_POSES.find((p) => p === v) ?? null;
}

/** Nilai CSS untuk Motion: `y` dalam persen tinggi sendiri, lainnya angka. */
export function cssValue(prop: Prop, n: number): number | string {
  return prop === "y" ? `${n}%` : n;
}

/** Kalimat balon ucapan di layar "Game belum di mulai": bergantian tiap kali balon muncul (melambai = menyapa). */
export const SETUP_BUBBLES: readonly string[] = [
  "Sebentar lagi mulai!",
  "Siap-siap, ya!",
  "Halo, semua tim!",
];

/** Balon singkat di maskot pojok saat pose berganti (tampil sebentar, lalu hilang supaya tidak menutupi isi layar). */
export const POSE_BUBBLE: Record<Exclude<MascotPose, "wave">, string> = {
  present: "Game dimulai! Semangat!",
  rest: "Istirahat sebentar ya.",
  celebrate: "Game selesai. Terima kasih!",
};
