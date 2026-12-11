"use client";

import { useReducedMotion } from "motion/react";
import { DisplayStage, GLASS, LogoPill } from "@/components/display/display-stage";
import { CyclingBubble } from "@/components/display/mascot-bubble";
import { MascotRig } from "@/components/display/mascot-rig";
import { SETUP_BUBBLES } from "@/lib/display/mascot-poses";

/**
 * Layar "Game belum di mulai" bersama maskot yang melambai. Dipakai sebagai penutup semua layar trading (`DisplayGate`) dan sebagai
 * salah satu layar yang bergilir di `/display` selama game `setup` (supaya futsal dan CTF tetap ikut tampil).
 */
export function SetupCover() {
  const reduced = useReducedMotion() ?? false;
  return (
    <DisplayStage>
      <LogoPill />
      {/* Kiri: judul, satu kalimat penjelas, lalu penanda menunggu. */}
      <div className="absolute flex flex-col gap-[40px]" style={{ left: 80, top: 250, width: 1000 }}>
        <p className="font-[family-name:var(--font-bebas)] text-[230px] leading-[1.02] text-balance">
          Game belum di mulai
        </p>
        <p className="max-w-[900px] text-[44px] leading-[1.35] font-medium text-pretty opacity-90">
          Tim, bersiaplah. Layar ini berganti sendiri begitu game dimulai.
        </p>
        <div className="flex items-center gap-[28px]">
          <span
            aria-hidden
            className="size-[56px] animate-spin rounded-full border-[7px] border-white/30 border-t-[#befe74] motion-reduce:animate-none"
          />
          <p className="text-[52px] font-medium">Menunggu panitia memulai</p>
        </div>
      </div>
      {/* Kanan: panel kaca dengan maskot; kepala maskot sedikit keluar dari tepi atas. */}
      <div className="absolute" style={{ left: 1120, top: 220, width: 760, height: 800 }}>
        <div aria-hidden className={`absolute inset-0 rounded-[56px] ${GLASS}`} />
        {/* Balon di belakang maskot (kiri kepala), dua baris supaya sempit dan tidak menutupi wajah. */}
        <CyclingBubble
          phrases={SETUP_BUBBLES}
          reduced={reduced}
          tail="right"
          className="top-[92px] left-[8px] max-w-[300px] text-center whitespace-normal"
          textClassName="text-[40px]"
        />
        <MascotRig pose="wave" className="absolute bottom-[10px] left-[62%] h-[900px] -translate-x-1/2" />
      </div>
    </DisplayStage>
  );
}
