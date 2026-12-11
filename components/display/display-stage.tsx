"use client";

import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { bebasNeue, outfit } from "@/components/display/futsal-fonts";
import { ScaledStage } from "@/components/display/scaled-stage";
import { BrandMark } from "@/components/shell/brand-mark";
import { cn } from "@/lib/utils";

/** Kaca gelap berbayang di atas latar (Figma: #00000066 + blur). Dipakai semua panel layar publik. */
export const GLASS = "bg-black/40 backdrop-blur-[80px]";
/** Warna aksen layar publik (Figma "/display/futsal"): hijau lime untuk angka penting dan status naik, merah muda terang untuk status turun. */
export const LIME = "#befe74";
export const DOWN = "#ff8f8f";

/**
 * Latar bersama semua layar (Figma): biru #0011fd, pita pink miring 3°, bentuk arsir "Subtract" (public/futsal/latar.svg, 2074.63×1064.94, tepinya terpotong layar),
 * dan pita hijau mode difference di atasnya. Bentuk arsir bergoyang seperti api (`Flames`), pita bergeser pelan berlawanan arah (CSS di globals.css; mati bila "kurangi gerak" aktif).
 */
export function Backdrop() {
  return (
    <div aria-hidden className="absolute inset-0">
      <Ribbon top={868} color="#cd3196" tilt={{ rotate: "3deg" }} className="futsal-sway-a" />
      <Flames />
      <Ribbon
        top={248}
        color="#befe74"
        tilt={{ rotate: "177deg", scale: "1 -1" }}
        className="futsal-sway-b mix-blend-difference"
      />
    </div>
  );
}

const FLAME_W = 2074.629;
const FLAME_H = 1064.937;
const FLAME_STRIP = 50;
const FLAME_STRIPS = Math.ceil(FLAME_W / FLAME_STRIP);

const FLAME_FEATHER = 24;
const FLAME_MASK = `linear-gradient(to right, transparent, #000 ${FLAME_FEATHER}px, #000 calc(100% - ${FLAME_FEATHER}px), transparent)`;

/**
 * Bentuk arsir "Subtract" yang bergoyang seperti api: dipotong jadi irisan vertikal (pitch 50 px), tiap irisan miring/memanjang/berkedip dari dasarnya dengan fase `--i`
 * yang bergeser (kelas `futsal-flame`), jadi gelombang api merambat ke samping. Tiap irisan melebar 12 px ke kiri dan kanan (tumpang tindih 24 px) dengan tepi memudar (mask) yang saling melengkapi
 * dengan tetangganya: jumlah alfa tetap 1, sehingga tidak ada garis sambungan (celah atau kepadatan ganda) saat irisan bergerak.
 */
function Flames() {
  return (
    <div
      className="absolute"
      style={{ left: -256, top: 115, width: FLAME_STRIPS * FLAME_STRIP, height: FLAME_H }}
    >
      {Array.from({ length: FLAME_STRIPS }, (_, i) => {
        const x = i * FLAME_STRIP - FLAME_FEATHER / 2;
        return (
          <div
            key={i}
            className="futsal-flame absolute top-0 bg-no-repeat"
            style={
              {
                "--i": i,
                left: x,
                width: FLAME_STRIP + FLAME_FEATHER,
                height: FLAME_H,
                backgroundImage: "url(/futsal/latar.svg)",
                backgroundSize: `${FLAME_W}px ${FLAME_H}px`,
                backgroundPosition: `${-x}px 0`,
                maskImage: FLAME_MASK,
                WebkitMaskImage: FLAME_MASK,
              } as CSSProperties
            }
          />
        );
      })}
    </div>
  );
}

function Ribbon({
  top,
  color,
  tilt,
  className,
}: {
  top: number;
  color: string;
  tilt: CSSProperties;
  className: string;
}) {
  return (
    <div
      className={cn("absolute flex items-center justify-center", className)}
      style={{ left: -1088.33, top, width: 4096.528, height: 169.131 }}
    >
      <div
        className="flex-none"
        style={{ ...tilt, width: 4096.088, height: 62.028, backgroundColor: color }}
      />
    </div>
  );
}

const SharedBackdropContext = createContext(false);

/**
 * Panggung semua layar publik (gaya Figma "/display/futsal"): latar biru penuh layar (bukan hanya panggung 16:9, jadi jendela non-16:9 tidak menampakkan pinggiran putih),
 * pita, api, dan font Outfit/Bebas Neue di atas panggung 1920×1080 yang diskalakan. Di dalam `SharedBackdrop` (layar bergilir) latarnya sudah dipasang satu kali
 * di bawah semua layar, jadi panggung ini hanya memuat isi (tanpa menggandakan 42 irisan api per layar).
 */
export function DisplayStage({ children }: { children: ReactNode }) {
  const shared = useContext(SharedBackdropContext);
  const inner = (
    <div
      className={cn(
        outfit.variable,
        bebasNeue.variable,
        "relative h-full w-full font-[family-name:var(--font-outfit)] text-white",
      )}
    >
      {shared ? null : <Backdrop />}
      {children}
    </div>
  );
  if (shared) return <ScaledStage transparent>{inner}</ScaledStage>;
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0011fd]">
      <ScaledStage transparent>{inner}</ScaledStage>
    </div>
  );
}

/** Pasang latar satu kali untuk beberapa layar bertumpuk (`DisplayRotator`): layar di dalamnya memakai `DisplayStage` tanpa latar sendiri. */
export function SharedBackdrop({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0011fd]">
      <ScaledStage transparent>
        <div className="relative h-full w-full">
          <Backdrop />
        </div>
      </ScaledStage>
      <SharedBackdropContext value={true}>{children}</SharedBackdropContext>
    </div>
  );
}

/** Judul besar Bebas Neue di atas layar (rata tengah, bayangan lembut). */
export function BigTitle({ children, size, top }: { children: string; size: number; top: number }) {
  return (
    <h1
      className="absolute left-0 w-full text-center font-[family-name:var(--font-bebas)] leading-[1.2] font-normal"
      style={{ top, fontSize: size, textShadow: "0 4px 4px #00000040" }}
    >
      {children}
    </h1>
  );
}

/** Lambang acara di kapsul putih kiri atas (logo berwarna biru tidak terbaca langsung di atas latar biru). */
export function LogoPill() {
  return (
    <div
      className="absolute flex items-center gap-[10px] rounded-full bg-white py-2 pr-5 pl-3 text-[#0b1437]"
      style={{ left: 40, top: 36 }}
    >
      <BrandMark className="h-8" />
      <span className="text-[22px] font-bold">CLASSMEET MARKET</span>
    </div>
  );
}
