/**
 * Membangun aset maskot beranimasi dari 7 PNG per-layer (hasil export, kanvas persegi yang sama).
 *   npx tsx scripts/build-mascot.mts "/Users/Kumar/Downloads/body parts"
 *
 * Yang dilakukan:
 *   1. Membersihkan artefak garis hijau di ujung atas `back cloak.png` (piksel hijau murni di luar warna jubah).
 *   2. Memotong SEMUA layer dengan kotak yang sama (gabungan bounding box piksel tidak transparan + sedikit bantalan) dan
 *      mengecilkannya dengan faktor yang sama, jadi koordinat relatif antar-layer 100% identik, lalu menyimpannya sebagai
 *      WebP transparan di `public/mascot/`.
 *   3. Mengukur titik sendi dari piksel asli (pusat area tumpang-tindih dua layer yang bersambung) dan menulisnya sebagai
 *      persen kanvas ke `components/display/mascot-rig-data.ts` (dipakai `transform-origin` di `MascotRig`).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const SRC = process.argv[2] ?? "/Users/Kumar/Downloads/body parts";
const OUT = path.resolve("public/mascot");
const DATA = path.resolve("components/display/mascot-rig-data.ts");
const SCALE = 0.5; // 2048 px sumber -> separuhnya (cukup tajam untuk layar 1920x1080 meski maskot ~1000 px tinggi)
const PAD = 24;
const ALPHA_MIN = 16;

const LAYERS = [
  ["back cloak", "back-cloak"],
  ["body", "body"],
  ["ndas", "ndas"],
  ["bahu kiri", "bahu-kiri"],
  ["lengan kiri", "lengan-kiri"],
  ["bahu kanan", "bahu-kanan"],
  ["lengan kanan", "lengan-kanan"],
] as const;
type Name = (typeof LAYERS)[number][1];

type Raw = { data: Buffer; w: number; h: number };

async function load(file: string): Promise<Raw> {
  const { data, info } = await sharp(path.join(SRC, `${file}.png`))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

/** Hapus garis hijau di cloak: piksel jelas hijau (neon) plus pinggir antialias dalam radius 4 px. */
function cleanGreen(img: Raw): number {
  const { data, w, h } = img;
  const greenness = (i: number) => data[i + 1] - Math.max(data[i], data[i + 2]);
  const seeds: number[] = [];
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (data[i + 3] > ALPHA_MIN && greenness(i) > 50) seeds.push(p);
  }
  let removed = 0;
  const R = 4;
  for (const p of seeds) {
    const x0 = p % w;
    const y0 = (p - x0) / w;
    for (let y = Math.max(0, y0 - R); y <= Math.min(h - 1, y0 + R); y++) {
      for (let x = Math.max(0, x0 - R); x <= Math.min(w - 1, x0 + R); x++) {
        const i = (y * w + x) * 4;
        if (data[i + 3] > 0 && greenness(i) > 12) {
          data[i + 3] = 0;
          removed++;
        }
      }
    }
  }
  return removed;
}

function bbox(img: Raw) {
  let minx = img.w,
    miny = img.h,
    maxx = -1,
    maxy = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.data[(y * img.w + x) * 4 + 3] > ALPHA_MIN) {
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
      }
    }
  }
  return { minx, miny, maxx, maxy };
}

/** Pusat (centroid) piksel yang tidak transparan di KEDUA layer (area sambungan). */
function junction(a: Raw, b: Raw, minAlpha = 64) {
  let sx = 0,
    sy = 0,
    n = 0;
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      const i = (y * a.w + x) * 4 + 3;
      if (a.data[i] > minAlpha && b.data[i] > minAlpha) {
        sx += x;
        sy += y;
        n++;
      }
    }
  }
  return n === 0 ? null : { x: sx / n, y: sy / n, n };
}

const layers = {} as Record<Name, Raw>;
for (const [file, name] of LAYERS) layers[name] = await load(file);

