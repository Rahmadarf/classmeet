"use client";

import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useMemo, type ReactNode } from "react";
import { TransientBubble } from "@/components/display/mascot-bubble";
import { MascotRig } from "@/components/display/mascot-rig";
import { POSE_BUBBLE, poseForGameState, type MascotPose } from "@/lib/display/mascot-poses";
import { ScaledStage } from "@/components/display/scaled-stage";
import { SetupCover } from "@/components/display/setup-cover";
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
  setupInRotator = false,
  children,
}: {
  initialState: Game["state"] | null;
  previewPose?: MascotPose | null;
  /** Layar lomba yang tidak bergantung pada game trading (futsal): tidak ditutup cover "Game belum dimulai". */
  skipSetupCover?: boolean;
  /** `/display` bergilir: selama `setup` cover tidak menutup layar, karena `DisplayRotator` sendiri menampilkannya sebagai salah satu layar bergilir (futsal dan CTF tetap tampil). Maskot pojok tetap muncul di luar `setup`. */
  setupInRotator?: boolean;
  children: ReactNode;
}) {
  // Penyedia cache untuk semua layar publik di bawahnya (peringkat, pasar, berita, pos, futsal).
  return (
    <QueryProvider>
      <GateInner
        initialState={initialState}
        previewPose={previewPose}
        skipSetupCover={skipSetupCover}
        setupInRotator={setupInRotator}
      >
        {children}
      </GateInner>
    </QueryProvider>
  );
}

function GateInner({
  initialState,
  previewPose,
  skipSetupCover,
  setupInRotator,
  children,
}: {
  initialState: Game["state"] | null;
  previewPose: MascotPose | null;
  skipSetupCover: boolean;
  setupInRotator: boolean;
  children: ReactNode;
}) {
  const supabase = useMemo(() => createClient(), []);
  // Data awal hanya berupa status (bukan seluruh `Game`), jadi dipakai sebagai cadangan sampai pengambilan pertama.
  const q = useQuery({ ...gameQuery(supabase), ...pollOptions(POLL_MS), select: (g) => g.state });
  const gameState = previewPose ? STATE_OF_POSE[previewPose] : (q.data ?? initialState);
  // Layar lomba (futsal) tidak ditutup cover setup dan tidak menampilkan maskot game: state dianggap tidak ada.
  const state =
    previewPose === null && (skipSetupCover || (setupInRotator && gameState === "setup")) ? null : gameState;
  const pose = previewPose ?? (state ? poseForGameState(state) : null);

  return (
    <>
      {children}
      {state === "setup" ? (
        <div role="status" className="fixed inset-0 z-50 overflow-hidden" aria-label="Game belum dimulai">
          <SetupCover />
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
