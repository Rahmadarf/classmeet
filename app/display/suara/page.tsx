import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { DisplayGate } from "@/components/display/game-gate";
import { VoiceScreen } from "@/components/display/voice-screen";
import { fetchGame } from "@/lib/market/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Suara berita" };

export default function DisplayVoicePage() {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#0011fd]" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  return (
    // skipSetupCover: halaman ini menampilkan status sendiri (termasuk "menunggu game dibuka"), tidak ditutup cover "Game belum dimulai".
    <DisplayGate initialState={(await fetchGame(supabase))?.state ?? null} skipSetupCover>
      <div className="fixed inset-0">
        <VoiceScreen />
      </div>
    </DisplayGate>
  );
}
