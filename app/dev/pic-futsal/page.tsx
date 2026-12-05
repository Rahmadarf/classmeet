import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PicFutsalBoard } from "@/components/futsal/pic-futsal-board";
import { GuardShell } from "@/components/guard/guard-shell";
import { buildFutsalPreview } from "@/lib/futsal/preview";
import { QueryProvider } from "@/lib/query/provider";

// Pratinjau halaman PIC futsal (ponsel) dengan data contoh: hanya pengembangan, tanpa database; aksi tidak berfungsi.
// /dev/pic-futsal  (buka dengan lebar 375 px)
export default function DevPicFutsal() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense>
      <Preview />
    </Suspense>
  );
}

async function Preview() {
  await connection();
  return (
    <QueryProvider>
      <GuardShell name="PIC contoh" postLabel="Lomba 1" subtitle="PIC Lomba" scanHref="/pic/scan" futsalHref="/pic/futsal">
        <PicFutsalBoard
          initial={buildFutsalPreview()}
          teams={[
            { id: "a", name: "Angkatan Bersenjata RI", grp: "B" },
            { id: "b", name: "Parade Sepur", grp: "B" },
            { id: "c", name: "Air Panas", grp: "A" },
          ]}
          live={false}
        />
      </GuardShell>
    </QueryProvider>
  );
}