const removed = cleanGreen(layers["back-cloak"]);
console.log(`artefak hijau di back-cloak: ${removed} piksel dibersihkan`);

// Kotak potong bersama
let U = { minx: 1e9, miny: 1e9, maxx: -1, maxy: -1 };
for (const name of Object.keys(layers) as Name[]) {
  const b = bbox(layers[name]);
  U = {
    minx: Math.min(U.minx, b.minx),
    miny: Math.min(U.miny, b.miny),
    maxx: Math.max(U.maxx, b.maxx),
    maxy: Math.max(U.maxy, b.maxy),
  };
}
const srcW = layers.body.w;
const srcH = layers.body.h;
const left = Math.max(0, U.minx - PAD);
const top = Math.max(0, U.miny - PAD);
const cropW = Math.min(srcW, U.maxx + PAD + 1) - left;
const cropH = Math.min(srcH, U.maxy + PAD + 1) - top;
const outW = Math.round(cropW * SCALE);
const outH = Math.round(cropH * SCALE);
console.log(`kotak potong bersama: x=${left} y=${top} ${cropW}x${cropH} -> ${outW}x${outH}`);

await mkdir(OUT, { recursive: true });
let total = 0;
for (const [, name] of LAYERS) {
  const l = layers[name];
  const buf = await sharp(l.data, { raw: { width: l.w, height: l.h, channels: 4 } })
    .extract({ left, top, width: cropW, height: cropH })
    .resize({ width: outW, height: outH, kernel: "lanczos3" })
    .webp({ quality: 90, alphaQuality: 100, effort: 6, smartSubsample: false })
    .toBuffer();
  await writeFile(path.join(OUT, `${name}.webp`), buf);
  total += buf.length;
  console.log(`${name}.webp  ${Math.round(buf.length / 1024)} KB`);
}
console.log(`total ${Math.round(total / 1024)} KB`);

// Titik sendi dalam persen kanvas hasil potong
const pct = (p: { x: number; y: number } | null) =>
  p ? { x: +(((p.x - left) / cropW) * 100).toFixed(2), y: +(((p.y - top) / cropH) * 100).toFixed(2) } : null;
const joints = {
  leftShoulder: junction(layers["bahu-kiri"], layers.body),
  leftElbow: junction(layers["bahu-kiri"], layers["lengan-kiri"]),
  rightShoulder: junction(layers["bahu-kanan"], layers.body),
  rightElbow: junction(layers["bahu-kanan"], layers["lengan-kanan"]),
  neck: junction(layers.ndas, layers.body),
};
console.log("sendi (px sumber -> % kanvas):");
const measured: Record<string, { x: number; y: number }> = {};
for (const [k, v] of Object.entries(joints)) {
  const p = pct(v);
  console.log(
    `  ${k}: ${v ? `${v.x.toFixed(0)},${v.y.toFixed(0)} (${v.n} px)` : "tidak ada tumpang-tindih"} -> ${p ? `${p.x}%, ${p.y}%` : "-"}`,
  );
  if (p) measured[k] = p;
}
// Ujung atas jubah belakang (poros goyangnya): titik teratas piksel jubah
const cl = bbox(layers["back-cloak"]);
measured.cloakTop = pct({ x: (cl.minx + cl.maxx) / 2 + 20, y: cl.miny + 10 })!;

const src = `// DIHASILKAN oleh scripts/build-mascot.mts; jangan diedit tangan (ubah penyesuaian di mascot-rig.tsx).
// Kanvas ${outW}x${outH} px (potongan bersama ${cropW}x${cropH} px dari sumber ${srcW}x${srcH}); titik sendi diukur dari piksel asli
// (pusat area tumpang-tindih dua layer yang bersambung) dan dinyatakan dalam persen kanvas.
export const MASCOT_CANVAS = { width: ${outW}, height: ${outH} } as const;
export const MASCOT_PIVOTS = ${JSON.stringify(measured, null, 2)} as const;
`;
await writeFile(DATA, src);
console.log(`ditulis ${path.relative(process.cwd(), DATA)}`);
