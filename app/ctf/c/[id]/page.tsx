import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CtfChallenge } from "@/components/ctf/ctf-challenge";
import { CtfGate } from "@/components/ctf/ctf-gate";
import { CtfPageSkeleton } from "@/components/ctf/ctf-skeleton";
import { ErrorState } from "@/components/states";
import { fetchCtfChallenge } from "@/lib/ctf/data";

export const metadata: Metadata = { title: "Challenge" };

export default function CtfChallengePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<CtfPageSkeleton />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  return (
    <CtfGate
      render={async (supabase) => {
        // id yang bukan uuid, challenge terkunci, atau kompetisi belum mulai: database menolak, halaman memberi pesan ramah.
        const initial = /^[0-9a-f-]{36}$/i.test(id) ? await fetchCtfChallenge(supabase, id) : null;
        return initial ? (
          <CtfChallenge initial={initial} />
        ) : (
          <ErrorState
            title="Challenge tidak bisa dibuka"
            message="Challenge ini belum dibuka, tidak ada, atau kompetisi belum dimulai."
          />
        );
      }}
    />
  );
}
