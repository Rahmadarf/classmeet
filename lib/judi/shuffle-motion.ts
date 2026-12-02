/**
 * Gerak kartu pada layar `/display/remember-card` (murni, tanpa React): kunci-kunci (keyframe) per kartu untuk dua animasi.
 *   burst : kocokan SATU kali tepat sesudah penjaga menekan Acak (kartu terkumpul di tengah, bergetar, kembali).
 *   loop  : animasi menunggu yang berulang selama belum ada tim: kartu menumpuk, terbelah dua tumpukan, saling menyisip
 *           (riffle), dipotong, menyatu, lalu menyebar kembali ke grid.
 * `dx`/`dy` = selisih posisi kartu ke titik tengah tumpukan (px); semua larik sama panjang dan dimulai/berakhir di 0 (posisi grid).
 */
export type Keyframes = { x: number[]; y: number[]; rotate: number[]; times: number[] };

/** Selang kecil per kartu supaya gerakan bergelombang, bukan serentak. */
export function waveDelay(i: number, step = 0.015): number {
  return (i % 13) * step;
}

/** Getar deterministik per kartu, -5..5. */
export function jitterOf(i: number): number {
  return ((i * 37) % 11) - 5;
}

export function burstKeyframes(i: number, dx: number, dy: number): Keyframes {
  const j = jitterOf(i);
  return {
    x: [0, dx, dx + j * 3, dx - j * 3, dx + j, dx, 0],
    y: [0, dy, dy - j * 2, dy + j * 2, dy - j, dy, 0],
    rotate: [0, j, -j, j / 2, -j / 2, 0, 0],
    times: [0, 0.3, 0.45, 0.6, 0.75, 0.82, 1],
  };
}

/** Lebar tiap tumpukan (px) saat dua tumpukan terbelah. */
export const PILE_OFFSET = 190;
/** Lama satu putaran animasi menunggu (detik), termasuk jeda diam di grid. */
export const LOOP_SECONDS = 8;

export function loopKeyframes(i: number, dx: number, dy: number): Keyframes {
  const j = jitterOf(i);
  const left = i < 26; // separuh pertama = tumpukan kiri
  const side = left ? -1 : 1;
  const k = left ? i : i - 26; // urutan di tumpukannya, untuk menyisip selang-seling
  const lift = (k - 13) * 0.9; // tumpukan sedikit bertingkat
  const zig = (i % 2 === 0 ? -1 : 1) * 16; // posisi saat menyisip
  return {
    //        diam  kumpul        belah               sisip                potong               menyatu   sebar    diam
    x: [0, dx, dx + side * PILE_OFFSET, dx + zig, dx - side * PILE_OFFSET * 0.6, dx + j, dx * 0.2, 0],
    y: [0, dy, dy + lift, dy + k * 1.1 - 14, dy - lift, dy, dy * 0.2, 0],
    rotate: [0, j, side * 4 + j / 2, zig / 4, -side * 3 + j / 2, j / 2, 0, 0],
    times: [0, 0.14, 0.3, 0.44, 0.58, 0.7, 0.86, 1],
  };
}
