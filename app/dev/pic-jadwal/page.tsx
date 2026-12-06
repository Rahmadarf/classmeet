import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PicJadwalBoard } from "@/components/futsal/pic-jadwal-board";
import { GuardShell } from "@/components/guard/guard-shell";
import { buildFutsalPreview } from "@/lib/futsal/preview";
import { QueryProvider } from "@/lib/query/provider";

// Pratinjau halaman Jadwal PIC (ponsel) dengan data contoh: hanya pengembangan, tanpa database; aksi tidak berfungsi. /dev/pic-jadwal (lebar 375 px)
export default function DevPicJadwal() {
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
      <GuardShell name="PIC contoh" postLabel="Lomba 1" subtitle="PIC Lomba" scanHref="/pic/scan" futsalHref="/pic/futsal" jadwalHref="/pic/futsal/jadwal">
        <PicJadwalBoard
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
