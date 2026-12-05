"use client";

import { useQuery } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import { BrandMark } from "@/components/shell/brand-mark";
import { useMemo, type ReactNode } from "react";
import { CyclingBubble, TransientBubble } from "@/components/display/mascot-bubble";
import { MascotRig } from "@/components/display/mascot-rig";
import { POSE_BUBBLE, poseForGameState, SETUP_BUBBLES, type MascotPose } from "@/lib/display/mascot-poses";
import { ScaledStage } from "@/components/display/scaled-stage";
import type { Game } from "@/lib/market/data";
import { pollOptions } from "@/lib/query/options";
import { gameQuery } from "@/lib/query/queries";
import { QueryProvider } from "@/lib/query/provider";
import { createClient } from "@/lib/supabase/client";

/** Status game dicek tiap 5 detik; saat `setup` semua layar publik tertutup tulisan "Game belum di mulai". */
const POLL_MS = 5_000;

/** Status game yang ditiru `?mascot=<pose>` (pratinjau tanpa mengubah database). */
const STATE_OF_POSE: Record<MascotPose, Game["state"]> = {
  wave: "setup",
  present: "open",
  rest: "paused",
  celebrate: "finished",
};

/**
 * Pembungkus semua layar publik (peringkat, pasar, berita, pos, dan layar bergilir). Selama status game `setup`
 * (sebelum dimulai atau sesudah reset) isi layar ditutup satu tulisan besar bersama maskot yang melambai; layar di bawahnya
 * tetap terpasang sehingga langsung tampil begitu game dimulai. Sesudah itu maskot versi ringkas ada di pojok kanan bawah
 * (open = presentasi, paused = istirahat, finished = selebrasi). `initialState` dari server supaya tidak ada kedipan.
 * `previewPose` (dari `?mascot=`) memaksa pose dan status tampilan untuk uji, tanpa menyentuh database.
 */
export function DisplayGate({
  initialState,
  previewPose = null,
  skipSetupCover = false,
  children,
}: {
  initialState: Game["state"] | null;
  previewPose?: MascotPose | null;
  /** Layar lomba yang tidak bergantung pada game trading (futsal): tidak ditutup cover "Game belum dimulai". */
  skipSetupCover?: boolean;
  children: ReactNode;
}) {
  // Penyedia cache untuk semua layar publik di bawahnya (peringkat, pasar, berita, pos, futsal).
  return (
    <QueryProvider>
      <GateInner initialState={initialState} previewPose={previewPose} skipSetupCover={skipSetupCover}>
        {children}
      </GateInner>
    </QueryProvider>
  );
}

