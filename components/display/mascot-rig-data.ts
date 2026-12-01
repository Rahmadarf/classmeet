// DIHASILKAN oleh scripts/build-mascot.mts; jangan diedit tangan (ubah penyesuaian di mascot-rig.tsx).
// Kanvas 639x1024 px (potongan bersama 1277x2048 px dari sumber 2048x2048); titik sendi diukur dari piksel asli
// (pusat area tumpang-tindih dua layer yang bersambung) dan dinyatakan dalam persen kanvas.
export const MASCOT_CANVAS = { width: 639, height: 1024 } as const;
export const MASCOT_PIVOTS = {
  leftShoulder: {
    x: 38.79,
    y: 39.49,
  },
  leftElbow: {
    x: 22.07,
    y: 40.13,
  },
  rightShoulder: {
    x: 60.63,
    y: 39.01,
  },
  rightElbow: {
    x: 75.66,
    y: 40.55,
  },
  neck: {
    x: 48.43,
    y: 33.55,
  },
  cloakTop: {
    x: 66.01,
    y: 36.33,
  },
} as const;
