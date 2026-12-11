import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PosBoard } from "@/components/guard/pos-board";
import { Skeleton } from "@/components/states";
import { fetchMyPost } from "@/lib/guard/data";
import { fetchRallyState } from "@/lib/rally/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Pos" };

export default function ScanPage() {
  return (
    <Suspense fallback={<ScanSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const guardId = claims?.claims.sub;
  const post = guardId ? await fetchMyPost(supabase, guardId) : null;

  // Pos Remember Card (satu-satunya pos rally yang ditunjuk admin) tidak memakai alur ronde: halamannya sendiri.
  if (post?.rememberCard) redirect("/guard/remember-card");

  const state = post ? await fetchRallyState(supabase) : null;
  if (!guardId || !post || !state) {
    return (
      <>
        <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Pos</h1>
        <p role="alert" className="text-bad-text mt-4 text-lg font-medium">
          {guardId && !post
            ? "Akunmu belum terhubung ke pos mana pun. Hubungi panitia."
            : "Data pos belum bisa dimuat. Muat ulang halaman ini."}
        </p>
      </>
    );
  }
  return <PosBoard initial={state} />;
}

function ScanSkeleton() {
  return (
    <div role="status" aria-label="Memuat">
      <div className="mb-5 flex flex-col gap-2">
        <Skeleton className="h-3.5 w-16" />
        <Skeleton className="h-9 w-56" />
      </div>
      <Skeleton className="mb-5 h-11 w-full" />
      <Skeleton className="aspect-square w-full" />
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