function GateInner({
  initialState,
  previewPose,
  skipSetupCover,
  children,
}: {
  initialState: Game["state"] | null;
  previewPose: MascotPose | null;
  skipSetupCover: boolean;
  children: ReactNode;
}) {
  const supabase = useMemo(() => createClient(), []);
  // Data awal hanya berupa status (bukan seluruh `Game`), jadi dipakai sebagai cadangan sampai pengambilan pertama.
  const q = useQuery({ ...gameQuery(supabase), ...pollOptions(POLL_MS), select: (g) => g.state });
  const gameState = previewPose ? STATE_OF_POSE[previewPose] : (q.data ?? initialState);
  // Layar lomba (futsal) tidak ditutup cover setup dan tidak menampilkan maskot game: state dianggap tidak ada.
  const state = skipSetupCover && previewPose === null ? null : gameState;
  const pose = previewPose ?? (state ? poseForGameState(state) : null);
  const reduced = useReducedMotion() ?? false;

  return (
    <>
      {children}
      {state === "setup" ? (
        <div role="status" className="bg-page fixed inset-0 z-50" aria-label="Game belum dimulai">
          <ScaledStage>
            <div className="flex h-full flex-col px-[80px] py-[48px]">
              <header className="flex shrink-0 items-center gap-4">
                <BrandMark className="h-14" />
                <p className="text-ink text-[36px] font-bold">CLASSMEET MARKET</p>
              </header>
              <div className="grid min-h-0 flex-1 grid-cols-[1.12fr_1fr] items-end gap-[48px]">
                {/* Kiri (urutan seperti ruang tunggu Around): judul, satu kalimat penjelas, lalu penanda menunggu. */}
                <div className="flex flex-col gap-[40px] self-center">
                  <p className="text-ink text-[168px] leading-[1.02] font-extrabold text-balance">
                    Game belum di mulai
                  </p>
                  <p className="text-ink-muted max-w-[900px] text-[44px] leading-[1.35] font-medium text-pretty">
                    Tim, bersiaplah. Layar ini berganti sendiri begitu game dimulai.
                  </p>
                  <div className="text-ink-muted flex items-center gap-[28px]">
                    <span
                      aria-hidden
                      className="border-line-strong border-t-primary size-[56px] animate-spin rounded-full border-[7px] motion-reduce:animate-none"
                    />
                    <p className="text-[52px] font-medium">Menunggu panitia memulai</p>
                  </div>
                </div>
                {/* Kanan: panggung berlatar `--tint` dengan lingkaran halus (ala panel Weekrise); kepala maskot sedikit keluar dari tepi atas. */}
                <div className="relative h-[800px] self-end">
                  <div aria-hidden className="bg-tint absolute inset-0 overflow-hidden rounded-[56px]">
                    <div
                      className="absolute inset-0"
                      style={{
                        backgroundImage:
                          "repeating-radial-gradient(circle at 62% 58%, rgba(13,43,227,0.07) 0 3px, transparent 3px 76px)",
                      }}
                    />
                    <div className="bg-card/70 absolute top-[22%] left-[62%] size-[560px] -translate-x-1/2 rounded-full" />
                  </div>
                  <div
                    aria-hidden
                    className="bg-primary/15 absolute bottom-[26px] left-[62%] h-[54px] w-[52%] -translate-x-1/2 rounded-[50%] blur-xl"
                  />
                  {/* Balon di belakang maskot (kiri kepala), dua baris supaya sempit dan tidak menutupi wajah. */}
                  <CyclingBubble
                    phrases={SETUP_BUBBLES}
                    reduced={reduced}
                    tail="right"
                    className="top-[92px] left-[8px] max-w-[300px] text-center whitespace-normal"
                    textClassName="text-[40px]"
                  />
                  <MascotRig
                    pose="wave"
                    className="absolute bottom-[10px] left-[62%] h-[900px] -translate-x-1/2"
                  />
                </div>
              </div>
            </div>
          </ScaledStage>
        </div>
      ) : pose ? (
        <div className="pointer-events-none fixed inset-0 z-40" aria-hidden={false}>
          <ScaledStage transparent>
            {/* Pojok kanan bawah, di bawah batas isi keempat layar (kartu, angka, dan tabel berakhir di atas ±y 920 pada panggung 1080), jadi
                tidak menutupi angka, nama tim, tabel, grafik, berita, atau kartu pos. Ukuran dan jarak ke tepi: konstanta di sini. */}
            <motion.div
              className="absolute right-[-14px] bottom-[6px]"
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 120, damping: 18 }}
            >
              <div
                aria-hidden
                className="bg-primary/10 absolute bottom-[1px] left-1/2 h-[10px] w-[80%] -translate-x-1/2 rounded-[50%] blur-sm"
              />
              <MascotRig pose={pose} className="relative h-[152px]" />
            </motion.div>
            {/* Balon singkat di kiri maskot, hanya beberapa detik saat pose berganti; tinggi balon ±56 px, y 938-994 dari 1080: di bawah angka baris terakhir dan di atas catatan kaki. */}
            {pose !== "wave" ? (
              <div className="absolute right-[96px] bottom-[86px]">
                <TransientBubble
                  trigger={pose}
                  text={POSE_BUBBLE[pose]}
                  tail="right"
                  textClassName="text-[26px]"
                  className="right-0 bottom-0 px-[20px] py-[9px]"
                />
              </div>
            ) : null}
          </ScaledStage>
        </div>
      ) : null}
    </>
  );
}
